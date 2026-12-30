package main

import (
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

const (
	// firstPort is every account's port until it turns out to be taken.
	firstPort = 3753
	// portsMax is how many are tried from there on.
	portsMax = 100
	// portFile has the account's port, once it is not the first.
	portFile = "port"
)

// configurationFile is where this account keeps one of Tree Glance's own files.
func configurationFile(name string) (string, error) {
	configuration, err := os.UserConfigDir()
	return filepath.Join(configuration, "treeglance", name), err
}

// ownPort is where this account's Tree Glance listens. Accounts on one computer
// share its ports but not a GitHub login, so each has its own port, and keeps
// it: the address is what people bookmark.
func ownPort() int {
	path, err := configurationFile(portFile)
	if err != nil {
		return firstPort
	}
	content, err := os.ReadFile(path)
	if err != nil {
		return firstPort
	}
	port, err := strconv.Atoi(strings.TrimSpace(string(content)))
	if err != nil || port < firstPort || port >= firstPort+portsMax {
		return firstPort
	}
	return port
}

func saveOwnPort(port int) error {
	path, err := configurationFile(portFile)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	return os.WriteFile(path, []byte(strconv.Itoa(port)+"\n"), 0o600)
}

func ownAddress() string { return loopbackAddress(ownPort()) }

// ownPage is the address of the opening page, without the slash at its end.
func ownPage() string { return "http://localhost:" + strconv.Itoa(ownPort()) }

func loopbackAddress(port int) string { return net.JoinHostPort("127.0.0.1", strconv.Itoa(port)) }

// listenOnNewPort makes the first free port this account's own.
func listenOnNewPort() (net.Listener, error) {
	for port := firstPort; port < firstPort+portsMax; port++ {
		listener, err := net.Listen("tcp", loopbackAddress(port))
		if err != nil {
			continue
		}
		if err := saveOwnPort(port); err != nil {
			listener.Close()
			return nil, fmt.Errorf("keeping port %d for this account: %w", port, err)
		}
		return listener, nil
	}
	return nil, fmt.Errorf("ports %d to %d are all taken", firstPort, firstPort+portsMax-1)
}

// settleOwnPort gives this account another port when it cannot have its own
// now, and says whether it did. No Tree Glance of this account may be running.
func settleOwnPort() (bool, error) {
	listener, err := net.Listen("tcp", ownAddress())
	isMoved := err != nil
	if isMoved {
		if listener, err = listenOnNewPort(); err != nil {
			return false, err
		}
	}
	return isMoved, listener.Close()
}
