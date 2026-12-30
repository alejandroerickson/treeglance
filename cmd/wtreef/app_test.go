package main

import (
	"context"
	"errors"
	"io"
	"strings"
	"testing"

	"wtreef/internal/server"
)

func TestAppFlagKeepsWtreefToItself(t *testing.T) {
	parsed, err := parseLocalOptions([]string{"-app"}, true, io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	if !parsed.app || parsed.open || parsed.listenAddress != fallbackLocalListenAddress {
		t.Fatalf("-app opens no browser and takes a port of its own, got %+v", parsed)
	}
	// With an address of its own, a wtreef that is running already is not asked to show the page.
	if parsed, err = parseLocalOptions([]string{"-app", "-listen", "127.0.0.1:4000"}, true, io.Discard); err != nil || parsed.listenAddress != "127.0.0.1:4000" {
		t.Fatalf("-listen is kept, got %+v, %v", parsed, err)
	}
	if _, err = parseLocalOptions([]string{"-app"}, false, io.Discard); err == nil {
		t.Fatal("-app is for `wtreef home` only")
	}
}

func TestAppNeverAsksGh(t *testing.T) {
	// A gh that is installed must not be found either.
	t.Setenv("PATH", t.TempDir())
	t.Setenv("GH_TOKEN", "")
	t.Setenv("GITHUB_TOKEN", "")
	_, err := githubToken(context.Background(), true)
	var problem *server.Problem
	if !errors.As(err, &problem) || problem.Code != "no_login" || strings.Contains(problem.Title+problem.Advice, "gh ") {
		t.Fatalf("the app's page offers to sign in on no_login, got %v", err)
	}
	t.Setenv("GH_TOKEN", "from-the-app")
	if token, err := githubToken(context.Background(), true); err != nil || token != "from-the-app" {
		t.Fatalf("the app hands its token over in GH_TOKEN, got %q, %v", token, err)
	}
}

func TestOtherLoginAdviceNamesWhatIsThere(t *testing.T) {
	inApp, inTerminal := (&pullRequests{inApp: true}).otherLoginAdvice(), (&pullRequests{}).otherLoginAdvice()
	if strings.Contains(inApp, "gh auth") || !strings.Contains(inApp, "Sign Out") {
		t.Fatalf("the app has a menu, not a terminal: %q", inApp)
	}
	if !strings.Contains(inTerminal, "`gh auth login`") {
		t.Fatalf("a terminal has gh: %q", inTerminal)
	}
}

func TestWaitForAppEndsWithItsInput(t *testing.T) {
	reader, writer := io.Pipe()
	done := make(chan struct{})
	go func() {
		waitForApp(reader)
		close(done)
	}()
	select {
	case <-done:
		t.Fatal("the app is still there")
	default:
	}
	writer.Close()
	<-done
}
