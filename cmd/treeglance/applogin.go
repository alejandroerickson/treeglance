package main

import (
	"bufio"
	"io"
	"strings"
	"sync"
)

// loginLineBytesMax is far more than a token of GitHub's.
const loginLineBytesMax = 4096

// appLogin is the GitHub login of the desktop app, which starts Tree Glance as a
// part of itself. The app writes the token to Tree Glance's input, one a line:
// first when it starts Tree Glance, then whenever somebody signs in or out or
// GitHub renews the token. An empty line means signed out. The input closes
// when the app is gone, however it went, and Tree Glance goes with it.
//
// It is not in the environment, where it could not be renewed and every
// program of the account could read it.
type appLogin struct {
	mutex sync.Mutex
	token string
}

func newLoginScanner(input io.Reader) *bufio.Scanner {
	scanner := bufio.NewScanner(input)
	scanner.Buffer(make([]byte, 0, 256), loginLineBytesMax)
	return scanner
}

// read takes the next line as the login. It is false when the app is gone.
func (login *appLogin) read(scanner *bufio.Scanner) bool {
	if !scanner.Scan() {
		return false
	}
	token := strings.TrimSpace(scanner.Text())
	if strings.ContainsFunc(token, isInvalidTokenCharacter) {
		token = ""
	}
	login.mutex.Lock()
	login.token = token
	login.mutex.Unlock()
	return true
}

// follow keeps the login as the app has it, and returns when the app is gone.
func (login *appLogin) follow(scanner *bufio.Scanner) {
	for login.read(scanner) {
	}
}

// current is "" when nobody is signed in.
func (login *appLogin) current() string {
	login.mutex.Lock()
	defer login.mutex.Unlock()
	return login.token
}
