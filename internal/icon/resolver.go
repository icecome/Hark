// Package icon finds a site's icon by reading its HTML.
//
// A feed only carries an icon when its publisher bothered to declare one: <image> in RSS, <logo>
// or <icon> in Atom, icon or favicon in JSON Feed. Measured on a real 83-feed import, 47% of
// subscriptions had none, while 7 of 8 sampled sites did declare one in their HTML. This package
// closes that gap.
//
// It deliberately does one thing: turn a site URL into an icon URL. It does not know about the
// database, the scheduler or the models — the caller decides what to do with the answer.
package icon

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"

	"golang.org/x/net/html"

	"github.com/hark/hark/internal/netguard"
)

// maxHTML caps the page download. Only the <head> is needed; 2 MB is far past any real head and
// small enough that a misbehaving server cannot exhaust memory.
const maxHTML = 2 << 20

// userAgent is what a browser would send. Some sites serve a stripped page or a 403 to unknown
// agents; this is the same string internal/readability uses, which was verified against the sites
// this feature targets.
const userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

// maxRedirects mirrors the feed fetcher. Ten hops is ample for a redirect chain.
const maxRedirects = 10

// Source names what the icon came from, for logs and for deciding whether to trust it.
type Source string

const (
	// SourceLinkIcon is <link rel="icon"> or its "shortcut icon" spelling.
	SourceLinkIcon Source = "link-icon"
	// SourceAppleTouch is <link rel="apple-touch-icon">: usually a larger square mark.
	SourceAppleTouch Source = "apple-touch-icon"
	// SourceManifest is icons[0] from a web app manifest.
	SourceManifest Source = "manifest"
	// SourceOpenGraph is the og:image or twitter:image social card.
	SourceOpenGraph Source = "og-image"
	// SourceFaviconICO is the /favicon.ico convention, the last resort.
	SourceFaviconICO Source = "favicon-ico"
)

// Result is one lookup's outcome. An empty URL with a nil error means the site genuinely has no
// icon; the caller records that as "missing" and stops asking.
type Result struct {
	URL    string
	Source Source
}

// ErrUnreachable means the site could not be reached or answered with an error status. The caller
// treats it as retryable, unlike an empty Result.
var ErrUnreachable = errors.New("the site could not be reached")

// Resolver reads site HTML and extracts an icon URL.
type Resolver struct {
	client *http.Client
	guard  netguard.Policy
}

// NewResolver builds a resolver that refuses loopback, private and link-local targets.
func NewResolver(timeout time.Duration) *Resolver {
	return NewGuardedResolver(timeout, netguard.Default())
}

// NewGuardedResolver is NewResolver with an explicit outbound address policy.
//
// Site URLs come from feeds, which come from users, so the address rule is not optional in
// production. Tests pass netguard.AllowAll() because their fixtures listen on 127.0.0.1.
func NewGuardedResolver(timeout time.Duration, guard netguard.Policy) *Resolver {
	return &Resolver{
		guard: guard,
		client: &http.Client{
			Timeout:   timeout,
			Transport: guard.Transport(),
			CheckRedirect: func(req *http.Request, via []*http.Request) error {
				if len(via) >= maxRedirects {
					return errors.New("too many redirects")
				}
				return guard.CheckURL(req.URL.String())
			},
		},
	}
}

// Resolve returns the best icon for a site.
//
// Candidates are tried in the order the design settled on: <link rel="icon">, then
// apple-touch-icon, then og:image, then the web app manifest, then the /favicon.ico convention.
// The first one that answers with an image wins. A declared candidate that turns out not to be an
// image is skipped rather than fatal — sites do publish broken links.
func (r *Resolver) Resolve(ctx context.Context, siteURL string) (Result, error) {
	siteURL = strings.TrimSpace(siteURL)
	if siteURL == "" {
		return Result{}, nil
	}

	base, err := url.Parse(siteURL)
	if err != nil || (base.Scheme != "http" && base.Scheme != "https") || base.Host == "" {
		// A site URL that is not a URL is a data problem, not a network problem: do not retry.
		return Result{}, nil
	}

	declared, manifestURL, err := r.readHTML(ctx, siteURL)
	if err != nil {
		return Result{}, err
	}

	// P1, then P2. Both were declared in the same response, so neither costs another request.
	for _, group := range []struct {
		rel    string
		source Source
	}{
		{"icon", SourceLinkIcon},
		{"apple-touch-icon", SourceAppleTouch},
	} {
		candidates := declared[group.rel]
		if len(candidates) == 0 {
			continue
		}
		if found, ok := r.pickAndVerify(ctx, candidates, base); ok {
			return Result{URL: found, Source: group.source}, nil
		}
	}

	// P2.5: the social-card image. Plenty of sites ship no icon link at all but do declare
	// og:image, and for a site with no favicon of its own that picture is the only mark it
	// publishes. It ranks below the icon links because a card image is often a wide banner.
	if candidates := declared["og-image"]; len(candidates) > 0 {
		if found, ok := r.pickAndVerify(ctx, candidates, base); ok {
			return Result{URL: found, Source: SourceOpenGraph}, nil
		}
	}

	// P3: the manifest is a second request, so it only runs when the cheap options are exhausted.
	if manifestURL != "" {
		if found := r.fromManifest(ctx, manifestURL); found != "" {
			return Result{URL: found, Source: SourceManifest}, nil
		}
	}

	// P4: the convention. Checked last because a 404 is common and some hosts answer it with HTML.
	fallback := base.Scheme + "://" + base.Host + "/favicon.ico"
	if ok := r.isImage(ctx, fallback); ok {
		return Result{URL: fallback, Source: SourceFaviconICO}, nil
	}

	return Result{}, nil
}

// candidate is one <link> the HTML declared.
type candidate struct {
	href  string
	sizes string
	typ   string
}

// request builds one outbound request with the headers it carries and, before any body is read,
// the address rule applied to it.
//
// Every request this package makes goes through here for one reason: the dial control only sees
// sockets, and a `file:` or `gopher:` target never produces one, so the URL check is the only place
// the scheme is refused. It also stops a manifest that redirects to a private address from being
// followed before the counter-checked socket would have failed — the reader gets a recorded reason
// instead of a dial error.
func (r *Resolver) request(ctx context.Context, method, rawURL, accept string, ranged bool) (*http.Request, error) {
	if err := r.guard.CheckURL(rawURL); err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, method, rawURL, nil)
	if err != nil {
		return nil, err
	}
	r.prepare(req, rawURL)
	if accept != "" {
		req.Header.Set("Accept", accept)
	}
	if ranged {
		req.Header.Set("Range", "bytes=0-0")
	}
	return req, nil
}

// readHTML fetches the page and returns the declared icons grouped by rel, plus the manifest URL.
//
// Only the <head> is walked: an icon cannot be declared after <body>, and stopping early keeps a
// pathological page from being parsed in full.
func (r *Resolver) readHTML(ctx context.Context, siteURL string) (map[string][]candidate, string, error) {
	// A page on a hotlink-protected CDN is rare, but a site behind one would otherwise answer
	// 403 and be recorded as unreachable rather than iconless. That is why the Accept header is
	// passed here rather than set by the shared builder.
	req, err := r.request(ctx, http.MethodGet, siteURL, "text/html,application/xhtml+xml", false)
	if err != nil {
		if errors.Is(err, netguard.ErrBlocked) {
			// A refused address is a data problem, like a bad scheme: the same request will be
			// refused forever, so it must not be retried on backoff.
			return nil, "", nil
		}
		return nil, "", fmt.Errorf("%w: %v", ErrUnreachable, err)
	}

	res, err := r.client.Do(req)
	if err != nil {
		return nil, "", fmt.Errorf("%w: %v", ErrUnreachable, err)
	}
	defer res.Body.Close()

	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return nil, "", fmt.Errorf("%w: the site answered HTTP %d", ErrUnreachable, res.StatusCode)
	}

	// A site URL that points at a feed or an API is a data problem the caller should record as
	// "no icon", not something to retry: the same request will answer the same way forever.
	contentType := strings.ToLower(res.Header.Get("Content-Type"))
	if !strings.Contains(contentType, "text/html") && !strings.Contains(contentType, "application/xhtml") {
		return nil, "", nil
	}

	// The base for relative hrefs is where the response actually came from, after redirects: sites
	// routinely send http to https, and resolving "/a.png" against the pre-redirect URL can produce
	// the wrong origin.
	base := res.Request.URL

	body, err := io.ReadAll(io.LimitReader(res.Body, maxHTML))
	if err != nil {
		return nil, "", fmt.Errorf("%w: could not read the page: %v", ErrUnreachable, err)
	}

	icons, manifest := parseHead(body, base)
	return icons, manifest, nil
}

// parseHead extracts icon and manifest links from an HTML document.
//
// Splitting this out from the request keeps it testable without a server, and it is where the
// awkward parts live: unquoted attributes, protocol-relative hrefs, and data: URIs.
func parseHead(body []byte, base *url.URL) (map[string][]candidate, string) {
	out := map[string][]candidate{}
	manifest := ""

	tokenizer := html.NewTokenizer(strings.NewReader(string(body)))
	for {
		tt := tokenizer.Next()
		if tt == html.ErrorToken {
			return out, manifest
		}
		if tt != html.StartTagToken && tt != html.SelfClosingTagToken {
			continue
		}
		// The name is checked before the attribute count: <body> usually carries no attributes,
		// and skipping it on that basis would let a declaration after it through.
		name, hasAttr := tokenizer.TagName()
		if string(name) == "body" {
			// Nothing useful is declared after this point.
			return out, manifest
		}
		if !hasAttr {
			continue
		}
		if string(name) == "meta" {
			// Social-card images live in <meta property="og:image"> rather than in a <link>.
			attrs := readAttrs(tokenizer)
			if content := resolveHref(attrs["content"], base); content != "" {
				switch strings.ToLower(attrs["property"] + attrs["name"]) {
				case "og:image", "og:image:url", "og:image:secure_url", "twitter:image":
					out["og-image"] = append(out["og-image"], candidate{href: content})
				}
			}
			continue
		}
		if string(name) != "link" {
			continue
		}

		attrs := readAttrs(tokenizer)
		href := resolveHref(attrs["href"], base)
		if href == "" {
			continue
		}

		for _, rel := range strings.Fields(strings.ToLower(attrs["rel"])) {
			switch rel {
			case "icon", "shortcut":
				// "shortcut icon" is the legacy spelling; either token means the same thing.
				out["icon"] = append(out["icon"], candidate{href: href, sizes: attrs["sizes"], typ: attrs["type"]})
			case "apple-touch-icon", "apple-touch-icon-precomposed":
				out["apple-touch-icon"] = append(out["apple-touch-icon"], candidate{href: href, sizes: attrs["sizes"], typ: attrs["type"]})
			case "manifest":
				if manifest == "" {
					manifest = href
				}
			}
		}
	}
}

// readAttrs collects the attributes of the current start tag.
func readAttrs(z *html.Tokenizer) map[string]string {
	attrs := map[string]string{}
	for {
		key, val, more := z.TagAttr()
		name := strings.ToLower(string(key))
		// The first declaration of an attribute wins, matching what a browser does.
		if _, seen := attrs[name]; !seen {
			attrs[name] = string(val)
		}
		if !more {
			return attrs
		}
	}
}

// resolveHref turns a declared href into an absolute http(s) URL, or "" when it is unusable.
//
// data: URIs are dropped: they cannot be cached, their size is unbounded, and a row that stores
// one would carry a base64 blob in a 2048-character column.
func resolveHref(href string, base *url.URL) string {
	href = strings.TrimSpace(href)
	if href == "" {
		return ""
	}
	if strings.HasPrefix(strings.ToLower(href), "data:") {
		return ""
	}
	parsed, err := url.Parse(href)
	if err != nil {
		return ""
	}
	if base != nil {
		parsed = base.ResolveReference(parsed)
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return ""
	}
	if parsed.Host == "" {
		return ""
	}
	return parsed.String()
}

// pickAndVerify returns the best candidate that actually answers with an image.
//
// Candidates are ordered by the sizing rules before verification, so a site with thirteen
// apple-touch-icons does not cost thirteen requests when the best one works.
func (r *Resolver) pickAndVerify(ctx context.Context, candidates []candidate, base *url.URL) (string, bool) {
	for _, c := range sortCandidates(candidates) {
		href := resolveHref(c.href, base)
		if href == "" {
			continue
		}
		if r.isImage(ctx, href) {
			return href, true
		}
	}
	return "", false
}

// sortCandidates orders declared icons by how well they suit a square avatar slot.
//
// The rules come from what the sites actually publish: a 180x180 apple-touch-icon beats a 16x16
// favicon, PNG beats ICO because it scales without blur, and anything without a size keeps its
// document order.
func sortCandidates(in []candidate) []candidate {
	out := make([]candidate, len(in))
	copy(out, in)
	// Stable so equal scores keep document order.
	sort.SliceStable(out, func(i, j int) bool {
		sa, sb := sizeScore(out[i].sizes), sizeScore(out[j].sizes)
		if sa != sb {
			return sa > sb
		}
		return typeScore(out[i].typ) > typeScore(out[j].typ)
	})
	return out
}

// sizeScore ranks a sizes attribute. 180x180 is the size Apple recommends for a home-screen icon
// and is the closest thing to a standard square avatar; larger is also fine, smaller is worse.
func sizeScore(sizes string) int {
	sizes = strings.ToLower(strings.TrimSpace(sizes))
	if sizes == "" || sizes == "any" {
		// "any" is what an SVG declares: it scales perfectly, so it ranks with the good sizes.
		return 400
	}
	best := 0
	for _, part := range strings.Fields(sizes) {
		var w, h int
		if _, err := fmt.Sscanf(part, "%dx%d", &w, &h); err != nil {
			continue
		}
		if w <= 0 || h <= 0 {
			continue
		}
		// Square icons are preferred; a wide banner is the wrong shape for the slot.
		score := w
		if w != h {
			score = w / 2
		}
		if w == 180 && h == 180 {
			score = 1000
		}
		if score > best {
			best = score
		}
	}
	return best
}

// typeScore prefers formats that scale cleanly.
func typeScore(typ string) int {
	switch strings.ToLower(strings.TrimSpace(typ)) {
	case "image/svg+xml":
		return 3
	case "image/png":
		return 2
	case "image/webp":
		return 1
	}
	return 0
}

// fromManifest reads a web app manifest and returns its best icon.
func (r *Resolver) fromManifest(ctx context.Context, manifestURL string) string {
	req, err := r.request(ctx, http.MethodGet, manifestURL, "application/manifest+json,application/json", false)
	if err != nil {
		return ""
	}

	res, err := r.client.Do(req)
	if err != nil {
		// A manifest that will not load is not worth failing the whole lookup over: the caller
		// still has the /favicon.ico convention to try.
		return ""
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return ""
	}

	body, err := io.ReadAll(io.LimitReader(res.Body, maxHTML))
	if err != nil {
		return ""
	}

	icons := parseManifestIcons(body)
	if len(icons) == 0 {
		return ""
	}

	base := res.Request.URL
	for _, c := range sortCandidates(icons) {
		href := resolveHref(c.href, base)
		if href == "" {
			continue
		}
		if r.isImage(ctx, href) {
			return href
		}
	}
	return ""
}

// parseManifestIcons extracts the icon list from a web app manifest.
//
// The manifest is JSON, but it is a third-party document: an unparseable body means "no icons
// here", never an error the caller has to handle.
func parseManifestIcons(body []byte) []candidate {
	var doc struct {
		Icons []struct {
			Src   string `json:"src"`
			Sizes string `json:"sizes"`
			Type  string `json:"type"`
		} `json:"icons"`
	}
	if err := json.Unmarshal(body, &doc); err != nil {
		return nil
	}
	out := make([]candidate, 0, len(doc.Icons))
	for _, i := range doc.Icons {
		if strings.TrimSpace(i.Src) == "" {
			continue
		}
		out = append(out, candidate{href: i.Src, sizes: i.Sizes, typ: i.Type})
	}
	return out
}

// isImage reports whether a URL answers with an image content type.
//
// A HEAD is tried first because it is cheap; some hosts answer 405 or 501 to HEAD, so a ranged GET
// backs it up. Reading zero bytes is enough — the header carries the answer.
func (r *Resolver) isImage(ctx context.Context, rawURL string) bool {
	if ok, decided := r.headIsImage(ctx, rawURL); decided {
		return ok
	}

	req, err := r.request(ctx, http.MethodGet, rawURL, "image/*", true)
	if err != nil {
		return false
	}

	res, err := r.client.Do(req)
	if err != nil {
		return false
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return false
	}
	// Drain a single byte so the connection can be reused.
	_, _ = io.CopyN(io.Discard, res.Body, 1)
	return isImageType(res.Header.Get("Content-Type"))
}

// headIsImage runs the HEAD probe. The second return value says whether HEAD produced an answer;
// false means the caller should fall back to GET.
func (r *Resolver) headIsImage(ctx context.Context, rawURL string) (bool, bool) {
	req, err := r.request(ctx, http.MethodHead, rawURL, "image/*", false)
	if err != nil {
		return false, true
	}

	res, err := r.client.Do(req)
	if err != nil {
		// A HEAD that fails on the network may still succeed as a GET, but treating it as a
		// definite "no" keeps a dead host from costing two requests per candidate.
		return false, true
	}
	defer res.Body.Close()

	if res.StatusCode == http.StatusMethodNotAllowed || res.StatusCode == http.StatusNotImplemented {
		return false, false
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return false, true
	}
	return isImageType(res.Header.Get("Content-Type")), true
}

// prepare sets the headers every outbound image request carries.
//
// The Referer is only added for the CDNs that demand one (see referer.go). Sending it everywhere
// would break the sites that reject a foreign origin, which is most of them.
func (r *Resolver) prepare(req *http.Request, rawURL string) {
	req.Header.Set("User-Agent", userAgent)
	if referer := RefererFor(rawURL); referer != "" {
		req.Header.Set("Referer", referer)
	}
}

// isImageType reports whether a Content-Type names an image.
//
// This is the check that keeps `/favicon.ico` honest: several hosts answer that path with an HTML
// error page and a 200, and storing that URL would give the reader a permanently broken <img>.
func isImageType(contentType string) bool {
	contentType = strings.ToLower(strings.TrimSpace(contentType))
	if contentType == "" {
		return false
	}
	if idx := strings.IndexByte(contentType, ';'); idx >= 0 {
		contentType = strings.TrimSpace(contentType[:idx])
	}
	return strings.HasPrefix(contentType, "image/")
}
