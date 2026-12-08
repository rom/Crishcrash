// Package web holds the arcade launcher's browser UI and the bridge script
// injected into the games.
package web

import (
	"embed"
	"io/fs"
)

//go:embed index.html favicon.svg manifest.webmanifest css js vendor fonts img bridge
var files embed.FS

// FS returns the UI files.
func FS() fs.FS { return files }

// Bridge returns the bridge script source.
func Bridge() ([]byte, error) { return files.ReadFile("bridge/bridge.js") }
