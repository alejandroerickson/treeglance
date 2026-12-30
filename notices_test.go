package treeglance

import (
	"strings"
	"testing"
)

// Methodology: what the MIT license asks is that the copyright lines and the
// permission notice go with every copy. The program carries them itself, so
// this checks the text that it prints and serves, not the files on disk.
func TestLicensesCarryEveryNotice(t *testing.T) {
	text := Licenses()
	for _, want := range []string{
		"Copyright (c) 2026 Mateusz Radomski",
		"Copyright (c) 2026 Alejandro Erickson",
		"Permission is hereby granted, free of charge",
		"https://github.com/mateuszradomski/wtreef",
		"Copyright 2009 The Go Authors.",
		"GNU General Public License version 2",
	} {
		if !strings.Contains(text, want) {
			t.Errorf("the licenses lack %q", want)
		}
	}
}
