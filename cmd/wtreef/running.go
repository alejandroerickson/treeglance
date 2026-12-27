package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"time"

	"wtreef/internal/recent"
	"wtreef/internal/server"
)

const (
	runningTimeout      = 2 * time.Second
	runningOpenTimeout  = 30 * time.Second
	runningBodyBytesMax = 64 << 10
)

func defaultPort() string {
	_, port, err := net.SplitHostPort(defaultLocalListenAddress)
	if err != nil {
		panic("assertion failed: the default address has a port")
	}
	return port
}

// runningServer asks whether a wtreef has the default port, and which.
func runningServer() (server.LocalStatus, bool) {
	client := &http.Client{Timeout: runningTimeout}
	response, err := client.Get("http://" + defaultLocalListenAddress + server.StatusPath)
	if err != nil {
		return server.LocalStatus{}, false
	}
	defer response.Body.Close()
	status := server.LocalStatus{}
	if err := json.NewDecoder(io.LimitReader(response.Body, runningBodyBytesMax)).Decode(&status); err != nil {
		return server.LocalStatus{}, false
	}
	return status, response.StatusCode == http.StatusOK && status.App == server.LocalAppName
}

// handOver gives the change to the wtreef that is running, so that there is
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
	response, err := client.Post("http://"+defaultLocalListenAddress+server.OpenFolderPath, "application/json", bytes.NewReader(body))
	if err != nil {
		return false
	}
	defer response.Body.Close()
	return response.StatusCode == http.StatusOK
}
