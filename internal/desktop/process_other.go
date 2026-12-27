//go:build !windows

package desktop

import "os/exec"

func newProcess(command []string) (*exec.Cmd, error) {
	return exec.Command(command[0], command[1:]...), nil
}
