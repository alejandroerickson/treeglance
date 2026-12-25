package contain

import (
	"bytes"
	"errors"
	"log/slog"
	"strings"
	"testing"
)

func TestRunTurnsPanicsIntoLoggedErrors(t *testing.T) {
	logs := &bytes.Buffer{}
	logger := slog.New(slog.NewTextHandler(logs, nil))
	if err := Run(logger, "tree", func() error { return nil }); err != nil {
		t.Fatalf("work that succeeds: %v", err)
	}
	failure := errors.New("upstream down")
	if err := Run(logger, "tree", func() error { return failure }); !errors.Is(err, failure) || errors.Is(err, ErrPanicked) {
		t.Fatalf("work that fails: %v", err)
	}
	if logs.Len() != 0 {
		t.Fatalf("only panics are logged, got %s", logs)
	}
	err := Run(logger, "tree", func() error { panic("assertion failed: sizes match") })
	if !errors.Is(err, ErrPanicked) || !strings.Contains(err.Error(), "sizes match") {
		t.Fatalf("work that panics: %v", err)
	}
	for _, want := range []string{"level=ERROR", "work=tree", "sizes match", "contain_test.go"} {
		if !strings.Contains(logs.String(), want) {
			t.Errorf("the log lacks %q: %s", want, logs)
		}
	}
}
