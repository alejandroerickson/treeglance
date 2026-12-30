package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"runtime"
	"strings"
	"testing"

	"treeglance/internal/github"
	"treeglance/internal/server"
)

func TestAppFlagKeepsTreeGlanceToItself(t *testing.T) {
	parsed, err := parseLocalOptions([]string{"-app"}, true, io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	if !parsed.app || parsed.open || parsed.listenAddress != fallbackLocalListenAddress {
		t.Fatalf("-app opens no browser and takes a port of its own, got %+v", parsed)
	}
	// With an address of its own, a Tree Glance that is running already is not asked to show the page.
	if parsed, err = parseLocalOptions([]string{"-app", "-listen", "127.0.0.1:4000"}, true, io.Discard); err != nil || parsed.listenAddress != "127.0.0.1:4000" {
		t.Fatalf("-listen is kept, got %+v, %v", parsed, err)
	}
	if _, err = parseLocalOptions([]string{"-app"}, false, io.Discard); err == nil {
		t.Fatal("-app is for `treeglance home` only")
	}
}

func TestAppLoginIsTheOnlyOneThatCounts(t *testing.T) {
	// A gh that is installed must not be found, and a token of a terminal's must not be used.
	t.Setenv("PATH", t.TempDir())
	t.Setenv("GH_TOKEN", "from-a-terminal")
	login := &appLogin{}
	_, err := githubToken(context.Background(), login)
	var problem *server.Problem
	if !errors.As(err, &problem) || problem.Code != "no_login" || strings.Contains(problem.Title+problem.Advice, "gh ") {
		t.Fatalf("the app's page offers to sign in on no_login, got %v", err)
	}
	reader, writer := io.Pipe()
	scanner := newLoginScanner(reader)
	go func() { _, _ = io.WriteString(writer, "from-the-app\n") }()
	if !login.read(scanner) {
		t.Fatal("the app wrote a login")
	}
	if token, err := githubToken(context.Background(), login); err != nil || token != "from-the-app" {
		t.Fatalf("the app's login is used, got %q, %v", token, err)
	}
}

func TestAppLoginFollowsTheApp(t *testing.T) {
	reader, writer := io.Pipe()
	login := &appLogin{}
	gone := make(chan struct{})
	go func() {
		login.follow(newLoginScanner(reader))
		close(gone)
	}()
	// The app writes a login whenever it changes; the last line counts.
	expect := func(line string, want string) {
		t.Helper()
		if _, err := io.WriteString(writer, line); err != nil {
			t.Fatal(err)
		}
		for login.current() != want {
			runtime.Gosched()
		}
	}
	expect("first\n", "first")
	expect("renewed\n", "renewed")
	expect("\n", "")
	expect("again\n", "again")
	// What is not a token signs out instead of going into a header.
	expect("two words\n", "")
	select {
	case <-gone:
		t.Fatal("the app is still there")
	default:
	}
	writer.Close()
	<-gone
}

func TestAProblemNamesWhatTheAppCanDo(t *testing.T) {
	inApp, inTerminal := &pullRequests{appLogin: &appLogin{}}, &pullRequests{}
	if problem := inApp.noAccess("octocat can't read that.", "the link is wrong"); problem.Code != "not_found" || strings.Contains(problem.Advice, "gh auth") {
		t.Fatalf("the app has no gh to send somebody to: %+v", problem)
	}
	if problem := inTerminal.noAccess("octocat can't read that.", "the link is wrong"); problem.Code != "not_found" || !strings.Contains(problem.Advice, "`gh auth login`") {
		t.Fatalf("a terminal has gh: %+v", problem)
	}
	var problem *server.Problem
	if err := inApp.explainLogin(fmt.Errorf("asking: %w", github.ErrBadCredentials)); !errors.As(err, &problem) || problem.Code != "no_login" || strings.Contains(problem.Advice, "gh ") {
		t.Fatalf("a login that ran out is a missing login, got %v", err)
	}
	if err := inTerminal.explainLogin(github.ErrBadCredentials); !errors.As(err, &problem) || !strings.Contains(problem.Advice, "`gh auth login`") {
		t.Fatalf("a terminal has gh, got %v", err)
	}
	// An organization that lets in only the apps it approved. The app's page offers GitHub's page for asking on no_access.
	forbidden := fmt.Errorf("asking: %w", github.ErrForbidden)
	if err := inApp.explainLogin(forbidden); !errors.As(err, &problem) || problem.Code != "no_access" || problem.Status == http.StatusUnauthorized {
		t.Fatalf("an organization keeps the app out, got %v", err)
	}
	if err := inTerminal.explainLogin(forbidden); err != forbidden {
		t.Fatalf("a terminal's login is not Tree Glance's, got %v", err)
	}
	if other := errors.New("something else"); inApp.explainLogin(other) != other || inApp.explainLogin(nil) != nil {
		t.Fatal("other failures stay as they are")
	}
}
