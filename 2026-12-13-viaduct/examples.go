// Package viaduct embeds the example boards shipped with the tool.
package viaduct

import (
	"embed"
	"io/fs"
	"sort"
	"strings"
)

//go:embed examples/*.vd
var exampleFS embed.FS

// Example is a bundled board.
type Example struct {
	Name string `json:"name"`
	Text string `json:"text"`
}

// Examples returns the bundled example boards, sorted by name.
func Examples() []Example {
	var out []Example
	entries, _ := fs.ReadDir(exampleFS, "examples")
	for _, e := range entries {
		data, err := exampleFS.ReadFile("examples/" + e.Name())
		if err == nil {
			out = append(out, Example{Name: strings.TrimSuffix(e.Name(), ".vd"), Text: string(data)})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}
