// Package github fetches pull request metadata (GraphQL) and head commit trees
// (REST) and parses them into pullrequest types at the boundary.
package github

import (
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	DefaultGraphQLURL  = "https://api.github.com/graphql"
	DefaultRESTBaseURL = "https://api.github.com"

	userAgent                = "treeglance"
	restAPIVersion           = "2022-11-28"
	errorBodySnippetBytesMax = 512
	drainBytesMax            = 64 << 10
	retryAfterDefaultSeconds = 60
	retryAfterSecondsMax     = 3600
	dialTimeout              = 10 * time.Second
	tlsHandshakeTimeout      = 10 * time.Second
	idleConnectionTimeout    = 90 * time.Second
	responseHeaderBytesMax   = 1 << 20
)

var (
	// ErrNotFound covers missing repositories, missing pull requests, and
	// private repositories, which must be indistinguishable from missing ones.
	ErrNotFound = errors.New("github: not found")
	// ErrUpstream covers every other failure: transport, status, or a
	// response that does not parse.
	ErrUpstream = errors.New("github: upstream error")
	// ErrBadCredentials is the ErrUpstream of a token that GitHub does not
	// take: it ran out, or was taken back.
	ErrBadCredentials = fmt.Errorf("%w: bad credentials", ErrUpstream)
	// ErrForbidden is the ErrUpstream of a login that may read something and
	// is kept from it: an organization lets in only the apps that its owners
	// approved, or wants its own sign-in first.
	ErrForbidden = fmt.Errorf("%w: forbidden", ErrUpstream)
)

// RateLimitError means GitHub is not to be asked now: the token is out of
// budget, GitHub said to wait, or this client holds back by itself.
type RateLimitError struct {
	RetryAfterSeconds int
	// HeldBack is true when it was not GitHub that said so: the client sent
	// as many requests in a minute as it lets itself, and sent no more.
	HeldBack bool
}

func (rateLimit *RateLimitError) Error() string {
	return "github: rate limited, retry after " + strconv.Itoa(rateLimit.RetryAfterSeconds) + "s"
}

type Config struct {
	Token          string
	GraphQLURL     string
	RESTBaseURL    string
	ConcurrencyMax int
	RequestTimeout time.Duration
	// AllowPrivate reads private repositories too. Only for a client that
	// answers to the token's owner alone: the website must never set it.
	AllowPrivate bool
	// PerMinuteMax is how many requests the client sends in a minute before
	// it holds back by itself, 0 for no such ceiling. It is for a client that
	// one person uses: whatever goes wrong there, in this program or in what
	// asks it, GitHub does not get more than this.
	PerMinuteMax int
	Logger       *slog.Logger
}

type Client struct {
	httpClient  *http.Client
	token       string
	graphqlURL  string
	restBaseURL string
	// semaphore caps concurrent outbound requests so a burst of visitors
	// cannot spend the token's budget or open unbounded connections.
	semaphore    chan struct{}
	allowPrivate bool
	logger       *slog.Logger
	// now is time.Now, except in tests.
	now func() time.Time
	// waitUntil is when GitHub may be asked again, in Unix nanoseconds. It is
	// zero until GitHub says to wait.
	waitUntil atomic.Int64
	// pace is nil for a client without a ceiling.
	pace *pace
	// login is the account's name, once GitHub gave it: it does not change
	// for as long as the token is the same.
	login atomic.Pointer[string]
}

// pace counts the requests of the minute that is running.
type pace struct {
	mutex sync.Mutex
	max   int
	start time.Time
	count int
}

// take counts one request, or says how long it is until the next minute
// starts when this one is full.
func (pace *pace) take(now time.Time) time.Duration {
	pace.mutex.Lock()
	defer pace.mutex.Unlock()
	if now.Sub(pace.start) >= time.Minute {
		pace.start, pace.count = now, 0
	}
	if pace.count >= pace.max {
		return pace.start.Add(time.Minute).Sub(now)
	}
	pace.count++
	return 0
}

func NewClient(config Config) *Client {
	assert(config.Token != "", "token is required")
	assert(config.GraphQLURL != "", "GraphQL URL is required")
	assert(config.RESTBaseURL != "", "REST base URL is required")
	assert(config.ConcurrencyMax >= 1, "concurrency is at least 1")
	assert(config.RequestTimeout > 0, "request timeout is positive")
	assert(config.PerMinuteMax >= 0, "a ceiling is not negative")
	assert(config.Logger != nil, "logger is required")

	transport := &http.Transport{
		// No proxy: the server talks to GitHub directly and predictably.
		Proxy:                  nil,
		DialContext:            (&net.Dialer{Timeout: dialTimeout, KeepAlive: 30 * time.Second}).DialContext,
		TLSClientConfig:        &tls.Config{MinVersion: tls.VersionTLS12},
		TLSHandshakeTimeout:    tlsHandshakeTimeout,
		ResponseHeaderTimeout:  config.RequestTimeout,
		ExpectContinueTimeout:  time.Second,
		IdleConnTimeout:        idleConnectionTimeout,
		MaxIdleConns:           config.ConcurrencyMax,
		MaxIdleConnsPerHost:    config.ConcurrencyMax,
		MaxConnsPerHost:        config.ConcurrencyMax,
		MaxResponseHeaderBytes: responseHeaderBytesMax,
		// HTTP/1.1 only: one connection per concurrent request is what the
		// limits above allow anyway, and release builds omit HTTP/2 to save size.
		ForceAttemptHTTP2: false,
		// Transparent gzip shrinks a 4 MB tree listing roughly tenfold.
		DisableCompression: false,
	}
	var ceiling *pace
	if config.PerMinuteMax > 0 {
		ceiling = &pace{max: config.PerMinuteMax}
	}
	return &Client{
		now:  time.Now,
		pace: ceiling,
		httpClient: &http.Client{
			Transport: transport,
			Timeout:   config.RequestTimeout,
			// Redirects would mean a renamed resource; treat them as unexpected.
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
		token:        config.Token,
		graphqlURL:   config.GraphQLURL,
		restBaseURL:  strings.TrimSuffix(config.RESTBaseURL, "/"),
		semaphore:    make(chan struct{}, config.ConcurrencyMax),
		allowPrivate: config.AllowPrivate,
		logger:       config.Logger,
	}
}

// mayAsk is a RateLimitError while GitHub is not to be asked. Once it says
// to wait, nothing is sent until then: GitHub's rule is that a client which
// keeps asking while it is limited may be banned. A client with a ceiling
// also stops by itself when a minute is full.
func (client *Client) mayAsk() error {
	now := client.now()
	if until := time.Unix(0, client.waitUntil.Load()); now.Before(until) {
		return &RateLimitError{RetryAfterSeconds: wholeSeconds(until.Sub(now))}
	}
	if client.pace == nil {
		return nil
	}
	wait := client.pace.take(now)
	if wait <= 0 {
		return nil
	}
	client.logger.Warn("github requests held back", "per_minute_max", client.pace.max, "retry_after_seconds", wholeSeconds(wait))
	return &RateLimitError{RetryAfterSeconds: wholeSeconds(wait), HeldBack: true}
}

// waitFor remembers that GitHub said to wait.
func (client *Client) waitFor(seconds int) {
	client.waitUntil.Store(client.now().Add(time.Duration(seconds) * time.Second).UnixNano())
}

func wholeSeconds(wait time.Duration) int {
	return int(clampRetryAfterSeconds(int64((wait + time.Second - 1) / time.Second)))
}

// notSent says why a request got no answer: this client did not send it, or
// it was lost on the way.
func (client *Client) notSent(operation string, err error) error {
	rateLimit := &RateLimitError{}
	if errors.As(err, &rateLimit) {
		return err
	}
	client.logger.Warn("github request failed", "operation", operation, "error", err)
	return upstreamError(operation, "transport: "+err.Error())
}

// send holds a semaphore slot until finish is called on the response. It
// sends nothing while mayAsk says not to.
func (client *Client) send(request *http.Request) (*http.Response, error) {
	if err := client.mayAsk(); err != nil {
		return nil, err
	}
	select {
	case client.semaphore <- struct{}{}:
	case <-request.Context().Done():
		return nil, request.Context().Err()
	}
	request.Header.Set("Authorization", "Bearer "+client.token)
	request.Header.Set("User-Agent", userAgent)
	response, err := client.httpClient.Do(request)
	if err != nil {
		<-client.semaphore
		return nil, err
	}
	return response, nil
}

// finish drains a bounded amount so the connection can be reused, then
// releases the semaphore slot taken by send.
func (client *Client) finish(response *http.Response) {
	_, drainErr := io.Copy(io.Discard, io.LimitReader(response.Body, drainBytesMax))
	closeErr := response.Body.Close()
	<-client.semaphore
	if drainErr != nil || closeErr != nil {
		client.logger.Debug("github response body cleanup failed", "drain_error", drainErr, "close_error", closeErr)
	}
}

// checkStatus maps a non-200 status to RateLimitError or ErrUpstream.
func (client *Client) checkStatus(response *http.Response, operation string) error {
	if response.StatusCode == http.StatusOK {
		return nil
	}
	retryAfterSeconds, limited := rateLimitRetryAfterSeconds(response.StatusCode, response.Header, client.now())
	if limited {
		client.logger.Warn("github rate limited", "operation", operation,
			"status", response.StatusCode, "retry_after_seconds", retryAfterSeconds)
		client.waitFor(retryAfterSeconds)
		return &RateLimitError{RetryAfterSeconds: retryAfterSeconds}
	}
	client.logger.Warn("github unexpected status", "operation", operation,
		"status", response.StatusCode, "body", readSnippet(response.Body))
	if response.StatusCode == http.StatusUnauthorized {
		return fmt.Errorf("%w: %s", ErrBadCredentials, operation)
	}
	if response.StatusCode == http.StatusForbidden {
		return fmt.Errorf("%w: %s", ErrForbidden, operation)
	}
	return upstreamError(operation, "HTTP status "+strconv.Itoa(response.StatusCode))
}

func upstreamError(operation string, reason string) error {
	return fmt.Errorf("%w: %s: %s", ErrUpstream, operation, reason)
}

// rateLimitRetryAfterSeconds recognizes both the primary limit (remaining
// is 0) and secondary limits (403/429 with Retry-After).
func rateLimitRetryAfterSeconds(statusCode int, header http.Header, now time.Time) (int, bool) {
	if statusCode != http.StatusForbidden && statusCode != http.StatusTooManyRequests {
		return 0, false
	}
	if statusCode == http.StatusForbidden {
		exhausted := header.Get("X-RateLimit-Remaining") == "0"
		hasRetryAfter := header.Get("Retry-After") != ""
		if !exhausted && !hasRetryAfter {
			return 0, false
		}
	}
	return retryAfterSeconds(header, now), true
}

func retryAfterSeconds(header http.Header, now time.Time) int {
	if seconds, ok := parseSeconds(header.Get("Retry-After")); ok {
		return clampRetryAfterSeconds(seconds)
	}
	if resetUnixSeconds, ok := parseSeconds(header.Get("X-RateLimit-Reset")); ok {
		return clampRetryAfterSeconds(resetUnixSeconds - now.Unix())
	}
	return retryAfterDefaultSeconds
}

// classifyGraphQL is classifyGraphQLErrors for an answer of this client's,
// which remembers that GitHub said to wait.
func (client *Client) classifyGraphQL(graphqlErrors []graphqlError, header http.Header) error {
	err := classifyGraphQLErrors(graphqlErrors, header, client.now())
	rateLimit := &RateLimitError{}
	if errors.As(err, &rateLimit) {
		client.waitFor(rateLimit.RetryAfterSeconds)
	}
	return err
}

func clampRetryAfterSeconds(seconds int64) int {
	if seconds < 1 {
		return 1
	}
	if seconds > retryAfterSecondsMax {
		return retryAfterSecondsMax
	}
	return int(seconds)
}

func parseSeconds(value string) (int64, bool) {
	if value == "" {
		return 0, false
	}
	seconds, err := strconv.ParseInt(value, 10, 64)
	if err != nil || seconds < 0 {
		return 0, false
	}
	return seconds, true
}

// readSnippet returns a short prefix of an error body for logs. A short or
// failing read still yields whatever arrived, which is all a log needs.
func readSnippet(body io.Reader) string {
	buffer := make([]byte, errorBodySnippetBytesMax)
	count, err := io.ReadFull(body, buffer)
	if err != nil && !errors.Is(err, io.ErrUnexpectedEOF) && !errors.Is(err, io.EOF) {
		return "(unreadable body: " + err.Error() + ")"
	}
	return strings.ToValidUTF8(string(buffer[:count]), "?")
}

func assert(condition bool, message string) {
	if !condition {
		panic("assertion failed: " + message)
	}
}
