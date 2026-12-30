// Package treeglance holds what goes with every copy of the program: its
// license, and the notices of where it came from and what it is built with.
// It is at the top of the repository because those files are.
package treeglance

import _ "embed"

// License is the MIT license, with the copyright lines of the original
// wtreef and of the work since.
//
//go:embed LICENSE
var License string

// Notice says where Tree Glance came from and what else a copy holds.
//
//go:embed NOTICE.md
var Notice string

// Licenses is both, as `treeglance license` prints them and the program
// serves them at /licenses.txt.
func Licenses() string { return License + "\n" + Notice }
