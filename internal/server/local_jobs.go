package server

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"log/slog"
	"sync"
	"time"

	"treeglance/internal/contain"
	"treeglance/internal/recent"
)

const (
	// jobPollWait is how long an answer about work in progress may wait for
	// the work to finish, so that short work needs only one question.
	jobPollWait = 700 * time.Millisecond
	// jobAskedTime is how lately a page has asked, when it still wants the answer.
	jobAskedTime = 5 * time.Second
	// jobKeepTime is how long a result waits to be picked up.
	jobKeepTime = 2 * time.Minute
	// jobsRunningMax is far more than one person starts.
	jobsRunningMax  = 32
	jobCloseTimeout = 6 * time.Second
	ticketBytes     = 16
)

// LoadStage is how far reading a change has come.
type LoadStage string

const (
	// StageAsking waits for GitHub to say what the pull request or comparison is.
	StageAsking LoadStage = "asking"
	// StageFetching gets its commits with git.
	StageFetching LoadStage = "fetching"
	// StageComparing lists what changed.
	StageComparing LoadStage = "comparing"
)

// LoadProgress is written by the work and read by whoever asks about it. A
// nil *LoadProgress ignores what it is told.
type LoadProgress struct {
	mutex    sync.Mutex
	snapshot progressSnapshot
}

type progressSnapshot struct {
	Stage LoadStage `json:"stage"`
	// ChangedFiles is GitHub's count, 0 until it has answered.
	ChangedFiles int64 `json:"changedFiles"`
	// Objects are what git has received of ObjectsTotal, 0 until it says.
	Objects      int64 `json:"objects"`
	ObjectsTotal int64 `json:"objectsTotal"`
}

func (progress *LoadProgress) update(change func(snapshot *progressSnapshot)) {
	if progress == nil {
		return
	}
	progress.mutex.Lock()
	defer progress.mutex.Unlock()
	change(&progress.snapshot)
}

// Fetching says that the pull request was found and git starts on it.
func (progress *LoadProgress) Fetching(changedFiles int64) {
	progress.update(func(snapshot *progressSnapshot) { snapshot.Stage, snapshot.ChangedFiles = StageFetching, changedFiles })
}

func (progress *LoadProgress) Received(objects int64, total int64) {
	progress.update(func(snapshot *progressSnapshot) { snapshot.Objects, snapshot.ObjectsTotal = objects, total })
}

func (progress *LoadProgress) Comparing() {
	progress.update(func(snapshot *progressSnapshot) { snapshot.Stage = StageComparing })
}

func (progress *LoadProgress) read() progressSnapshot {
	progress.mutex.Lock()
	defer progress.mutex.Unlock()
	return progress.snapshot
}

// job is one reading of one change. Its page asks about it until it is done,
// because the first fetch of a large repository outlasts any browser's
// patience for a single request.
type job struct {
	key      recent.Key
	context  context.Context
	cancel   context.CancelFunc
	progress *LoadProgress
	done     chan struct{}
	// body and err are set before done is closed.
	body []byte
	err  error
}

// ticket is one page's claim on a job. Pages that want the same change share
// the job, and one that cancels does not take it away from the others.
type ticket struct {
	job     *job
	askedAt time.Time
}

type jobRegistry struct {
	logger  *slog.Logger
	mutex   sync.Mutex
	tickets map[string]*ticket
	running map[*job]struct{}
	context context.Context
	stop    context.CancelFunc
	working sync.WaitGroup
}

func newJobRegistry(logger *slog.Logger) *jobRegistry {
	ctx, stop := context.WithCancel(context.Background())
	return &jobRegistry{logger: logger, tickets: make(map[string]*ticket), running: make(map[*job]struct{}), context: ctx, stop: stop}
}

// start begins work, unless the same change is being read already: then the
// page that asks joins it. It returns the page's ticket, "" when too much is
// running.
func (registry *jobRegistry) start(
	key recent.Key, timeout time.Duration, work func(ctx context.Context, progress *LoadProgress) ([]byte, error),
) string {
	registry.mutex.Lock()
	defer registry.mutex.Unlock()
	for running := range registry.running {
		// One that was cancelled is still stopping.
		if running.key.Equal(key) && running.context.Err() == nil {
			return registry.issue(running)
		}
	}
	if len(registry.running) >= jobsRunningMax {
		return ""
	}
	ctx, cancel := context.WithTimeout(registry.context, timeout)
	started := &job{
		key: key, context: ctx, cancel: cancel, done: make(chan struct{}),
		progress: &LoadProgress{snapshot: progressSnapshot{Stage: StageComparing}},
	}
	if key.PullRequest != nil || key.Comparison != nil {
		started.progress.snapshot.Stage = StageAsking
	}
	registry.running[started] = struct{}{}
	registry.working.Go(func() { registry.run(ctx, started, work) })
	return registry.issue(started)
}

// issue needs the mutex.
func (registry *jobRegistry) issue(wanted *job) string {
	id := newTicketID()
	registry.tickets[id] = &ticket{job: wanted, askedAt: time.Now()}
	return id
}

func (registry *jobRegistry) run(ctx context.Context, started *job, work func(ctx context.Context, progress *LoadProgress) ([]byte, error)) {
	defer started.cancel()
	err := contain.Run(registry.logger, "reading a change", func() (err error) {
		started.body, err = work(ctx, started.progress)
		return err
	})
	registry.mutex.Lock()
	delete(registry.running, started)
	started.err = err
	registry.mutex.Unlock()
	close(started.done)
	time.AfterFunc(jobKeepTime, func() {
		registry.mutex.Lock()
		defer registry.mutex.Unlock()
		for id, issued := range registry.tickets {
			if issued.job == started {
				delete(registry.tickets, id)
			}
		}
	})
}

// get returns the job that a ticket is for, nil when there is none.
func (registry *jobRegistry) get(id string) *job {
	registry.mutex.Lock()
	defer registry.mutex.Unlock()
	issued := registry.tickets[id]
	if issued == nil {
		return nil
	}
	issued.askedAt = time.Now()
	return issued.job
}

// cancel gives a ticket back, and stops the work when no other page has
// asked about it lately: a page that was closed never says so.
func (registry *jobRegistry) cancel(id string) {
	registry.mutex.Lock()
	defer registry.mutex.Unlock()
	given := registry.tickets[id]
	if given == nil {
		return
	}
	delete(registry.tickets, id)
	for _, issued := range registry.tickets {
		if issued.job == given.job && time.Since(issued.askedAt) < jobAskedTime {
			return
		}
	}
	given.job.cancel()
}

func (registry *jobRegistry) close() {
	registry.stop()
	finished := make(chan struct{})
	go func() {
		registry.working.Wait()
		close(finished)
	}()
	select {
	case <-finished:
	case <-time.After(jobCloseTimeout):
		registry.logger.Warn("work in progress did not stop in time")
	}
}

// newTicketID cannot be guessed, so knowing one is proof of having asked.
func newTicketID() string {
	random := make([]byte, ticketBytes)
	// It never fails: the program ends instead.
	_, _ = rand.Read(random)
	return hex.EncodeToString(random)
}
