// Package web holds the browser UI's static files.
package web

import "embed"

// Static is the UI (index.html, app.js, style.css).
//
//go:embed static
var Static embed.FS
