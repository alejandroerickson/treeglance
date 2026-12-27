// Package folders finds a folder on this computer from what a browser says
// about one that was dropped on a page: its name and the names of some of
// what is in it, but not where it is.
package folders

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"time"
)

const (
	// matchesMax is more than anybody wants to choose between.
	matchesMax = 8
	// entriesMax bounds how much of the dropped folder is compared.
	entriesMax = 100
	// levelsMax and foldersMax bound the walk: "~/code/owner/repo" is three
	// levels down.
	levelsMax     = 6
	foldersMax    = 60_000
	walkTimeout   = 5 * time.Second
	searchTimeout = 3 * time.Second
	// missingShareMax forgives a file that came or went since the drop.
	missingShareMax = 0.1
)

// skippedNames hold what tools put there, not what people drop.
var skippedNames = map[string]struct{}{
	"node_modules": {}, "vendor": {}, "target": {}, "dist": {}, "venv": {}, "__pycache__": {}, "AppData": {}, "snap": {},
	"$RECYCLE.BIN": {}, "Windows": {}, "Program Files": {}, "Program Files (x86)": {}, "ProgramData": {},
}

// macPrivateNames are folders of a macOS home that no checkout is in.
// Looking into them makes macOS ask the person for permission.
var macPrivateNames = map[string]struct{}{
	"Library": {}, "Music": {}, "Pictures": {}, "Movies": {}, "Photos": {}, "Public": {}, "Applications": {},
}

// lateNames are looked into only when nothing was found elsewhere: macOS
// asks for permission for these too, but people do keep checkouts in them.
var lateNames = map[string]struct{}{"Desktop": {}, "Documents": {}, "Downloads": {}, "OneDrive": {}}

// Finder looks in the places a person's checkouts usually are.
type Finder struct {
	// Home is where the walk starts.
	Home string
	// LateRoots are walked last, such as the Windows folders seen from WSL.
	LateRoots []string
	// Known returns folders that were shown before. The dropped one is often
	// one of them, or beside one.
	Known func() []string
	// Search asks the system's own index for folders of that name.
	Search func(ctx context.Context, name string) []string
}

// NewFinder looks in the person's home folder and asks the system's index.
func NewFinder(known func() []string) *Finder {
	home, err := os.UserHomeDir()
	if err != nil {
		home = ""
	}
	finder := &Finder{Home: home, Known: known, Search: func(context.Context, string) []string { return nil }}
	if runtime.GOOS == "darwin" {
		finder.Search = searchSpotlight
	}
	if windowsHomes, err := filepath.Glob("/mnt/c/Users/*"); runtime.GOOS == "linux" && err == nil {
		finder.LateRoots = windowsHomes
	}
	return finder
}

// Find returns the folders named name that hold entries, the likeliest first.
// It stops at the first place that has any: known folders, then the
// system's index, then a walk from home.
func (finder *Finder) Find(ctx context.Context, name string, entries []string) []string {
	if !isPlainName(name) {
		return nil
	}
	entries = plainNames(entries)
	matches := func(candidates []string) []string {
		found := make([]string, 0)
		for _, candidate := range candidates {
			candidate = filepath.Clean(candidate)
			if !slices.Contains(found, candidate) && holds(candidate, entries) {
				found = append(found, candidate)
			}
		}
		return found[:min(len(found), matchesMax)]
	}
	candidates := make([]string, 0)
	for _, known := range finder.Known() {
		if filepath.Base(known) == name {
			candidates = append(candidates, known)
		}
		candidates = append(candidates, filepath.Join(filepath.Dir(known), name))
	}
	searchContext, cancelSearch := context.WithTimeout(ctx, searchTimeout)
	defer cancelSearch()
	// Together: a known folder may have a twin elsewhere, and then the person chooses.
	if found := matches(append(candidates, finder.Search(searchContext, name)...)); len(found) > 0 {
		return found
	}
	walkContext, cancelWalk := context.WithTimeout(ctx, walkTimeout)
	defer cancelWalk()
	if found := matches(walk(walkContext, []string{finder.Home}, name, false)); len(found) > 0 {
		return found
	}
	late := slices.Clone(finder.LateRoots)
	for lateName := range lateNames {
		late = append(late, filepath.Join(finder.Home, lateName))
	}
	slices.Sort(late)
	return matches(walk(walkContext, late, name, true))
}

// holds says whether a folder is there with nearly all of entries in it.
func holds(folder string, entries []string) bool {
	info, err := os.Stat(folder)
	if err != nil || !info.IsDir() {
		return false
	}
	missing := 0
	for _, entry := range entries {
		if _, err := os.Lstat(filepath.Join(folder, entry)); err != nil {
			missing++
		}
	}
	return float64(missing) <= float64(len(entries))*missingShareMax
}

// walk returns every folder named name below roots, level by level, so the
// ones nearest a root come first.
func walk(ctx context.Context, roots []string, name string, includeLate bool) []string {
	found := make([]string, 0)
	seen := 0
	level := make([]string, 0, len(roots))
	for _, root := range roots {
		if root != "" {
			level = append(level, root)
		}
	}
	for depth := 0; depth < levelsMax && len(level) > 0; depth++ {
		next := make([]string, 0)
		for _, folder := range level {
			if ctx.Err() != nil || seen >= foldersMax {
				return found
			}
			// An unreadable folder is one the person cannot have dropped.
			entries, err := os.ReadDir(folder)
			if err != nil {
				continue
			}
			for _, entry := range entries {
				if !entry.IsDir() || (depth == 0 && isSkippedAtTop(entry.Name(), includeLate)) || isSkipped(entry.Name()) {
					continue
				}
				seen++
				path := filepath.Join(folder, entry.Name())
				if entry.Name() == name {
					found = append(found, path)
				}
				next = append(next, path)
			}
		}
		level = next
	}
	return found
}

func isSkipped(name string) bool {
	_, isSkippedName := skippedNames[name]
	return isSkippedName || strings.HasPrefix(name, ".")
}

func isSkippedAtTop(name string, includeLate bool) bool {
	if _, isPrivate := macPrivateNames[name]; isPrivate && runtime.GOOS == "darwin" {
		return true
	}
	_, isLate := lateNames[name]
	return isLate && !includeLate
}

// searchSpotlight asks macOS's index, which covers every disk at once.
func searchSpotlight(ctx context.Context, name string) []string {
	escaped := strings.NewReplacer(`\`, `\\`, `"`, `\"`, `*`, `\*`).Replace(name)
	query := `kMDItemContentType == "public.folder" && kMDItemFSName == "` + escaped + `"`
	output, err := exec.CommandContext(ctx, "mdfind", "-0", query).Output()
	if err != nil {
		return nil
	}
	paths := strings.Split(strings.TrimSuffix(string(output), "\x00"), "\x00")
	return slices.DeleteFunc(paths, func(path string) bool {
		return path == "" || strings.Contains(path, "/node_modules/") || strings.Contains(path, "/Library/") || strings.Contains(path, "/.Trash/")
	})
}

// isPlainName accepts one path segment, so that what a page sends can never
// lead out of a folder.
func isPlainName(name string) bool {
	return name != "" && name != "." && name != ".." && !strings.ContainsAny(name, "/\\\x00") && len(name) <= 255
}

func plainNames(names []string) []string {
	plain := make([]string, 0, min(len(names), entriesMax))
	for _, name := range names {
		if isPlainName(name) && len(plain) < entriesMax {
			plain = append(plain, name)
		}
	}
	return plain
}
