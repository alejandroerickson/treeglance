package main

import (
	"encoding/json"
	"net"
	"net/http"
	"testing"

	"treeglance/internal/server"
)

// newAccount gives the test a configuration folder of its own.
func newAccount(t *testing.T) {
	t.Helper()
	for _, name := range []string{"HOME", "XDG_CONFIG_HOME", "AppData"} {
		t.Setenv(name, t.TempDir())
	}
}

// takePort takes a free port among those of Tree Glance, from the last one down: a
// Tree Glance may be running on the first ones.
func takePort(t *testing.T) (net.Listener, int) {
	t.Helper()
	for port := firstPort + portsMax - 1; port > firstPort+portsMax/2; port-- {
		if listener, err := net.Listen("tcp", loopbackAddress(port)); err == nil {
			t.Cleanup(func() { listener.Close() })
			return listener, port
		}
	}
	t.Skip("no port is free")
	return nil, 0
}

// answerAs answers on listener as the Tree Glance of an account.
func answerAs(listener net.Listener, account string) {
	go func() {
		_ = http.Serve(listener, http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
			_ = json.NewEncoder(writer).Encode(server.LocalStatus{App: server.LocalAppName, API: server.LocalAPIVersion, User: account})
		}))
	}()
}

func portOf(listener net.Listener) int { return listener.Addr().(*net.TCPAddr).Port }

func TestOwnPort(t *testing.T) {
	newAccount(t)
	if port := ownPort(); port != firstPort {
		t.Fatalf("at first: %d", port)
	}
	for saved, want := range map[int]int{firstPort + 1: firstPort + 1, firstPort: firstPort, 80: firstPort, firstPort + portsMax: firstPort} {
		if err := saveOwnPort(saved); err != nil {
			t.Fatal(err)
		}
		if port := ownPort(); port != want {
			t.Errorf("saved %d, read %d, want %d", saved, port, want)
		}
	}
}

func TestListenLocalWhenThePortIsTaken(t *testing.T) {
	const kept, moved, refused, forNow = "kept", "moved", "refused", "for now"
	other := currentUser() + "1"
	testCases := []struct {
		name string
		// holder is whose Tree Glance has the port, "" for another program.
		holder  string
		service bool
		want    string
	}{
		{"another account's Tree Glance, service", other, true, moved},
		{"another account's Tree Glance, terminal", other, false, moved},
		{"this account's Tree Glance, service", currentUser(), true, refused},
		{"this account's Tree Glance, terminal", currentUser(), false, forNow},
		{"another program, service", "", true, refused},
		{"another program, terminal", "", false, forNow},
	}
	for _, testCase := range testCases {
		t.Run(testCase.name, func(t *testing.T) {
			newAccount(t)
			holder, taken := takePort(t)
			if testCase.holder == "" {
				go func() { _ = http.Serve(holder, http.NotFoundHandler()) }()
			} else {
				answerAs(holder, testCase.holder)
			}
			if err := saveOwnPort(taken); err != nil {
				t.Fatal(err)
			}
			listener, err := listenLocal(localOptions{service: testCase.service})
			got := refused
			if err == nil {
				defer listener.Close()
				got = forNow
				if portOf(listener) == ownPort() {
					got = moved
				}
			}
			if got != testCase.want {
				t.Fatalf("%s, want %s", got, testCase.want)
			}
			if got != moved && ownPort() != taken {
				t.Fatalf("the account's port changed from %d to %d", taken, ownPort())
			}
		})
	}
}

// Methodology: what `treeglance service install` does first, on a port that is
// free, then on one that is not.
func TestSettleOwnPort(t *testing.T) {
	newAccount(t)
	holder, port := takePort(t)
	if err := saveOwnPort(port); err != nil {
		t.Fatal(err)
	}
	if isMoved, err := settleOwnPort(); err != nil || !isMoved || ownPort() == port {
		t.Fatalf("taken: moved %v to %d, error %v", isMoved, ownPort(), err)
	}
	holder.Close()
	if err := saveOwnPort(port); err != nil {
		t.Fatal(err)
	}
	if isMoved, err := settleOwnPort(); err != nil || isMoved || ownPort() != port {
		t.Fatalf("free: moved %v to %d, error %v", isMoved, ownPort(), err)
	}
	listener, err := listenLocal(localOptions{service: true})
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	if portOf(listener) != port {
		t.Fatalf("the service listens on %d, not %d", portOf(listener), port)
	}
}
