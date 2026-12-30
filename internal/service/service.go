// Package service keeps Tree Glance running: started when the person signs in,
// and as that person, never as an administrator. macOS does it with a launch
// agent, Linux and WSL with a systemd user unit, and Windows with an entry
// among the programs that start at sign-in.
package service

import (
	"context"
	"encoding/xml"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

const (
	macLabel    = "treeglance"
	unitName    = "treeglance.service"
	windowsRun  = `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`
	windowsName = "treeglance"

	bootstrapAttemptsMax = 10
	bootstrapPause       = 300 * time.Millisecond
)

// Program is what is kept running.
type Program struct {
	// Path is the Tree Glance binary, and Arguments what it is started with.
	Path      string
	Arguments []string
	// Environment is carried over from the terminal: a program started at
	// sign-in does not have the PATH that finds git and gh.
	Environment []Variable
}

type Variable struct {
	Name  string
	Value string
}

// Install starts program now and at every sign-in, in place of an earlier
// one. runningPID is as for Uninstall.
func Install(ctx context.Context, program Program, runningPID int) error {
	if strings.Contains(filepath.ToSlash(program.Path), "/_npx/") {
		return errors.New("npx keeps Tree Glance in a folder that it cleans up. Install Tree Glance first, then run this again")
	}
	switch runtime.GOOS {
	case "darwin":
		return installMac(ctx, program)
	case "windows":
		return installWindows(ctx, program, runningPID)
	}
	return installLinux(ctx, program)
}

// Uninstall stops it, and it is not started again. runningPID is the Tree Glance
// that answers now, 0 for none; only Windows needs to be told.
func Uninstall(ctx context.Context, runningPID int) error {
	switch runtime.GOOS {
	case "darwin":
		path, err := macFile()
		if err != nil {
			return err
		}
		// It fails when it is not running, which is what is wanted.
		_ = run(ctx, "launchctl", "bootout", macTarget())
		return removeIfThere(path)
	case "windows":
		if err := run(ctx, "reg", "delete", windowsRun, "/v", windowsName, "/f"); err != nil {
			return err
		}
		return stopProcess(runningPID)
	}
	path, err := unitFile()
	if err != nil {
		return err
	}
	if err := run(ctx, "systemctl", "--user", "disable", "--now", unitName); err != nil {
		return err
	}
	return removeIfThere(path)
}

// Restart runs the binary that is installed now, after an update.
func Restart(ctx context.Context, program Program, runningPID int) error {
	switch runtime.GOOS {
	case "darwin":
		return run(ctx, "launchctl", "kickstart", "-k", macTarget())
	case "windows":
		if err := stopProcess(runningPID); err != nil {
			return err
		}
		return startWindows(ctx, program)
	}
	return run(ctx, "systemctl", "--user", "restart", unitName)
}

// IsInstalled says whether it starts at sign-in.
func IsInstalled(ctx context.Context) (bool, error) {
	switch runtime.GOOS {
	case "darwin":
		path, err := macFile()
		return err == nil && isThere(path), err
	case "windows":
		return run(ctx, "reg", "query", windowsRun, "/v", windowsName) == nil, nil
	}
	path, err := unitFile()
	return err == nil && isThere(path), err
}

func installMac(ctx context.Context, program Program) error {
	path, err := macFile()
	if err != nil {
		return err
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	if err := writeFile(path, macAgent(program, filepath.Join(home, "Library", "Logs", "treeglance.log"))); err != nil {
		return err
	}
	_ = run(ctx, "launchctl", "bootout", macTarget())
	// launchd refuses a new one until the old one has gone, which takes a moment.
	for attempt := 1; ; attempt++ {
		err := run(ctx, "launchctl", "bootstrap", "gui/"+strconv.Itoa(os.Getuid()), path)
		if err == nil || attempt == bootstrapAttemptsMax || ctx.Err() != nil {
			return err
		}
		time.Sleep(bootstrapPause)
	}
}

func macFile() (string, error) {
	home, err := os.UserHomeDir()
	return filepath.Join(home, "Library", "LaunchAgents", macLabel+".plist"), err
}

func macTarget() string { return "gui/" + strconv.Itoa(os.Getuid()) + "/" + macLabel }

func macAgent(program Program, logPath string) string {
	text := strings.Builder{}
	text.WriteString(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>` + macLabel + `</string>
	<key>ProgramArguments</key>
	<array>
`)
	for _, argument := range append([]string{program.Path}, program.Arguments...) {
		text.WriteString("\t\t<string>" + escapeXML(argument) + "</string>\n")
	}
	text.WriteString("\t</array>\n\t<key>EnvironmentVariables</key>\n\t<dict>\n")
	for _, variable := range program.Environment {
		text.WriteString("\t\t<key>" + escapeXML(variable.Name) + "</key>\n\t\t<string>" + escapeXML(variable.Value) + "</string>\n")
	}
	// Started again after a crash, but not after it was asked to stop. When
	// another program has its port, it keeps trying, half a minute apart.
	text.WriteString(`	</dict>
	<key>RunAtLoad</key>
	<true/>
	<key>KeepAlive</key>
	<dict>
		<key>SuccessfulExit</key>
		<false/>
	</dict>
	<key>ThrottleInterval</key>
	<integer>30</integer>
	<key>StandardErrorPath</key>
	<string>` + escapeXML(logPath) + `</string>
</dict>
</plist>
`)
	return text.String()
}

func escapeXML(text string) string {
	escaped := strings.Builder{}
	// Writing to memory does not fail.
	_ = xml.EscapeText(&escaped, []byte(text))
	return escaped.String()
}

func installLinux(ctx context.Context, program Program) error {
	path, err := unitFile()
	if err != nil {
		return err
	}
	if err := run(ctx, "systemctl", "--user", "show-environment"); err != nil {
		return fmt.Errorf("this Linux does not run systemd for you, so nothing can keep Tree Glance running.\n"+
			"In WSL, add these two lines to /etc/wsl.conf, run `wsl --shutdown` in Windows, and try again:\n  [boot]\n  systemd=true\n"+
			"Anywhere else, start `treeglance service run` the way your desktop starts programs (%w)", err)
	}
	if err := writeFile(path, unit(program)); err != nil {
		return err
	}
	if err := run(ctx, "systemctl", "--user", "daemon-reload"); err != nil {
		return err
	}
	if err := run(ctx, "systemctl", "--user", "enable", unitName); err != nil {
		return err
	}
	return run(ctx, "systemctl", "--user", "restart", unitName)
}

func unitFile() (string, error) {
	configuration, err := os.UserConfigDir()
	return filepath.Join(configuration, "systemd", "user", unitName), err
}

func unit(program Program) string {
	command := make([]string, 0, 1+len(program.Arguments))
	for _, argument := range append([]string{program.Path}, program.Arguments...) {
		command = append(command, quoteUnit(argument, true))
	}
	text := "[Unit]\nDescription=Tree Glance, a map of what changed\n\n[Service]\nExecStart=" + strings.Join(command, " ") + "\n"
	for _, variable := range program.Environment {
		text += "Environment=" + quoteUnit(variable.Name+"="+variable.Value, false) + "\n"
	}
	// Only Tree Glance is stopped with it: an editor that it opened a file in is the
	// reader's. Tree Glance stops its own git.
	return text + "Restart=on-failure\nRestartSec=30\nKillMode=process\n\n[Install]\nWantedBy=default.target\n"
}

// quoteUnit writes one word of a unit file. "%" starts a specifier
// everywhere in it, and "$" a variable in a command line.
func quoteUnit(text string, isCommand bool) string {
	text = strings.NewReplacer(`\`, `\\`, `"`, `\"`, "%", "%%", "\n", `\n`).Replace(text)
	if isCommand {
		text = strings.ReplaceAll(text, "$", "$$")
	}
	return `"` + text + `"`
}

func installWindows(ctx context.Context, program Program, runningPID int) error {
	// It has the port that the new one needs.
	if err := stopProcess(runningPID); err != nil {
		return err
	}
	if err := run(ctx, "reg", "add", windowsRun, "/v", windowsName, "/t", "REG_SZ", "/d", windowsCommandLine(program), "/f"); err != nil {
		return err
	}
	return startWindows(ctx, program)
}

func startWindows(ctx context.Context, program Program) error {
	return run(ctx, "powershell.exe", "-NoProfile", "-Command", windowsStart(program))
}

// windowsCommandLine starts Tree Glance without the console window that Windows
// opens for it otherwise.
func windowsCommandLine(program Program) string {
	return `powershell.exe -NoProfile -WindowStyle Hidden -Command "` + strings.ReplaceAll(windowsStart(program), `"`, `\"`) + `"`
}

func windowsStart(program Program) string {
	quoted := make([]string, 0, len(program.Arguments))
	for _, argument := range program.Arguments {
		quoted = append(quoted, quotePowerShell(argument))
	}
	environment := ""
	for _, variable := range program.Environment {
		// Windows gives programs that start at sign-in the PATH by itself, and the one there may be newer.
		if variable.Name != "PATH" {
			environment += "$env:" + variable.Name + "=" + quotePowerShell(variable.Value) + "; "
		}
	}
	return environment + "Start-Process -WindowStyle Hidden -FilePath " + quotePowerShell(program.Path) + " -ArgumentList " + strings.Join(quoted, ",")
}

func quotePowerShell(text string) string { return "'" + strings.ReplaceAll(text, "'", "''") + "'" }

func stopProcess(pid int) error {
	if pid == 0 {
		return nil
	}
	process, err := os.FindProcess(pid)
	if err != nil {
		return err
	}
	return process.Kill()
}

func run(ctx context.Context, name string, arguments ...string) error {
	output, err := exec.CommandContext(ctx, name, arguments...).CombinedOutput()
	if err != nil {
		return fmt.Errorf("%s %s: %w: %s", name, strings.Join(arguments, " "), err, strings.TrimSpace(string(output)))
	}
	return nil
}

func writeFile(path string, content string) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	return os.WriteFile(path, []byte(content), 0o600)
}

func removeIfThere(path string) error {
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

func isThere(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}
