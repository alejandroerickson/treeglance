package desktop

import (
	"path/filepath"
	"strings"
)

// Editors that open a file in a window of their own, in the order they are
// looked for. An editor that needs a terminal is no use to a page.
var windowEditors = []struct {
	commands []string
	// macApplication is what macOS calls it, where its command is often missing.
	macApplication string
}{
	{[]string{"code"}, "Visual Studio Code"},
	{[]string{"cursor"}, "Cursor"},
	{[]string{"zed", "zeditor"}, "Zed"},
	{[]string{"windsurf"}, "Windsurf"},
	{[]string{"codium"}, "VSCodium"},
	{[]string{"code-insiders"}, "Visual Studio Code - Insiders"},
	{[]string{"subl"}, "Sublime Text"},
	{[]string{"idea"}, "IntelliJ IDEA"},
	{[]string{"webstorm"}, "WebStorm"},
	{[]string{"pycharm"}, "PyCharm"},
	{[]string{"goland"}, "GoLand"},
	{[]string{"rubymine"}, "RubyMine"},
	{[]string{"rider"}, "Rider"},
	{[]string{"mate"}, "TextMate"},
	{[]string{"gnome-text-editor"}, ""},
	{[]string{"gedit"}, ""},
	{[]string{"kate"}, ""},
	{[]string{"xed"}, ""},
	{[]string{"mousepad"}, ""},
}

// OpenInEditor opens a file in the person's editor. path must be a full one.
// It never hands the file to whatever the system opens it with, which for a
// script can mean running it.
func (desktop *Desktop) OpenInEditor(path string) error {
	command := desktop.editorCommand()
	if command == nil {
		return ErrNoEditor
	}
	return startAndSettle(append(command, path))
}

// editorCommand prefers what the person chose for wtreef, then what they set
// for every program, then the first editor that is installed.
func (desktop *Desktop) editorCommand() []string {
	if chosen := desktop.splitCommand(desktop.Editor); chosen != nil {
		return chosen
	}
	for _, name := range []string{"VISUAL", "EDITOR"} {
		if command := desktop.splitCommand(desktop.environment(name)); command != nil && isWindowEditor(command[0]) {
			return command
		}
	}
	for _, editor := range windowEditors {
		for _, command := range editor.commands {
			if found, err := desktop.lookPath(command); err == nil {
				return []string{found}
			}
		}
		if desktop.system != systemMac || editor.macApplication == "" {
			continue
		}
		for _, folder := range []string{"/Applications", filepath.Join(desktop.home, "Applications")} {
			application := filepath.Join(folder, editor.macApplication+".app")
			if desktop.exists(application) {
				return []string{"open", "-a", application}
			}
		}
	}
	switch {
	case desktop.system == systemMac:
		return []string{"open", "-t"}
	case desktop.system == systemWindows:
		return []string{"notepad.exe"}
	}
	return nil
}

// splitCommand reads "code -r" as a program and its arguments, and a path
// with spaces in it as one program.
func (desktop *Desktop) splitCommand(text string) []string {
	text = strings.TrimSpace(text)
	if text == "" {
		return nil
	}
	if whole := unquote(text); desktop.exists(whole) {
		if desktop.system == systemMac && strings.HasSuffix(whole, ".app") {
			return []string{"open", "-a", whole}
		}
		return []string{whole}
	}
	return strings.Fields(text)
}

func isWindowEditor(command string) bool {
	name := strings.ToLower(filepath.Base(command))
	for _, extension := range []string{".exe", ".cmd", ".bat"} {
		name = strings.TrimSuffix(name, extension)
	}
	for _, editor := range windowEditors {
		for _, known := range editor.commands {
			if name == known {
				return true
			}
		}
	}
	return false
}
