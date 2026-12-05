package icon

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/hark/hark/internal/netguard"
)

// Every case here is a shape a real site was observed to produce. The resolver's job is narrow —
// site URL in, icon URL out — so the tests drive it through httptest rather than mocking the
// pieces, which is what caught the unquoted-attribute and HTML-as-ico cases during design.

// site builds a test server whose root serves html and whose other paths serve the given images.
func site(t *testing.T, html string, files map[string]struct{ contentType, body string }) *httptest.Server {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if f, ok := files[r.URL.Path]; ok {
			w.Header().Set("Content-Type", f.contentType)
			_, _ = w.Write([]byte(f.body))
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte(html))
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv
}

func png(path string) struct{ contentType, body string } {
	return struct{ contentType, body string }{"image/png", "PNG"}
}

func TestResolveStandardIconLink(t *testing.T) {
	srv := site(t, `<html><head><link rel="icon" href="/favicon.png"></head><body></body></html>`,
		map[string]struct{ contentType, body string }{"/favicon.png": png("/favicon.png")})

	got, err := testResolver(5*time.Second).Resolve(context.Background(), srv.URL)
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if got.URL != srv.URL+"/favicon.png" {
		t.Fatalf("url = %q, want %q", got.URL, srv.URL+"/favicon.png")
	}
	if got.Source != SourceLinkIcon {
		t.Fatalf("source = %q, want %q", got.Source, SourceLinkIcon)
	}
}

func TestResolveUnquotedAttributes(t *testing.T) {
	// blog.icecome.com publishes exactly this shape: no quotes around any attribute value.
	srv := site(t, `<html><head><link rel=icon href=/logo.png></head><body></body></html>`,
		map[string]struct{ contentType, body string }{"/logo.png": png("/logo.png")})

	got, err := testResolver(5*time.Second).Resolve(context.Background(), srv.URL)
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if got.URL != srv.URL+"/logo.png" {
		t.Fatalf("url = %q", got.URL)
	}
}

func TestResolvePrefers180x180(t *testing.T) {
	// lug.ustc.edu.cn declares thirteen apple-touch-icons; the square 180 is the right pick.
	srv := site(t, `<html><head>
<link rel="apple-touch-icon" sizes="57x57" href="/a57.png">
<link rel="apple-touch-icon" sizes="180x180" href="/a180.png">
<link rel="apple-touch-icon" sizes="72x72" href="/a72.png">
</head><body></body></html>`, map[string]struct{ contentType, body string }{
		"/a57.png":  png("57"),
		"/a180.png": png("180"),
		"/a72.png":  png("72"),
	})

	got, err := testResolver(5*time.Second).Resolve(context.Background(), srv.URL)
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if got.URL != srv.URL+"/a180.png" {
		t.Fatalf("url = %q, want the 180x180", got.URL)
	}
	if got.Source != SourceAppleTouch {
		t.Fatalf("source = %q", got.Source)
	}
}

func TestResolveRelativePath(t *testing.T) {
	srv := site(t, `<html><head><link rel="icon" href="../img/i.png"></head><body></body></html>`,
		map[string]struct{ contentType, body string }{"/img/i.png": png("i")})

	got, err := testResolver(5*time.Second).Resolve(context.Background(), srv.URL)
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if !strings.HasSuffix(got.URL, "/img/i.png") {
		t.Fatalf("url = %q, want it resolved against the site root", got.URL)
	}
}

func TestResolveProtocolRelative(t *testing.T) {
	srv := site(t, `<html><head><link rel="icon" href="//cdn.example.com/x.png"></head><body></body></html>`, nil)
	// The CDN host does not exist, so verification fails and the fallback is tried. What matters
	// is that the resolver did not crash or return the bare "//cdn..." string.
	got, err := testResolver(2*time.Second).Resolve(context.Background(), srv.URL)
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if strings.HasPrefix(got.URL, "//") {
		t.Fatalf("url = %q, want an absolute URL or empty", got.URL)
	}
}

func TestResolveDataURIRejected(t *testing.T) {
	srv := site(t, `<html><head><link rel="icon" href="data:image/png;base64,AAAA"></head><body></body></html>`,
		map[string]struct{ contentType, body string }{"/favicon.ico": {"image/x-icon", "ICO"}})

	got, err := testResolver(5*time.Second).Resolve(context.Background(), srv.URL)
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	// The data: URI is dropped, so the convention takes over.
	if !strings.HasSuffix(got.URL, "/favicon.ico") {
		t.Fatalf("url = %q, want the /favicon.ico fallback", got.URL)
	}
	if got.Source != SourceFaviconICO {
		t.Fatalf("source = %q", got.Source)
	}
}

func TestResolveManifestIcons(t *testing.T) {
	manifest := `{"icons":[{"src":"/m192.png","sizes":"192x192","type":"image/png"}]}`
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		_, _ = w.Write([]byte(`<html><head><link rel="manifest" href="/m.json"></head><body></body></html>`))
	})
	mux.HandleFunc("/m.json", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/manifest+json")
		_, _ = w.Write([]byte(manifest))
	})
	mux.HandleFunc("/m192.png", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		_, _ = w.Write([]byte("PNG"))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	got, err := testResolver(5*time.Second).Resolve(context.Background(), srv.URL)
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if !strings.HasSuffix(got.URL, "/m192.png") {
		t.Fatalf("url = %q, want the manifest icon", got.URL)
	}
	if got.Source != SourceManifest {
		t.Fatalf("source = %q", got.Source)
	}
}

func TestResolveFallsBackToFaviconICO(t *testing.T) {
	// haijiaoshi.com: no declarations at all, but /favicon.ico is a real icon.
	srv := site(t, `<html><head><title>no icons here</title></head><body></body></html>`,
		map[string]struct{ contentType, body string }{"/favicon.ico": {"image/x-icon", "ICO"}})

	got, err := testResolver(5*time.Second).Resolve(context.Background(), srv.URL)
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if !strings.HasSuffix(got.URL, "/favicon.ico") || got.Source != SourceFaviconICO {
		t.Fatalf("got %q from %q", got.URL, got.Source)
	}
}

func TestResolveHTMLMasqueradingAsFavicon(t *testing.T) {
	// blog.icecome.com answers /favicon.ico with an HTML error page and a 200. Storing that URL
	// would give the reader a permanently broken image, so it must count as "no icon".
	srv := site(t, `<html><head></head><body></body></html>`,
		map[string]struct{ contentType, body string }{
			"/favicon.ico": {"text/html; charset=utf-8", "<html>not found</html>"},
		})

	got, err := testResolver(5*time.Second).Resolve(context.Background(), srv.URL)
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if got.URL != "" {
		t.Fatalf("url = %q, want empty", got.URL)
	}
}

func TestResolveNoIconAnywhere(t *testing.T) {
	srv := site(t, `<html><head><title>plain</title></head><body></body></html>`, nil)

	got, err := testResolver(5*time.Second).Resolve(context.Background(), srv.URL)
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if got.URL != "" {
		t.Fatalf("url = %q, want empty", got.URL)
	}
}

func TestResolveNonHTMLIsNotAnError(t *testing.T) {
	// A site URL that points at a feed is a data problem, not a network one: it must not be
	// retried, so it comes back as "no icon" rather than ErrUnreachable.
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/rss+xml")
		_, _ = w.Write([]byte(`<?xml version="1.0"?><rss></rss>`))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	got, err := testResolver(5*time.Second).Resolve(context.Background(), srv.URL)
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if got.URL != "" {
		t.Fatalf("url = %q, want empty", got.URL)
	}
}

func TestResolveServerErrorIsRetryable(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	_, err := testResolver(5*time.Second).Resolve(context.Background(), srv.URL)
	if !errors.Is(err, ErrUnreachable) {
		t.Fatalf("err = %v, want ErrUnreachable", err)
	}
}

func TestResolveTimeoutIsRetryable(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(300 * time.Millisecond)
		w.Header().Set("Content-Type", "text/html")
		_, _ = w.Write([]byte(`<html></html>`))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	_, err := testResolver(50*time.Millisecond).Resolve(context.Background(), srv.URL)
	if err == nil {
		t.Fatal("expected a timeout error")
	}
	if !errors.Is(err, ErrUnreachable) {
		t.Fatalf("err = %v, want ErrUnreachable", err)
	}
}

func TestResolveEmptyOrInvalidSiteURL(t *testing.T) {
	r := testResolver(time.Second)
	for _, raw := range []string{"", "   ", "not a url", "ftp://example.com", "mailto:a@b.c"} {
		got, err := r.Resolve(context.Background(), raw)
		if err != nil {
			t.Errorf("%q: unexpected error %v", raw, err)
		}
		if got.URL != "" {
			t.Errorf("%q: url = %q, want empty", raw, got.URL)
		}
	}
}

func TestResolveStopsAtBody(t *testing.T) {
	// An icon declared after <body> is not honoured: browsers read the head, and a page that
	// hides a link in the body is not making a real declaration.
	srv := site(t, `<html><head></head><body><link rel="icon" href="/late.png"></body></html>`,
		map[string]struct{ contentType, body string }{"/late.png": png("late")})

	got, err := testResolver(5*time.Second).Resolve(context.Background(), srv.URL)
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if strings.Contains(got.URL, "late.png") {
		t.Fatalf("url = %q, want the body declaration ignored", got.URL)
	}
}

func TestResolveDeclaredButBrokenFallsThrough(t *testing.T) {
	// The declared icon 404s. The convention is still worth trying.
	srv := site(t, `<html><head><link rel="icon" href="/missing.png"></head><body></body></html>`,
		map[string]struct{ contentType, body string }{"/favicon.ico": {"image/x-icon", "ICO"}})

	got, err := testResolver(5*time.Second).Resolve(context.Background(), srv.URL)
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if !strings.HasSuffix(got.URL, "/favicon.ico") {
		t.Fatalf("url = %q, want the convention after a broken declaration", got.URL)
	}
}

func TestResolveRedirectsChangeTheBase(t *testing.T) {
	// A site that redirects / to /home must resolve a relative href against /home, not /.
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/" {
			http.Redirect(w, r, "/home/", http.StatusFound)
			return
		}
		w.Header().Set("Content-Type", "text/html")
		_, _ = w.Write([]byte(`<html><head><link rel="icon" href="i.png"></head><body></body></html>`))
	})
	mux.HandleFunc("/home/i.png", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		_, _ = w.Write([]byte("PNG"))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	got, err := testResolver(5*time.Second).Resolve(context.Background(), srv.URL+"/")
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if !strings.HasSuffix(got.URL, "/home/i.png") {
		t.Fatalf("url = %q, want it resolved against the post-redirect path", got.URL)
	}
}

func TestSizeScore(t *testing.T) {
	cases := map[string]int{
		"":        400, // no size at all ranks with "any"
		"any":     400,
		"16x16":   16,
		"32x32":   32,
		"180x180": 1000,
		"192x192": 192,
		"512x512": 512,
		"300x100": 150, // non-square is halved
		"garbage": 0,
	}
	for in, want := range cases {
		if got := sizeScore(in); got != want {
			t.Errorf("sizeScore(%q) = %d, want %d", in, got, want)
		}
	}
}

func TestTypeScore(t *testing.T) {
	if typeScore("image/svg+xml") <= typeScore("image/png") {
		t.Error("svg should outrank png")
	}
	if typeScore("image/png") <= typeScore("image/webp") {
		t.Error("png should outrank webp")
	}
	if typeScore("image/x-icon") != 0 {
		t.Error("ico should score zero")
	}
}

func TestResolveHref(t *testing.T) {
	base := mustParse(t, "https://example.com/dir/page")
	cases := map[string]string{
		"/a.png":                   "https://example.com/a.png",
		"a.png":                    "https://example.com/dir/a.png",
		"../b.png":                 "https://example.com/b.png",
		"//cdn.example.com/c":      "https://cdn.example.com/c",
		"https://x.example/d":      "https://x.example/d",
		"data:image/png;base64,AA": "",
		"javascript:alert(1)":      "",
		"":                         "",
		"   ":                      "",
	}
	for in, want := range cases {
		if got := resolveHref(in, base); got != want {
			t.Errorf("resolveHref(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestIsImageType(t *testing.T) {
	cases := map[string]bool{
		"image/png":                 true,
		"image/svg+xml":             true,
		"IMAGE/PNG":                 true,
		"image/png; charset=binary": true,
		"text/html":                 false,
		"application/octet-stream":  false,
		"":                          false,
	}
	for in, want := range cases {
		if got := isImageType(in); got != want {
			t.Errorf("isImageType(%q) = %v, want %v", in, got, want)
		}
	}
}

func TestParseManifestIcons(t *testing.T) {
	body := []byte(`{"icons":[{"src":"/a.png","sizes":"192x192","type":"image/png"},{"src":""},{"src":"/b.svg","type":"image/svg+xml"}]}`)
	got := parseManifestIcons(body)
	if len(got) != 2 {
		t.Fatalf("got %d icons, want 2 (the empty src is dropped)", len(got))
	}
	if got[0].href != "/a.png" || got[1].href != "/b.svg" {
		t.Fatalf("unexpected icons: %+v", got)
	}

	if len(parseManifestIcons([]byte("not json"))) != 0 {
		t.Error("a non-JSON body should yield no icons")
	}
}

func mustParse(t *testing.T, raw string) *url.URL {
	t.Helper()
	u, err := url.Parse(raw)
	if err != nil {
		t.Fatalf("parse %q: %v", raw, err)
	}
	return u
}

// testResolver builds a resolver that may dial the loopback fixtures above.
//
// Production uses NewResolver, which refuses loopback, private and link-local addresses; the
// address rule is exercised separately in internal/netguard.
func testResolver(timeout time.Duration) *Resolver {
	return NewGuardedResolver(timeout, netguard.AllowAll())
}

// ---------------------------------------------------------------- og:image

// A site that declares no icon link but does publish a social card. Real case: the aggregator
// blogtalk.org has an icon link that answers 404 and an og:image that works.
func TestResolveFallsBackToOpenGraph(t *testing.T) {
	srv := site(t, `<html><head>
<meta property="og:image" content="/card.png">
</head><body></body></html>`,
		map[string]struct{ contentType, body string }{"/card.png": png("/card.png")})

	got, err := testResolver(5*time.Second).Resolve(context.Background(), srv.URL)
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if got.URL != srv.URL+"/card.png" {
		t.Fatalf("url = %q, want %q", got.URL, srv.URL+"/card.png")
	}
	if got.Source != SourceOpenGraph {
		t.Fatalf("source = %q, want %q", got.Source, SourceOpenGraph)
	}
}

// The icon link wins over the card: a declared favicon is the site's own mark, while a card image
// is usually a wide banner.
func TestResolvePrefersIconLinkOverOpenGraph(t *testing.T) {
	srv := site(t, `<html><head>
<link rel="icon" href="/favicon.png">
<meta property="og:image" content="/card.png">
</head><body></body></html>`,
		map[string]struct{ contentType, body string }{
			"/favicon.png": png("/favicon.png"),
			"/card.png":    png("/card.png"),
		})

	got, err := testResolver(5*time.Second).Resolve(context.Background(), srv.URL)
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if got.URL != srv.URL+"/favicon.png" {
		t.Fatalf("url = %q, want the icon link %q", got.URL, srv.URL+"/favicon.png")
	}
}

// twitter:image is the same idea under another name, and some sites ship only that.
func TestResolveReadsTwitterImage(t *testing.T) {
	srv := site(t, `<html><head><meta name="twitter:image" content="/t.png"></head><body></body></html>`,
		map[string]struct{ contentType, body string }{"/t.png": png("/t.png")})

	got, err := testResolver(5*time.Second).Resolve(context.Background(), srv.URL)
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if got.Source != SourceOpenGraph || got.URL != srv.URL+"/t.png" {
		t.Fatalf("got %+v, want the twitter card image", got)
	}
}

// ---------------------------------------------------------------- hotlink-protected CDNs

// The Referer table is the whole reason the proxy endpoint exists, so each mapping is asserted.
func TestRefererFor(t *testing.T) {
	cases := map[string]string{
		"https://tvax3.sinaimg.cn/crop.0.0.1080.1080.180/x.jpg": "https://weibo.com/",
		"https://wx1.sinaimg.cn/large/x.jpg":                   "https://weibo.com/",
		"https://i2.hdslb.com/bfs/face/x.jpg":                  "https://www.bilibili.com/",
		"https://img3.doubanio.com/icon/x.jpg":                 "https://www.douban.com/",
		"https://example.com/icon.png":                         "",
		"https://notsinaimg.cn.example.com/x.png":              "",
		"":                                                     "",
		"not a url":                                            "",
	}
	for in, want := range cases {
		if got := RefererFor(in); got != want {
			t.Errorf("RefererFor(%q) = %q, want %q", in, got, want)
		}
	}
}

// Only the hosts that need it are proxied; everything else keeps loading straight from the source,
// which is what keeps the server out of the path of ordinary icons.
func TestNeedsProxy(t *testing.T) {
	if !NeedsProxy("https://tvax3.sinaimg.cn/x.jpg") {
		t.Error("a weibo CDN address should need the proxy")
	}
	if NeedsProxy("https://blog.example.com/favicon.png") {
		t.Error("an ordinary icon should not be proxied")
	}
}

// The probe has to send the Referer these hosts demand, or every avatar is judged "not an image"
// and the feed is recorded as having none.
func TestIsImageSendsRefererForProtectedHosts(t *testing.T) {
	var seen string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen = r.Header.Get("Referer")
		if r.Header.Get("Referer") == "" {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		w.Header().Set("Content-Type", "image/jpeg")
		_, _ = w.Write([]byte("JPG"))
	}))
	t.Cleanup(srv.Close)

	// The fixture's host is loopback, which is not in the table, so the probe sends no Referer and
	// gets the 403 — the same answer a hotlink-protected host gives. That is the control case.
	r := testResolver(5 * time.Second)
	if r.isImage(context.Background(), srv.URL+"/avatar.jpg") {
		t.Error("a host outside the table should get the fixture's 403")
	}
	if seen != "" {
		t.Errorf("Referer = %q, want none for an unlisted host", seen)
	}

	// With the mapping applied the request carries the value, and the same server says yes.
	req, err := http.NewRequest(http.MethodHead, srv.URL+"/avatar.jpg", nil)
	if err != nil {
		t.Fatal(err)
	}
	r.prepare(req, "https://tvax3.sinaimg.cn/avatar.jpg")
	if req.Header.Get("Referer") != "https://weibo.com/" {
		t.Errorf("Referer = %q, want the weibo origin", req.Header.Get("Referer"))
	}
}

// ---------------------------------------------------------------- the image proxy

// withRefererHost adds one table entry for the duration of a test.
//
// The proxy only serves hosts in the table, and every fixture listens on 127.0.0.1, so the entry
// is what makes the fixture reachable through the real code path instead of a mock.
func withRefererHost(t *testing.T, host, referer string) {
	t.Helper()
	previous, had := refererHosts[host]
	refererHosts[host] = referer
	t.Cleanup(func() {
		if had {
			refererHosts[host] = previous
			return
		}
		delete(refererHosts, host)
	})
}

// FetchImage streams a picture from a host the browser could not load, and sends the Referer that
// host demands. The server is a fixture that refuses a request without one, which is exactly how
// sinaimg and hdslb behave.
func TestFetchImageSendsRefererAndStreams(t *testing.T) {
	withRefererHost(t, "127.0.0.1", "https://weibo.com/")

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Referer") != "https://weibo.com/" {
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte("<html>hotlink</html>"))
			return
		}
		w.Header().Set("Content-Type", "image/jpeg; charset=binary")
		_, _ = w.Write([]byte("JPEGBYTES"))
	}))
	t.Cleanup(srv.Close)

	image, err := testResolver(5 * time.Second).FetchImage(context.Background(), srv.URL+"/avatar.jpg")
	if err != nil {
		t.Fatalf("fetch: %v", err)
	}
	defer image.Body.Close()

	body, err := io.ReadAll(image.Body)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	if string(body) != "JPEGBYTES" {
		t.Fatalf("body = %q, want the image bytes", body)
	}
	if image.ContentType != "image/jpeg" {
		t.Errorf("content type = %q, want image/jpeg without parameters", image.ContentType)
	}
}

// A host that answers with HTML is reported as not-an-image rather than streamed to the browser,
// so a hotlink wall cannot be stored as if it were a picture.
func TestFetchImageRejectsNonImages(t *testing.T) {
	withRefererHost(t, "127.0.0.1", "https://weibo.com/")

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte("<html>nope</html>"))
	}))
	t.Cleanup(srv.Close)

	_, err := testResolver(5 * time.Second).FetchImage(context.Background(), srv.URL+"/avatar.jpg")
	if !errors.Is(err, ErrNotImage) {
		t.Fatalf("err = %v, want ErrNotImage", err)
	}
}

// Only table hosts are served: the endpoint must not become a way to fetch any address through the
// server.
func TestFetchImageRefusesUnlistedHosts(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		_, _ = w.Write([]byte("PNG"))
	}))
	t.Cleanup(srv.Close)

	if _, err := testResolver(5 * time.Second).FetchImage(context.Background(), srv.URL+"/x.png"); err == nil {
		t.Fatal("an unlisted host should be refused")
	}
}

// ---------------------------------------------------------------- article source host

// The host an article comes from is what makes a per-site icon possible. Aggregators wrap the real
// address in a query parameter; the wrapper's own host is only the fallback.
func TestSourceHost(t *testing.T) {
	cases := map[string]string{
		// boyouquan and blogtalk publish this shape.
		"https://www.boyouquan.com/go?from=feed&link=https%3A%2F%2Fhux.ink%2Fposts%2Fx%2F": "hux.ink",
		"https://www.blogtalk.org/go?from=feed&link=https%3A%2F%2Fzhyok.cn%2Farchives%2F553": "zhyok.cn",
		// The wrapper's target carries a www, which is dropped so one site is one cache row.
		"https://aggregator.example/go?link=https%3A%2F%2Fwww.example.com%2Fpost": "example.com",
		// blogsclub's wrapper cannot be decoded, so the wrapper's own host is the answer.
		"https://www.blogsclub.org/jump?id=46118": "blogsclub.org",
		"https://blog.example.com/post/1":        "blog.example.com",
		"":                                       "",
		"not a url":                              "",
	}
	for in, want := range cases {
		if got := SourceHost(in); got != want {
			t.Errorf("SourceHost(%q) = %q, want %q", in, got, want)
		}
	}
}
