package service

import (
	"context"
	"encoding/xml"
	"errors"
	"io"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

var program = Program{
	Path: "/opt/my tools/treeglance", Arguments: []string{"home", "-open=false"},
	Environment: []Variable{{Name: "PATH", Value: `/usr/bin:/a&b:/100%/"q"`}},
}

func TestMacAgentIsWellFormed(t *testing.T) {
	agent := macAgent(program, "/Users/ada/Library/Logs/treeglance.log")
	decoder := xml.NewDecoder(strings.NewReader(agent))
	for {
		if _, err := decoder.Token(); errors.Is(err, io.EOF) {
			break
		} else if err != nil {
			t.Fatalf("%v in\n%s", err, agent)
		}
	}
	for _, want := range []string{"<string>/opt/my tools/treeglance</string>", "<string>-open=false</string>", "/a&amp;b:"} {
		if !strings.Contains(agent, want) {
			t.Errorf("no %q in\n%s", want, agent)
		}
	}
	if _, err := exec.LookPath("plutil"); err == nil && runtime.GOOS == "darwin" {
		path := filepath.Join(t.TempDir(), "agent.plist")
		if err := writeFile(path, agent); err != nil {
			t.Fatal(err)
		}
		if output, err := exec.Command("plutil", "-lint", path).CombinedOutput(); err != nil {
			t.Fatalf("plutil: %s", output)
		}
	}
}

func TestUnitQuotes(t *testing.T) {
	text := unit(Program{Path: "/opt/my tools/treeglance", Arguments: []string{"home", "$x"}, Environment: program.Environment})
	for _, want := range []string{
		`ExecStart="/opt/my tools/treeglance" "home" "$$x"` + "\n",
		`Environment="PATH=/usr/bin:/a&b:/100%%/\"q\""` + "\n",
		"KillMode=process\n",
	} {
		if !strings.Contains(text, want) {
			t.Errorf("no %q in\n%s", want, text)
		}
	}
}

func TestWindowsCommandLine(t *testing.T) {
	got := windowsCommandLine(Program{Path: `C:\Users\O'Neil\treeglance.exe`, Arguments: []string{"home", "-open=false"}})
	want := `powershell.exe -NoProfile -WindowStyle Hidden -Command "Start-Process -WindowStyle Hidden -FilePath 'C:\Users\O''Neil\treeglance.exe' -ArgumentList 'home','-open=false'"`
	if got != want {
		t.Fatalf("got  %s\nwant %s", got, want)
	}
	// Windows has its own PATH for what it starts, and none of the rest.
	got = windowsStart(Program{
		Path: `C:\treeglance.exe`, Arguments: []string{"home"},
		Environment: []Variable{{Name: "PATH", Value: `C:\old`}, {Name: "TREEGLANCE_EDITOR", Value: `C:\O'Neil\ed.exe`}},
	})
	want = `$env:TREEGLANCE_EDITOR='C:\O''Neil\ed.exe'; Start-Process -WindowStyle Hidden -FilePath 'C:\treeglance.exe' -ArgumentList 'home'`
	if got != want {
		t.Fatalf("got  %s\nwant %s", got, want)
	}
}

func TestInstallRefusesATemporaryCopy(t *testing.T) {
	err := Install(context.Background(), Program{Path: "/home/ada/.npm/_npx/1a2b/node_modules/@treeglance/linux-x64/bin/treeglance"}, 0)
	if err == nil || !strings.Contains(err.Error(), "npx") {
		t.Fatalf("error = %v", err)
	}
}
