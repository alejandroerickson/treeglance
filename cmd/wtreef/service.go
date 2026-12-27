package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"time"

	"wtreef/internal/service"
)

const (
	serviceTimeout      = 60 * time.Second
	serviceStartTimeout = 10 * time.Second
)

const serviceUsage = `Usage:
  wtreef service install     keep wtreef running, now and whenever you sign in
  wtreef service restart     run the wtreef that is installed now, after an update
  wtreef service status      say whether it is running
  wtreef service uninstall   stop it, and don't start it again
`

func runService(arguments []string) int {
	if len(arguments) != 1 {
		fmt.Fprint(os.Stderr, serviceUsage)
		return 2
	}
	ctx, cancel := context.WithTimeout(context.Background(), serviceTimeout)
	defer cancel()
	var err error
	switch arguments[0] {
	case "install":
		err = installService(ctx)
	case "uninstall":
		status, _ := runningServer()
		if err = service.Uninstall(ctx, status.PID); err == nil {
			fmt.Println("wtreef: it no longer starts when you sign in")
		}
	case "restart":
		err = restartService(ctx)
	case "status":
		return serviceStatus(ctx)
	case "help", "-h", "-help", "--help":
		fmt.Print(serviceUsage)
	default:
		fmt.Fprint(os.Stderr, serviceUsage)
		return 2
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "wtreef:", err)
		return 1
	}
	return 0
}

// serviceProgram listens on the default port and no other: the address is
// what people bookmark.
func serviceProgram() (service.Program, error) {
	path, err := os.Executable()
	if err != nil {
		return service.Program{}, err
	}
	environment := []service.Variable{{Name: "PATH", Value: os.Getenv("PATH")}}
	if editor := os.Getenv(editorVariable); editor != "" {
		environment = append(environment, service.Variable{Name: editorVariable, Value: editor})
	}
	return service.Program{Path: path, Arguments: []string{"home", "-open=false", "-listen", defaultLocalListenAddress}, Environment: environment}, nil
}

func installService(ctx context.Context) error {
	program, err := serviceProgram()
	if err != nil {
		return err
	}
	if _, err := exec.LookPath("git"); err != nil {
		return errors.New("git is not on the PATH, and wtreef needs it")
	}
	isInstalled, err := service.IsInstalled(ctx)
	if err != nil {
		return err
	}
	status, isRunning := runningServer()
	if isRunning && !isInstalled {
		return fmt.Errorf("a wtreef is running already (process %d). Stop it, then run this again", status.PID)
	}
	if err := service.Install(ctx, program, status.PID); err != nil {
		return err
	}
	if err := waitForService(); err != nil {
		return err
	}
	fmt.Printf("wtreef: running, and it starts when you sign in\n  http://localhost:%s/\n", defaultPort())
	if os.Getenv("GH_TOKEN")+os.Getenv("GITHUB_TOKEN") != "" {
		fmt.Println("  It does not see the GitHub token in this terminal. For private pull requests, run `gh auth login`.")
	}
	return nil
}

func restartService(ctx context.Context) error {
	isInstalled, err := service.IsInstalled(ctx)
	if err != nil {
		return err
	}
	if !isInstalled {
		return errors.New("it is not installed: run `wtreef service install`")
	}
	program, err := serviceProgram()
	if err != nil {
		return err
	}
	status, _ := runningServer()
	if err := service.Restart(ctx, program, status.PID); err != nil {
		return err
	}
	if err := waitForService(); err != nil {
		return err
	}
	fmt.Println("wtreef: running again")
	return nil
}

func waitForService() error {
	deadline := time.Now().Add(serviceStartTimeout)
	for time.Now().Before(deadline) {
		if _, isRunning := runningServer(); isRunning {
			return nil
		}
		time.Sleep(100 * time.Millisecond)
	}
	return fmt.Errorf("it was installed but does not answer on port %s. Another program, or another account's wtreef, may have that port", defaultPort())
}

func serviceStatus(ctx context.Context) int {
	isInstalled, err := service.IsInstalled(ctx)
	if err != nil {
		fmt.Fprintln(os.Stderr, "wtreef:", err)
		return 1
	}
	status, isRunning := runningServer()
	switch {
	case isRunning && isInstalled:
		fmt.Printf("wtreef: running, and it starts when you sign in\n  http://localhost:%s/\n  %s\n", defaultPort(), status.Version)
	case isRunning:
		fmt.Printf("wtreef: running, but it does not start when you sign in\n  http://localhost:%s/\n  %s\n", defaultPort(), status.Version)
	case isInstalled:
		fmt.Println("wtreef: installed, but not running")
		return 1
	default:
		fmt.Println("wtreef: not installed. Run `wtreef service install` to keep it running")
		return 1
	}
	return 0
}
