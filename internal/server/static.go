package server

import (
	"bytes"
	"compress/gzip"
	"fmt"
	"hash/fnv"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strings"
	"sync"
	"time"
)

// contentTypes overrides the system MIME table (which differs between
// distributions and is not readable inside the sandbox anyway).
var contentTypes = map[string]string{
	".html":        "text/html; charset=utf-8",
	".js":          "text/javascript; charset=utf-8",
	".mjs":         "text/javascript; charset=utf-8",
	".css":         "text/css; charset=utf-8",
	".json":        "application/json",
	".webmanifest": "application/manifest+json",
	".svg":         "image/svg+xml",
	".png":         "image/png",
	".jpg":         "image/jpeg",
	".jpeg":        "image/jpeg",
	".webp":        "image/webp",
	".avif":        "image/avif",
	".gif":         "image/gif",
	".ico":         "image/x-icon",
	".woff2":       "font/woff2",
	".woff":        "font/woff",
	".ttf":         "font/ttf",
	".otf":         "font/otf",
	".mp3":         "audio/mpeg",
	".ogg":         "audio/ogg",
	".oga":         "audio/ogg",
	".opus":        "audio/ogg",
	".wav":         "audio/wav",
	".m4a":         "audio/mp4",
	".webm":        "video/webm",
	".mp4":         "video/mp4",
	".txt":         "text/plain; charset=utf-8",
	".wasm":        "application/wasm",
}

// compressible extensions are sent gzip-compressed to clients that accept it.
var compressible = map[string]bool{
	".html": true, ".js": true, ".mjs": true, ".css": true, ".json": true, ".webmanifest": true,
	".svg": true, ".txt": true, ".wasm": true, ".ttf": true, ".otf": true, ".wav": true,
}

// blocked extensions are never served (web/ also holds embed.go).
var blocked = map[string]bool{".go": true}

// assets serves the web client. For an embedded (immutable) file system the
// ETag and the gzip-compressed copy of each file are computed once.
type assets struct {
	fsys fs.FS
	dev  bool // files may change on disk: no caches, no long max-age

	mu    sync.Mutex
	cache map[string]*assetInfo
}

type assetInfo struct {
	etag string
	gz   []byte // nil when not worth compressing
}

func newAssets(fsys fs.FS, dev bool) *assets {
	return &assets{fsys: fsys, dev: dev, cache: map[string]*assetInfo{}}
}

// contentType returns the MIME type of a file name.
func contentType(name string) string {
	ext := strings.ToLower(path.Ext(name))
	if ct, ok := contentTypes[ext]; ok {
		return ct
	}
	if ct := mime.TypeByExtension(ext); ct != "" {
		return ct
	}
	return "application/octet-stream"
}

// cacheControl decides how long browsers may keep a file without asking.
// The page, scripts and styles are always revalidated (cheap 304s via the
// ETag), so an upgraded server never mixes old and new modules; media and
// fonts may be kept for an hour.
func (a *assets) cacheControl(name string) string {
	if a.dev {
		return "no-cache"
	}
	switch strings.ToLower(path.Ext(name)) {
	case ".html", ".js", ".mjs", ".css", ".json", ".webmanifest":
		return "no-cache"
	}
	return "public, max-age=3600"
}

func acceptsGzip(r *http.Request) bool {
	for _, part := range strings.Split(r.Header.Get("Accept-Encoding"), ",") {
		coding, params, _ := strings.Cut(strings.TrimSpace(part), ";")
		if strings.EqualFold(strings.TrimSpace(coding), "gzip") {
			q := strings.ReplaceAll(strings.TrimSpace(params), " ", "")
			return q != "q=0" && q != "q=0.0" && q != "q=0.00" && q != "q=0.000"
		}
	}
	return false
}

func (a *assets) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	p := path.Clean("/" + r.URL.Path)
	if p == "/" {
		p = "/index.html"
	}
	name := strings.TrimPrefix(p, "/")
	if !fs.ValidPath(name) || blocked[strings.ToLower(path.Ext(name))] || hiddenSegment(name) {
		http.NotFound(w, r)
		return
	}
	f, err := a.fsys.Open(name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || !st.Mode().IsRegular() {
		http.NotFound(w, r)
		return
	}

	h := w.Header()
	h.Set("Content-Type", contentType(name))
	h.Set("Cache-Control", a.cacheControl(name))
	ext := strings.ToLower(path.Ext(name))
	gzOK := compressible[ext]
	if gzOK {
		h.Set("Vary", "Accept-Encoding")
	}

	if a.dev {
		// files change under us: weak validator from size and time
		h.Set("ETag", fmt.Sprintf(`"%x-%x"`, st.Size(), st.ModTime().UnixNano()))
		a.serve(w, r, name, st.ModTime(), f)
		return
	}

	info, err := a.info(name, f, gzOK)
	if err != nil {
		http.Error(w, "read error", http.StatusInternalServerError)
		return
	}
	if info.gz != nil && acceptsGzip(r) && r.Header.Get("Range") == "" {
		h.Set("Content-Encoding", "gzip")
		h.Set("ETag", strings.TrimSuffix(info.etag, `"`)+`-gz"`)
		http.ServeContent(w, r, name, time.Time{}, bytes.NewReader(info.gz))
		return
	}
	h.Set("ETag", info.etag)
	// the hash read the file: open it again from the start
	f2, err := a.fsys.Open(name)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f2.Close()
	a.serve(w, r, name, time.Time{}, f2)
}

// serve streams f with Range and conditional request support.
func (a *assets) serve(w http.ResponseWriter, r *http.Request, name string, mod time.Time, f fs.File) {
	if rs, ok := f.(io.ReadSeeker); ok {
		http.ServeContent(w, r, name, mod, rs)
		return
	}
	b, err := io.ReadAll(f)
	if err != nil {
		http.Error(w, "read error", http.StatusInternalServerError)
		return
	}
	http.ServeContent(w, r, name, mod, bytes.NewReader(b))
}

// info returns the cached ETag (and gzip copy) of an embedded file.
func (a *assets) info(name string, f fs.File, gzOK bool) (*assetInfo, error) {
	a.mu.Lock()
	info := a.cache[name]
	a.mu.Unlock()
	if info != nil {
		return info, nil
	}
	b, err := io.ReadAll(f)
	if err != nil {
		return nil, err
	}
	h := fnv.New64a()
	h.Write(b)
	info = &assetInfo{etag: fmt.Sprintf(`"%x-%x"`, len(b), h.Sum64())}
	if gzOK && len(b) >= 1024 {
		var buf bytes.Buffer
		zw, _ := gzip.NewWriterLevel(&buf, gzip.BestCompression)
		zw.Write(b)
		zw.Close()
		if buf.Len() < len(b)*9/10 {
			info.gz = buf.Bytes()
		}
	}
	a.mu.Lock()
	a.cache[name] = info
	a.mu.Unlock()
	return info, nil
}

// hiddenSegment reports whether a path has a component starting with "."
// (dot files of a -static-dir checkout, editor swap files, .git).
func hiddenSegment(name string) bool {
	for _, s := range strings.Split(name, "/") {
		if strings.HasPrefix(s, ".") {
			return true
		}
	}
	return false
}
