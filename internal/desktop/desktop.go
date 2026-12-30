// Package desktop does what needs the person's own desktop: it opens pages
// and files, asks for a folder with the system's window, and reads paths the
// way people write them. It knows macOS, Windows, Linux, and Linux inside
// Windows (WSL), where the desktop is the Windows one.
package desktop

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

const (
	systemMac     = "darwin"
	systemWindows = "windows"
	systemLinux   = "linux"

	translateTimeout = 10 * time.Second
	// settleDelay is how long a program that was started gets to fail. One
	// that is still running after it is showing its window.
	settleDelay    = 2 * time.Second
	sessionTimeout = 2 * time.Second
	folderTitle    = "Which folder should Tree Glance show?"
)

var (
	ErrNoEditor     = errors.New("no editor found")
	ErrChooserBusy  = errors.New("a folder window is already open")
	ErrRelativePath = errors.New("not a full path")
)

// Desktop is this computer's. Its fields replace the real one in tests.
type Desktop struct {
	// Editor is the command the person chose for opening files, "" to look
	// for one.
	Editor string

	system      string
	wsl         bool
	home        string
	environment func(name string) string
	lookPath    func(name string) (string, error)
	exists      func(path string) bool
	// session lists the environment of the person's Linux session as
	// "NAME=value" lines, "" when there is none to ask.
	session  func() string
	choosing sync.Mutex
}

func New(editor string) *Desktop {
	home, err := os.UserHomeDir()
	if err != nil {
		home = ""
	}
	return &Desktop{
		Editor: editor, system: runtime.GOOS, wsl: isWSL(), home: home,
		environment: os.Getenv, lookPath: exec.LookPath,
		exists: func(path string) bool { _, err := os.Stat(path); return err == nil },
		session: func() string {
			ctx, cancel := context.WithTimeout(context.Background(), sessionTimeout)
			defer cancel()
			output, _ := exec.CommandContext(ctx, "systemctl", "--user", "show-environment").Output()
			return string(output)
		},
	}
}

// screen is what a program needs in its environment to find the person's
// screen, besides what Tree Glance has in its own. A Tree Glance that was started at
// sign-in on Linux came before the desktop and knows of none; the desktop
// tells systemd afterwards.
func (desktop *Desktop) screen() (variables []string, isThere bool) {
	if desktop.system != systemLinux || desktop.wsl || desktop.environment("DISPLAY") != "" || desktop.environment("WAYLAND_DISPLAY") != "" {
		return nil, true
	}
	for _, line := range strings.Split(desktop.session(), "\n") {
		name, value, _ := strings.Cut(line, "=")
		switch name {
		case "DISPLAY", "WAYLAND_DISPLAY":
			isThere = isThere || value != ""
			variables = append(variables, line)
		case "XAUTHORITY", "XDG_CURRENT_DESKTOP", "XDG_SESSION_TYPE":
			variables = append(variables, line)
		}
	}
	return variables, isThere
}

func isWSL() bool {
	if runtime.GOOS != systemLinux {
		return false
	}
	release, err := os.ReadFile("/proc/sys/kernel/osrelease")
	return err == nil && strings.Contains(strings.ToLower(string(release)), "microsoft")
}

// OpenPage shows a page of Tree Glance's own in the browser. It is best effort:
// the address is printed either way.
func (desktop *Desktop) OpenPage(address string) {
	for _, command := range desktop.pageCommands(address) {
		if _, err := desktop.lookPath(command[0]); err != nil {
			continue
		}
		if err := startAndForget(command); err == nil {
			return
		}
	}
}

func (desktop *Desktop) pageCommands(address string) [][]string {
	switch {
	case desktop.system == systemMac:
		return [][]string{{"open", address}}
	case desktop.system == systemWindows:
		return [][]string{{"rundll32", "url.dll,FileProtocolHandler", address}}
	case desktop.wsl:
		return [][]string{
			{"wslview", address},
			{"powershell.exe", "-NoProfile", "-Command", "Start-Process " + quotePowerShell(address)},
			{"xdg-open", address},
		}
	}
	return [][]string{{"xdg-open", address}}
}

// CanChooseFolder says whether this computer has a window to choose one with.
func (desktop *Desktop) CanChooseFolder() bool { return desktop.chooserCommand() != nil }

// ChooseFolder asks for a folder with the system's own window and returns
// its path, "" when the person closed it. Only one is open at a time.
func (desktop *Desktop) ChooseFolder(ctx context.Context) (string, error) {
	command := desktop.chooserCommand()
	if command == nil {
		return "", errors.New("this computer has no window for choosing a folder")
	}
	if !desktop.choosing.TryLock() {
		return "", ErrChooserBusy
	}
	defer desktop.choosing.Unlock()
	screen, _ := desktop.screen()
	chooser := exec.CommandContext(ctx, command[0], command[1:]...)
	chooser.Env = append(os.Environ(), screen...)
	output, err := chooser.Output()
	chosen := strings.TrimRight(string(output), "\r\n")
	if err != nil {
		var failure *exec.ExitError
		// Closing the window is an error for every one of these programs.
		if errors.As(err, &failure) && (failure.ExitCode() == 1 && chosen == "") {
			return "", nil
		}
		return "", fmt.Errorf("the folder window did not open: %w", err)
	}
	if chosen == "" {
		return "", nil
	}
	return desktop.Folder(ctx, chosen)
}

func (desktop *Desktop) chooserCommand() []string {
	switch {
	case desktop.system == systemMac:
		return []string{"osascript", "-e", "activate", "-e", `POSIX path of (choose folder with prompt "` + folderTitle + `")`}
	case desktop.system == systemWindows, desktop.wsl:
		if _, err := desktop.lookPath("powershell.exe"); err != nil {
			return nil
		}
		return []string{"powershell.exe", "-NoProfile", "-STA", "-Command", windowsChooser}
	}
	if _, isThere := desktop.screen(); !isThere {
		return nil
	}
	if _, err := desktop.lookPath("zenity"); err == nil {
		return []string{"zenity", "--file-selection", "--directory", "--title=" + folderTitle}
	}
	if _, err := desktop.lookPath("kdialog"); err == nil {
		return []string{"kdialog", "--title", folderTitle, "--getexistingdirectory", desktop.home}
	}
	return nil
}

// windowsChooser owns its dialog with a form on top of the other windows:
// without one it opens behind the browser.
const windowsChooser = `[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form -Property @{TopMost = $true}
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog -Property @{Description = '` + folderTitle + `'; ShowNewFolderButton = $false}
if ($dialog.ShowDialog($owner) -eq 'OK') { Write-Output $dialog.SelectedPath } else { exit 1 }`

// Folder turns a path as somebody typed, pasted or chose it into a full one:
// with quotes around it, "~" for home, as a file:// address, with a
// terminal's backslashes, or a Windows path inside WSL.
func (desktop *Desktop) Folder(ctx context.Context, text string) (string, error) {
	path := unquote(strings.TrimSpace(text))
	if address, err := url.Parse(path); err == nil && strings.EqualFold(address.Scheme, "file") {
		path = filepath.FromSlash(address.Path)
		if desktop.system == systemWindows {
			path = strings.TrimPrefix(path, `\`)
		}
	}
	if path == "~" || strings.HasPrefix(path, "~/") || (desktop.system == systemWindows && strings.HasPrefix(path, `~\`)) {
		path = filepath.Join(desktop.home, path[1:])
	}
	if desktop.wsl && isWindowsPath(path) {
		return desktop.fromWindows(ctx, path)
	}
	if desktop.system != systemWindows && strings.Contains(path, `\`) && !desktop.exists(path) {
		path = unescape(path)
	}
	if !filepath.IsAbs(path) {
		return "", ErrRelativePath
	}
	return filepath.Clean(path), nil
}

func (desktop *Desktop) fromWindows(ctx context.Context, path string) (string, error) {
	translateContext, cancel := context.WithTimeout(ctx, translateTimeout)
	defer cancel()
	output, err := exec.CommandContext(translateContext, "wslpath", "-u", path).Output()
	if err != nil {
		return "", fmt.Errorf("wslpath could not read %s: %w", path, err)
	}
	return filepath.Clean(strings.TrimRight(string(output), "\r\n")), nil
}

// isWindowsPath recognizes "C:\code", "C:/code" and `\\wsl$\Ubuntu\home`.
func isWindowsPath(path string) bool {
	if strings.HasPrefix(path, `\\`) {
		return true
	}
	if len(path) < 3 || path[1] != ':' || (path[2] != '\\' && path[2] != '/') {
		return false
	}
	letter := path[0] | 0x20
	return letter >= 'a' && letter <= 'z'
}

func unquote(text string) string {
	if len(text) >= 2 && (text[0] == '"' || text[0] == '\'') && text[len(text)-1] == text[0] {
		return text[1 : len(text)-1]
	}
	return text
}

// unescape undoes a shell's "my\ folder", as dragging into a terminal writes it.
func unescape(text string) string {
	plain := strings.Builder{}
	for index := 0; index < len(text); index++ {
		if text[index] == '\\' && index+1 < len(text) {
			index++
		}
		plain.WriteByte(text[index])
	}
	return plain.String()
}

// Place is path as people write it: with "~" for their home folder.
func (desktop *Desktop) Place(path string) string {
	if desktop.home == "" {
		return path
	}
	if path == desktop.home {
		return "~"
	}
	if rest, inside := strings.CutPrefix(path, desktop.home+string(filepath.Separator)); inside {
		return "~" + string(filepath.Separator) + rest
	}
	return path
}

func startAndForget(command []string) error {
	process := exec.Command(command[0], command[1:]...)
	if err := process.Start(); err != nil {
		return err
	}
	go func() { _ = process.Wait() }()
	return nil
}

// startAndSettle waits just long enough to hear of a program that failed.
func startAndSettle(command []string, environment []string) error {
	process, err := newProcess(command)
	if err != nil {
		return err
	}
	process.Env = append(os.Environ(), environment...)
	stderr := &boundedBuffer{}
	process.Stderr = stderr
	if err := process.Start(); err != nil {
		return err
	}
	finished := make(chan error, 1)
	go func() { finished <- process.Wait() }()
	select {
	case err := <-finished:
		if err != nil {
			return fmt.Errorf("%s: %w: %s", command[0], err, strings.TrimSpace(stderr.String()))
		}
		return nil
	case <-time.After(settleDelay):
		return nil
	}
}

const boundedBufferMax = 1024

// boundedBuffer keeps the start of what is written to it. The program may
// outlive the call that started it, so it is safe to write and read at once.
type boundedBuffer struct {
	mutex   sync.Mutex
	content []byte
}

func (buffer *boundedBuffer) Write(output []byte) (int, error) {
	buffer.mutex.Lock()
	defer buffer.mutex.Unlock()
	room := boundedBufferMax - len(buffer.content)
	buffer.content = append(buffer.content, output[:min(len(output), max(room, 0))]...)
	return len(output), nil
}

func (buffer *boundedBuffer) String() string {
	buffer.mutex.Lock()
	defer buffer.mutex.Unlock()
	return string(buffer.content)
}

func quotePowerShell(text string) string { return "'" + strings.ReplaceAll(text, "'", "''") + "'" }
