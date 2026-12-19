// Package web holds the browser client, embedded into the binary.
package web

import "embed"

// FS is the web client: index.html, favicon.svg, manifest.webmanifest and
// the css/, js/ and fonts/ directories. Every name listed in the go:embed
// line must exist and every directory must contain at least one file whose
// name does not start with "." or "_", or the build fails. Add new
// top-level directories (img, audio, ...) to the line below.
//
//go:embed index.html favicon.svg manifest.webmanifest css js fonts
var FS embed.FS
