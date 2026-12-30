package main

import (
	"context"
	"io"
	"log/slog"
	"net"
	"net/http"
	"runtime/debug"
	"strings"
	"testing"
	"time"

	"treeglance/internal/server"
)

func TestParseOptionsDefaults(t *testing.T) {
	parsed, err := parseOptions([]string{"-cache-dir", "/tmp/x"}, "ghp_token")
	if err != nil {
		t.Fatal(err)
	}
	if parsed.listenAddress != "127.0.0.1:8080" || parsed.cacheBytesMax != 2<<30 || parsed.githubConcurrency != 16 ||
		parsed.webDirectory != "" || parsed.clientIPHeader != "" {
		t.Fatalf("defaults = %+v", parsed)
	}
}

func TestParseOptionsRejectsInvalidConfiguration(t *testing.T) {
	testCases := map[string]struct {
		arguments []string
		token     string
		message   string
	}{
		"missing token":       {[]string{"-cache-dir", "/tmp/x"}, "", "GITHUB_TOKEN is required"},
		"token with newline":  {[]string{"-cache-dir", "/tmp/x"}, "ghp_a\n", "whitespace"},
		"missing cache dir":   {nil, "t", "-cache-dir is required"},
		"tiny cache":          {[]string{"-cache-dir", "/tmp/x", "-cache-bytes-max", "10"}, "t", "-cache-bytes-max"},
		"zero concurrency":    {[]string{"-cache-dir", "/tmp/x", "-github-concurrency", "0"}, "t", "-github-concurrency"},
		"huge concurrency":    {[]string{"-cache-dir", "/tmp/x", "-github-concurrency", "1000"}, "t", "-github-concurrency"},
		"bad header name":     {[]string{"-cache-dir", "/tmp/x", "-client-ip-header", "X Forwarded"}, "t", "-client-ip-header"},
		"positional argument": {[]string{"-cache-dir", "/tmp/x", "extra"}, "t", "unexpected arguments"},
	}
	for name, testCase := range testCases {
		t.Run(name, func(t *testing.T) {
			_, err := parseOptions(testCase.arguments, testCase.token)
			if err == nil || !strings.Contains(err.Error(), testCase.message) {
				t.Fatalf("error = %v, want it to mention %q", err, testCase.message)
			}
		})
	}
}

func TestParseLocalOptions(t *testing.T) {
	parsed, err := parseLocalOptions(nil, false, io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	if parsed.listenAddress != "" || parsed.directory != "" || !parsed.open || parsed.base != "" {
		t.Fatalf("defaults = %+v", parsed)
	}
	parsed, err = parseLocalOptions([]string{"-listen", "127.0.0.1:4000", "-base", "origin/develop", "-open=false", "../repo"}, false, io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	if parsed.listenAddress != "127.0.0.1:4000" || parsed.directory != "../repo" || parsed.open || parsed.base != "origin/develop" {
		t.Fatalf("parsed = %+v", parsed)
	}
	if _, err := parseLocalOptions([]string{"-listen", ""}, false, io.Discard); err == nil {
		t.Fatal("an empty -listen was taken")
	}
	if _, err := parseLocalOptions([]string{"a", "b"}, false, io.Discard); err == nil || !strings.Contains(err.Error(), "at most one directory") {
		t.Fatalf("two directories: error = %v", err)
	}
}

func TestParseVersionFlag(t *testing.T) {
	for _, argument := range []string{"-version", "--version"} {
		if parsed, err := parseLocalOptions([]string{argument}, false, io.Discard); err != nil || !parsed.version {
			t.Fatalf("%s: %+v, error %v", argument, parsed, err)
		}
		// Without the token and cache directory that serving needs.
		if parsed, err := parseOptions([]string{argument}, ""); err != nil || !parsed.version {
			t.Fatalf("serve %s: %+v, error %v", argument, parsed, err)
		}
	}
}

func TestVersionText(t *testing.T) {
	stamped := func(modified string) *debug.BuildInfo {
		return &debug.BuildInfo{Settings: []debug.BuildSetting{
			{Key: "vcs.revision", Value: "2d1ad8dab432a131ae8c50432e25848d4ffb4e9a"},
			{Key: "vcs.time", Value: "2026-12-25T20:39:00Z"},
			{Key: "vcs.modified", Value: modified},
		}}
	}
	testCases := []struct {
		release   string
		buildInfo *debug.BuildInfo
		want      string
	}{
		{"0.1.2", stamped("false"), "Tree Glance 0.1.2 (2d1ad8dab432, 2026-12-25)"},
		{"", stamped("false"), "Tree Glance development build (2d1ad8dab432, 2026-12-25)"},
		{"", stamped("true"), "Tree Glance development build (2d1ad8dab432, 2026-12-25, with uncommitted changes)"},
		{"", &debug.BuildInfo{}, "Tree Glance development build"},
		{"0.1.2", nil, "Tree Glance 0.1.2"},
	}
	for _, testCase := range testCases {
		if got := versionText(testCase.release, testCase.buildInfo); got != testCase.want {
			t.Errorf("versionText(%q) = %q, want %q", testCase.release, got, testCase.want)
		}
	}
}

// Methodology: hold a connection open without sending a request, as browsers
// do to have one ready, and time how long stopping takes.
func TestServeUntilStopsAtOnceWithoutDraining(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	stop, cancel := context.WithCancel(context.Background())
	defer cancel()
	exitCodes := make(chan int, 1)
	handler := http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) { writer.WriteHeader(http.StatusNoContent) })
	go func() {
		exitCodes <- serveUntil(stop, listener, handler, server.HeaderBytesMax, 8, 0, slog.New(slog.NewTextHandler(io.Discard, nil)))
	}()
	idle, err := net.Dial("tcp", listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer idle.Close()
	// Connections are accepted in order, so an answer here means the idle one is in too.
	response, err := http.Get("http://" + listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()

	cancel()
	select {
	case code := <-exitCodes:
		if code != 0 {
			t.Fatalf("exit code %d", code)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("still running two seconds after being told to stop")
	}
}

func TestLocalAddresses(t *testing.T) {
	testCases := []struct {
		address string
		url     string
		hosts   string
		exposed bool
	}{
		{"127.0.0.1:3753", "http://localhost:3753/", "localhost 127.0.0.1 ::1", false},
		{"127.0.0.2:3753", "http://localhost:3753/", "localhost 127.0.0.1 ::1", false},
		{"[::1]:3753", "http://localhost:3753/", "localhost 127.0.0.1 ::1", false},
		{"0.0.0.0:3753", "http://localhost:3753/", "", true},
		{"[::]:3753", "http://localhost:3753/", "", true},
		{"192.168.1.5:3753", "http://192.168.1.5:3753/", "192.168.1.5 localhost 127.0.0.1 ::1", true},
	}
	for _, testCase := range testCases {
		address, err := net.ResolveTCPAddr("tcp", testCase.address)
		if err != nil {
			t.Fatal(err)
		}
		if url := originOf(address) + "/"; url != testCase.url {
			t.Errorf("originOf(%s) = %s, want %s", testCase.address, url, testCase.url)
		}
		if hosts := strings.Join(allowedHosts(address), " "); hosts != testCase.hosts {
			t.Errorf("allowedHosts(%s) = %q, want %q", testCase.address, hosts, testCase.hosts)
		}
		if warning := exposureWarning(address); strings.Contains(warning, testCase.address) != testCase.exposed {
			t.Errorf("exposureWarning(%s) = %q, want a warning: %v", testCase.address, warning, testCase.exposed)
		}
	}
}
