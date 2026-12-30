package main

import (
	"fmt"
	"os"
	"runtime/debug"
	"strings"
)

// version is the release this binary was built for. A release's build sets
// it through the linker (npm/build.mjs, and build.mjs with TREEGLANCE_VERSION);
// other builds leave it empty.
var version = ""

const shortRevisionLength = 12

func printVersion() {
	buildInfo, _ := debug.ReadBuildInfo()
	fmt.Fprintln(os.Stdout, versionText(version, buildInfo))
}

// versionText names the release, if any, and the commit the go command
// stamped into the binary. buildInfo may be nil.
func versionText(release string, buildInfo *debug.BuildInfo) string {
	text := "Tree Glance development build"
	if release != "" {
		text = "Tree Glance " + release
	}
	if buildInfo == nil {
		return text
	}
	settings := make(map[string]string, len(buildInfo.Settings))
	for _, setting := range buildInfo.Settings {
		settings[setting.Key] = setting.Value
	}
	revision := settings["vcs.revision"]
	if revision == "" {
		return text
	}
	details := []string{revision[:min(len(revision), shortRevisionLength)]}
	if date, _, found := strings.Cut(settings["vcs.time"], "T"); found {
		details = append(details, date)
	}
	if settings["vcs.modified"] == "true" {
		details = append(details, "with uncommitted changes")
	}
	return text + " (" + strings.Join(details, ", ") + ")"
}
