package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"os/user"
	"time"

	"treeglance/internal/recent"
	"treeglance/internal/server"
)

const (
	runningTimeout      = 2 * time.Second
	runningOpenTimeout  = 30 * time.Second
	runningBodyBytesMax = 64 << 10
)

// currentUser is the system's id for the account, "" when it has none.
func currentUser() string {
	account, err := user.Current()
	if err != nil {
		return ""
	}
	return account.Uid
}

// runningServer asks whether this account's Tree Glance has the account's port,
// and which. Another account's is none of ours: it has that person's GitHub
// login and their list.
func runningServer() (server.LocalStatus, bool) {
	status, isRunning := serverAt(ownAddress())
	if !isRunning || status.User != currentUser() {
		return server.LocalStatus{}, false
	}
	return status, true
}

// serverAt asks which Tree Glance listens on address, false for none.
func serverAt(address string) (server.LocalStatus, bool) {
	// A connection of its own: one that was kept may lead to a Tree Glance that has
	// given up the port since.
	transport := &http.Transport{}
	defer transport.CloseIdleConnections()
	client := &http.Client{Timeout: runningTimeout, Transport: transport}
	response, err := client.Get("http://" + address + server.StatusPath)
	if err != nil {
		return server.LocalStatus{}, false
	}
	defer response.Body.Close()
	status := server.LocalStatus{}
	if err := json.NewDecoder(io.LimitReader(response.Body, runningBodyBytesMax)).Decode(&status); err != nil {
		return server.LocalStatus{}, false
	}
	if response.StatusCode != http.StatusOK || status.App != server.LocalAppName {
		return server.LocalStatus{}, false
	}
	return status, true
}

// handOver gives the change to the Tree Glance that is running, so that there is
// one, with one list of recent changes. False when there is none that takes
// it; then this process shows the change itself.
func handOver(shown *recent.Key) bool {
	status, isRunning := runningServer()
	if !isRunning || status.API != server.LocalAPIVersion {
		return false
	}
	if shown == nil || shown.Folder == "" {
		return true
	}
	body, err := json.Marshal(server.LocalFolderRequest{Folder: shown.Folder, Base: shown.Base})
	if err != nil {
		return false
	}
	client := &http.Client{Timeout: runningOpenTimeout}
	response, err := client.Post("http://"+ownAddress()+server.OpenFolderPath, "application/json", bytes.NewReader(body))
	if err != nil {
		return false
	}
	defer response.Body.Close()
	return response.StatusCode == http.StatusOK
}
