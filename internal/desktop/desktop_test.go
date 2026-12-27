package desktop

import (
	"context"
	"errors"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"testing"
)

// fake is a desktop with only the programs and files named here.
func fake(system string, programs []string, files []string, environment map[string]string) *Desktop {
	return &Desktop{
		system: system, home: "/home/ada",
		environment: func(name string) string { return environment[name] },
		lookPath: func(name string) (string, error) {
			if slices.Contains(programs, name) {
				return "/bin/" + name, nil
			}
			return "", exec.ErrNotFound
		},
		exists:  func(path string) bool { return slices.Contains(files, path) },
		session: func() string { return "" },
	}
}

func TestEditorCommand(t *testing.T) {
	testCases := map[string]struct {
		desktop *Desktop
		editor  string
		want    []string
	}{
		"chosen for wtreef":           {fake(systemLinux, []string{"code"}, nil, nil), "subl -n", []string{"subl", "-n"}},
		"chosen, with a space in it":  {fake(systemWindows, nil, []string{`C:\Program Files\ed.exe`}, nil), `"C:\Program Files\ed.exe"`, []string{`C:\Program Files\ed.exe`}},
		"chosen macOS application":    {fake(systemMac, nil, []string{"/Applications/My Editor.app"}, nil), "/Applications/My Editor.app", []string{"open", "-a", "/Applications/My Editor.app"}},
		"set for every program":       {fake(systemLinux, []string{"code"}, nil, map[string]string{"VISUAL": "zed --wait"}), "", []string{"zed", "--wait"}},
		"one that needs a terminal":   {fake(systemLinux, []string{"gedit"}, nil, map[string]string{"EDITOR": "vim"}), "", []string{"/bin/gedit"}},
		"installed without a command": {fake(systemMac, nil, []string{"/Applications/Cursor.app"}, nil), "", []string{"open", "-a", "/Applications/Cursor.app"}},
		"nothing on macOS":            {fake(systemMac, nil, nil, nil), "", []string{"open", "-t"}},
		"nothing on Windows":          {fake(systemWindows, nil, nil, nil), "", []string{"notepad.exe"}},
		"nothing on Linux":            {fake(systemLinux, nil, nil, nil), "", nil},
	}
	for name, testCase := range testCases {
		testCase.desktop.Editor = testCase.editor
		if got := testCase.desktop.editorCommand(); !slices.Equal(got, testCase.want) {
			t.Errorf("%s: %q, want %q", name, got, testCase.want)
		}
	}
	if err := fake(systemLinux, nil, nil, nil).OpenInEditor("/x"); !errors.Is(err, ErrNoEditor) {
		t.Fatalf("no editor: error = %v", err)
	}
}

func TestFolderReadsPathsAsPeopleWriteThem(t *testing.T) {
	if runtime.GOOS == systemWindows {
		t.Skip("the paths here are not Windows paths")
	}
	desktop := fake(systemLinux, nil, []string{`/odd\name`}, nil)
	testCases := map[string]string{
		"/code/app":            "/code/app",
		"  /code/app/ ":        "/code/app",
		"~":                    "/home/ada",
		"~/code/app":           "/home/ada/code/app",
		`"/code/my app"`:       "/code/my app",
		`/code/my\ app`:        "/code/my app",
		`/odd\name`:            `/odd\name`,
		"file:///code/my%20ap": "/code/my ap",
		"code/app":             "",
		"":                     "",
		"~ada/code":            "",
	}
	for text, want := range testCases {
		got, err := desktop.Folder(context.Background(), text)
		if got != want || (want == "") != errors.Is(err, ErrRelativePath) {
			t.Errorf("Folder(%q) = %q, error %v, want %q", text, got, err, want)
		}
	}
	for text, want := range map[string]bool{`C:\code`: true, "d:/x": true, `\\wsl$\Ubuntu`: true, "/mnt/c": false, "a:b": false, "1:/": false} {
		if isWindowsPath(text) != want {
			t.Errorf("isWindowsPath(%q) = %v", text, !want)
		}
	}
}

func TestPlaceShortensHome(t *testing.T) {
	desktop := New("")
	if desktop.home == "" {
		t.Skip("no home folder here")
	}
	inside := filepath.Join(desktop.home, "code")
	if got := desktop.Place(inside); got != "~"+string(filepath.Separator)+"code" {
		t.Fatalf("Place(%q) = %q", inside, got)
	}
	if got := desktop.Place(desktop.home + "2"); got != desktop.home+"2" {
		t.Fatalf("a folder beside home became %q", got)
	}
}

func TestChooserNeedsADesktop(t *testing.T) {
	if fake(systemLinux, []string{"zenity"}, nil, nil).CanChooseFolder() {
		t.Error("no display, no window")
	}
	if !fake(systemLinux, []string{"kdialog"}, nil, map[string]string{"WAYLAND_DISPLAY": "wayland-0"}).CanChooseFolder() {
		t.Error("kdialog is a window")
	}
	wsl := fake(systemLinux, []string{"powershell.exe"}, nil, nil)
	wsl.wsl = true
	if !wsl.CanChooseFolder() {
		t.Error("WSL has the Windows one")
	}
}

func TestScreenComesFromTheSession(t *testing.T) {
	desktop := fake(systemLinux, []string{"zenity"}, nil, nil)
	desktop.session = func() string { return "PATH=/bin\nDISPLAY=:0\nXAUTHORITY=/run/x=1\n" }
	variables, isThere := desktop.screen()
	if want := []string{"DISPLAY=:0", "XAUTHORITY=/run/x=1"}; !isThere || !slices.Equal(variables, want) {
		t.Fatalf("screen() = %q, %v, want %q", variables, isThere, want)
	}
	if !desktop.CanChooseFolder() {
		t.Error("the session has a screen")
	}
	desktop.environment = func(name string) string { return map[string]string{"DISPLAY": ":1"}[name] }
	if variables, isThere := desktop.screen(); !isThere || variables != nil {
		t.Errorf("with a screen of its own: %q, %v", variables, isThere)
	}
}

func TestBatchCommandLineQuotesEveryWord(t *testing.T) {
	got, err := batchCommandLine([]string{`C:\VS Code\code.cmd`, `C:\a&calc.txt`})
	want := `cmd.exe /d /v:off /s /c ""C:\VS Code\code.cmd" "C:\a&calc.txt""`
	if err != nil || got != want {
		t.Fatalf("got  %s, %v\nwant %s", got, err, want)
	}
	for _, name := range []string{`C:\%PATH%.txt`, "C:\\a\nb", `C:\a"b`} {
		if line, err := batchCommandLine([]string{"code.cmd", name}); err == nil {
			t.Errorf("%q became %s", name, line)
		}
	}
	for program, want := range map[string]bool{`C:\code.CMD`: true, "a.bat": true, "Code.exe": false, "code": false} {
		if isBatchFile(program) != want {
			t.Errorf("isBatchFile(%q) = %v", program, !want)
		}
	}
}
