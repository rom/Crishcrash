// Package web embeds the browser client (HTML, CSS, JavaScript modules).
package web

import (
	"embed"
	"io/fs"
)

//go:embed index.html favicon.svg manifest.webmanifest css js
var files embed.FS

// FS returns the embedded client file tree rooted at the web directory.
func FS() fs.FS { return files }
