package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"time"

	"treeglance/internal/service"
)

const (
	serviceTimeout      = 60 * time.Second
	serviceStartTimeout = 10 * time.Second
)

const serviceUsage = `Usage:
  treeglance service install     keep Tree Glance running, now and whenever you sign in
  treeglance service restart     run the version that is installed now, after an update
  treeglance service status      say whether it is running
  treeglance service uninstall   stop it, and don't start it again
  treeglance service run         what is kept running, for systems with their own
                             way to start programs

Each account on a computer has its own, at an address of its own.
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
			fmt.Println("treeglance: it no longer starts when you sign in")
		}
	case "restart":
		err = restartService(ctx)
	case "status":
		return serviceStatus(ctx)
	case "run":
		return showLocalOrFail(localOptions{home: true, service: true, editor: os.Getenv(editorVariable)})
	case "help", "-h", "-help", "--help":
		fmt.Print(serviceUsage)
	default:
		fmt.Fprint(os.Stderr, serviceUsage)
		return 2
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "treeglance:", err)
		return 1
	}
	return 0
}

func serviceProgram() (service.Program, error) {
	path, err := os.Executable()
	if err != nil {
		return service.Program{}, err
	}
	environment := []service.Variable{{Name: "PATH", Value: os.Getenv("PATH")}}
	if editor := os.Getenv(editorVariable); editor != "" {
		environment = append(environment, service.Variable{Name: editorVariable, Value: editor})
	}
	return service.Program{Path: path, Arguments: []string{"service", "run"}, Environment: environment}, nil
}

func installService(ctx context.Context) error {
	program, err := serviceProgram()
	if err != nil {
		return err
	}
	if _, err := exec.LookPath("git"); err != nil {
		return errors.New("git is not on the PATH, and Tree Glance needs it")
	}
	isInstalled, err := service.IsInstalled(ctx)
	if err != nil {
		return err
	}
	status, isRunning := runningServer()
	if isRunning && !isInstalled {
		return fmt.Errorf("Tree Glance is running already (process %d). Stop it, then run this again", status.PID)
	}
	takenPort, isMoved := ownPort(), false
	if !isRunning {
		if isMoved, err = settleOwnPort(); err != nil {
			return err
		}
	}
	if err := service.Install(ctx, program, status.PID); err != nil {
		return err
	}
	if err := waitForService(); err != nil {
		return err
	}
	fmt.Printf("treeglance: running, and it starts when you sign in\n  %s/\n", ownPage())
	if isMoved {
		fmt.Printf("  Another account or program has port %d, so this one is yours from now on.\n", takenPort)
	}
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
		return errors.New("it is not installed: run `treeglance service install`")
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
	fmt.Println("treeglance: running again")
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
	return fmt.Errorf("it was started but does not answer at %s/. Run `treeglance home` to see why", ownPage())
}

func serviceStatus(ctx context.Context) int {
	isInstalled, err := service.IsInstalled(ctx)
	if err != nil {
		fmt.Fprintln(os.Stderr, "treeglance:", err)
		return 1
	}
	status, isRunning := runningServer()
	switch {
	case isRunning && isInstalled:
		fmt.Printf("treeglance: running, and it starts when you sign in\n  %s/\n  %s\n", ownPage(), status.Version)
	case isRunning:
		fmt.Printf("treeglance: running, but it does not start when you sign in\n  %s/\n  %s\n", ownPage(), status.Version)
	case isInstalled:
		fmt.Println("treeglance: installed, but not running")
		return 1
	default:
		fmt.Println("treeglance: not installed. Run `treeglance service install` to keep it running")
		return 1
	}
	return 0
}
