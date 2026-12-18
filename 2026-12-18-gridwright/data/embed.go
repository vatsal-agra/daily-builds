// Package data embeds the default wordlist so the binary is self-contained.
package data

import _ "embed"

// Words is the default scored wordlist (see ATTRIBUTION.md).
//
//go:embed words.dict
var Words string
