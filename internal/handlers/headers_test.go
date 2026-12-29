package handlers

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

// `style-src` must not carry 'unsafe-inline'. The frontend was rewritten so that no component
// declares an ordinary style property, and this is the assertion that keeps it that way: a policy
// that quietly regained the keyword would stop blocking injected `<style>` elements, and a feed
// article's own `<style>` block would restyle the whole reader.
func TestDocumentPolicyBlocksInlineStyles(t *testing.T) {
	if strings.Contains(documentPolicy, "'unsafe-inline'") {
		t.Fatalf("document policy allows inline styles: %s", documentPolicy)
	}
	// The keyword is per directive, so it must not appear with a style-src in any spelling.
	for _, directive := range strings.Split(documentPolicy, ";") {
		directive = strings.TrimSpace(directive)
		if strings.HasPrefix(directive, "style-src") && strings.Contains(directive, "unsafe") {
			t.Errorf("style-src relaxes the policy: %q", directive)
		}
	}
}

// The document policy is what a page needs and what a data answer is allowed to keep: it must name
// every directive the report found missing. The two strings are constants, so this is the one place
// their content is pinned.
func TestDocumentPolicyNamesTheCoreDirectives(t *testing.T) {
	for _, directive := range []string{
		"default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src",
		"connect-src 'self'", "frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'",
	} {
		if !strings.Contains(documentPolicy, directive) {
			t.Errorf("document policy is missing %q", directive)
		}
	}
	for _, forbidden := range []string{"'unsafe-eval'", "data: 'self'", "script-src *"} {
		if strings.Contains(documentPolicy, forbidden) {
			t.Errorf("document policy contains %q", forbidden)
		}
	}
}

// The data policy is the one a JSON, image or file answer carries: the directives that still mean
// something outside a document, and none of the fetch directives.
func TestDataPolicyHasNoFetchDirectives(t *testing.T) {
	for _, absent := range []string{"default-src", "script-src", "style-src", "img-src", "connect-src", "font-src"} {
		if strings.Contains(dataPolicy, absent) {
			t.Errorf("data policy names %q", absent)
		}
	}
	if !strings.Contains(dataPolicy, "frame-ancestors 'none'") {
		t.Error("data policy lost the framing rule")
	}
}

// The static route compresses the types whose saving matters and leaves the ones already encoded
// alone: a picture compressed again is CPU spent to make it bigger.
func TestCompressibleTypes(t *testing.T) {
	for _, ct := range []string{
		"application/javascript", "text/javascript; charset=utf-8", "text/css", "image/svg+xml",
	} {
		if !compressible(ct) {
			t.Errorf("%q should be compressible", ct)
		}
	}
	for _, ct := range []string{"image/png", "image/jpeg", "font/woff2", "application/octet-stream", ""} {
		if compressible(ct) {
			t.Errorf("%q should not be compressible", ct)
		}
	}
}

func TestAcceptsGzip(t *testing.T) {
	yes := []string{"gzip", "gzip, deflate, br", "x-gzip", "deflate, gzip;q=0.8"}
	no := []string{"", "deflate", "gzip;q=0", "br"}
	for _, header := range yes {
		if !acceptsGzip(header) {
			t.Errorf("%q should accept gzip", header)
		}
	}
	for _, header := range no {
		if acceptsGzip(header) {
			t.Errorf("%q should not accept gzip", header)
		}
	}
}

// A body that reached the writer through io.Copy — the way c.File sends a build artifact — must be
// compressed exactly like one that came through Write. The recorder has to notice both.
func TestGzipStaticCompressesACopiedBody(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(gzipStatic())
	r.GET("/assets/app.js", func(c *gin.Context) {
		c.Header("Content-Type", "application/javascript")
		c.Status(http.StatusOK)
		_, _ = io.Copy(c.Writer, strings.NewReader(strings.Repeat("x();\n", 400)))
	})

	req := httptest.NewRequest(http.MethodGet, "/assets/app.js", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)

	if got := rec.Header().Get("Content-Encoding"); got != "gzip" {
		t.Fatalf("Content-Encoding = %q, want gzip", got)
	}
	zr, err := gzip.NewReader(rec.Body)
	if err != nil {
		t.Fatalf("body is not gzip: %v", err)
	}
	body, err := io.ReadAll(zr)
	if err != nil {
		t.Fatalf("read compressed body: %v", err)
	}
	if want := strings.Repeat("x();\n", 400); string(body) != want {
		t.Errorf("copied body did not survive compression")
	}
}

// Gzip saves bytes only when there are enough of them: an empty file or a short SVG is smaller as
// it stands than as a gzip framing plus its content.
func TestGzipStaticSkipsTrivialBodies(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(gzipStatic())
	r.GET("/assets/tiny.svg", func(c *gin.Context) {
		c.Header("Content-Type", "image/svg+xml")
		c.Status(http.StatusOK)
		_, _ = c.Writer.WriteString("<svg/>")
	})

	req := httptest.NewRequest(http.MethodGet, "/assets/tiny.svg", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)

	if got := rec.Header().Get("Content-Encoding"); got != "" {
		t.Errorf("a tiny body was compressed: %q", got)
	}
	if rec.Body.String() != "<svg/>" {
		t.Errorf("body = %q", rec.Body.String())
	}
}

// A client that did not ask for gzip gets the bytes it expects, and an API path is never touched.
func TestGzipStaticLeavesPlainAndAPIClientsAlone(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(gzipStatic())
	handler := func(c *gin.Context) {
		c.Header("Content-Type", "application/javascript")
		c.Status(http.StatusOK)
		_, _ = c.Writer.WriteString(`console.log("hi")`)
	}
	r.GET("/assets/app.js", handler)
	r.GET("/api/v1/feeds", handler)

	for _, target := range []string{"/assets/app.js", "/api/v1/feeds"} {
		req := httptest.NewRequest(http.MethodGet, target, nil)
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		if got := rec.Header().Get("Content-Encoding"); got != "" {
			t.Errorf("%s without Accept-Encoding: Content-Encoding = %q", target, got)
		}
		if rec.Body.String() != `console.log("hi")` {
			t.Errorf("%s: body = %q", target, rec.Body.String())
		}
	}

	req := httptest.NewRequest(http.MethodGet, "/api/v1/feeds", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if got := rec.Header().Get("Content-Encoding"); got != "" {
		t.Errorf("API answer was compressed: Content-Encoding = %q", got)
	}
}

// A 404 on a static path must not become an empty 200: the wrapper has to forward the status the
// handler chose, and the Last-Modified it never set.
func TestGzipStaticKeepsTheHandlerStatus(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(gzipStatic())
	r.GET("/assets/missing.js", func(c *gin.Context) {
		c.Header("Content-Type", "text/plain")
		c.Status(http.StatusNotFound)
	})

	req := httptest.NewRequest(http.MethodGet, "/assets/missing.js", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)

	if rec.Code != http.StatusNotFound {
		t.Fatalf("status %d, want 404", rec.Code)
	}
	if got := rec.Header().Get("Content-Encoding"); got != "" {
		t.Errorf("a 404 was compressed: %q", got)
	}
}

// ginTestContext is the smallest gin context a header-only middleware needs.
type ginTestContext struct {
	ctx *gin.Context
}

func newTestContext(path string) *ginTestContext {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, path, nil)
	return &ginTestContext{ctx: c}
}

// The policy is present on every answer and is chosen before the status is written: net/http
// snapshots the header map once the status is logically written, so a decision made after the
// handler returns never reaches the wire. Both halves are pinned here — what the middleware sets up
// front, and what a data writer replaces it with.
func TestResponsePolicyIsSetBeforeTheStatus(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(responsePolicy())
	r.GET("/page", func(c *gin.Context) {
		c.Header("Content-Type", "text/html; charset=utf-8")
		c.Status(http.StatusOK)
	})
	r.GET("/data", func(c *gin.Context) {
		cspForData(c)
		c.JSON(http.StatusOK, gin.H{"status": "ok"})
	})

	for path, want := range map[string]string{"/page": documentPolicy, "/data": dataPolicy} {
		// Recorded live rather than with httptest, because the recorder keeps a header map that
		// still accepts writes after the status, and a test written against it would pass while the
		// real server dropped the header. That difference is what this change fixed.
		live := httptest.NewServer(r)
		req, _ := http.NewRequest(http.MethodGet, live.URL+path, nil)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			live.Close()
			t.Fatalf("%s: %v", path, err)
		}
		_, _ = io.Copy(io.Discard, res.Body)
		res.Body.Close()
		live.Close()

		if got := res.Header.Get("Content-Security-Policy"); got != want {
			t.Errorf("%s: policy over the wire = %q, want %q", path, got, want)
		}
	}
}

// The 404 for a missing build file reports the deployment time unless the header is removed before
// it is written.
func TestMissingBuildFileHasNoTimestamp(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(securityHeaders(), noStaleTimestamps(), staticCacheRule())
	r.NoRoute(func(c *gin.Context) {
		c.Header("Last-Modified", "Tue, 08 Dec 2026 01:58:48 GMT")
		c.Status(http.StatusNotFound)
	})

	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/missing.js", nil))

	if rec.Code != http.StatusNotFound {
		t.Fatalf("status %d, want 404", rec.Code)
	}
	if got := rec.Header().Get("Last-Modified"); got != "" {
		t.Errorf("Last-Modified = %q, want it dropped", got)
	}
}

// The administrator pages carry one inline script each and nothing else. Their policy must name
// that script's nonce and must not relax script-src in any other way.
func TestNoncePolicyAllowsOnlyThatScript(t *testing.T) {
	nonce := "b7Jx0dFq3sT1yLmA"
	policy := documentPolicyWithNonce(nonce)

	if !strings.Contains(policy, "script-src 'self' 'nonce-"+nonce+"';") {
		t.Fatalf("policy does not name the nonce: %s", policy)
	}
	for _, forbidden := range []string{"'unsafe-inline'", "'unsafe-eval'", "script-src *", "'strict-dynamic'"} {
		if strings.Contains(policy, forbidden) {
			t.Errorf("policy relaxes script-src with %q", forbidden)
		}
	}
	if strings.Contains(policy, "style-src 'self' 'nonce") {
		t.Error("a nonce was added to style-src; the pages have no inline styles to allow")
	}
}

// A nonce is per response and unpredictable: two pages must never receive the same one, or an
// injected script from one would be allowed on the other.
func TestFreshNonceIsUnpredictable(t *testing.T) {
	seen := make(map[string]bool, 64)
	for i := 0; i < 64; i++ {
		nonce := freshNonce()
		if len(nonce) < 20 {
			t.Fatalf("nonce %q is too short", nonce)
		}
		if seen[nonce] {
			t.Fatalf("nonce repeated: %q", nonce)
		}
		seen[nonce] = true
		// A nonce reaches the page through an HTML template, which escapes `+` and `/`. URL-safe
		// base64 is what keeps the header value and the attribute byte-identical.
		if strings.ContainsAny(nonce, "+/=") {
			t.Fatalf("nonce %q carries a character the template would escape", nonce)
		}
	}
}
