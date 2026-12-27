package desktop

import (
	"os/exec"
	"syscall"
)

// newProcess is exec.Command, but for batch files: Go quotes words for
// programs that read their own command line, and cmd.exe reads it otherwise.
func newProcess(command []string) (*exec.Cmd, error) {
	// "code" may turn out to be code.cmd.
	if found, err := exec.LookPath(command[0]); err == nil {
		command = append([]string{found}, command[1:]...)
	}
	if !isBatchFile(command[0]) {
		return exec.Command(command[0], command[1:]...), nil
	}
	line, err := batchCommandLine(command)
	if err != nil {
		return nil, err
	}
	process := exec.Command("cmd.exe")
	process.SysProcAttr = &syscall.SysProcAttr{CmdLine: line, HideWindow: true}
	return process, nil
}
