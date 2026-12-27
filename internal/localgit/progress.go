package localgit

import (
	"bytes"
	"regexp"
	"strconv"
)

// progressLineMax bounds what is kept of a line that has not ended yet.
const progressLineMax = 1024

// progressPattern matches what git prints while it fetches, such as
// "Receiving objects:  61% (31480/51200), 12.31 MiB | 4.10 MiB/s".
var progressPattern = regexp.MustCompile(`^(?:remote: )?([A-Z][A-Za-z ]+): +[0-9]+% \(([0-9]+)/([0-9]+)\)`)

// FetchProgress turns git's progress into numbers. It is the progress writer
// of a Fetch.
type FetchProgress struct {
	// OnObjects is told how many objects have arrived, of how many.
	OnObjects func(done int64, total int64)
	line      []byte
}

// Write never fails: progress is a nicety. git ends a line that it will
// print over with "\r", and the last one of each step with "\n".
func (progress *FetchProgress) Write(output []byte) (int, error) {
	rest := output
	for {
		end := bytes.IndexAny(rest, "\r\n")
		if end < 0 {
			break
		}
		progress.line = append(progress.line, rest[:end]...)
		if step, done, total, isProgress := parseProgressLine(string(progress.line)); isProgress && step == "Receiving objects" {
			progress.OnObjects(done, total)
		}
		progress.line = progress.line[:0]
		rest = rest[end+1:]
	}
	if len(progress.line)+len(rest) <= progressLineMax {
		progress.line = append(progress.line, rest...)
	}
	return len(output), nil
}

func parseProgressLine(line string) (step string, done int64, total int64, isProgress bool) {
	match := progressPattern.FindStringSubmatch(line)
	if match == nil {
		return "", 0, 0, false
	}
	done, doneErr := strconv.ParseInt(match[2], 10, 64)
	total, totalErr := strconv.ParseInt(match[3], 10, 64)
	return match[1], done, total, doneErr == nil && totalErr == nil && done <= total
}
