package handlers

// The icon proxy.
//
// Most feed icons are loaded by the browser straight from the publisher, and that is the design:
// the server stores a URL, not bytes. A few image CDNs cannot work that way. Weibo's, Douban's and
// Bilibili's hosts compare the Referer against their own origin and answer 403 (or 418) to
// anything else, so an icon served from there renders as a broken image on every reader.
//
// This endpoint exists for exactly those hosts. It is not a general image proxy: the target must
// pass icon.NeedsProxy, which is a short list, so a signed-in account cannot use it to reach
// arbitrary addresses through the server.

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/hark/hark/internal/icon"
)

// IconProxy serves GET /api/v1/icon?u=<encoded image URL>.
type IconProxy struct {
	icons *icon.Resolver
	// cache holds recently served pictures, so a second request for the same address does not pay
	// the round trip to the CDN again. See imagecache.go for why it exists and what it costs.
	cache *imageCache
}

// NewIconProxy wires the proxy. A nil resolver makes every request answer 503, which is what an
// instance with icon probing disabled should do.
func NewIconProxy(icons *icon.Resolver) *IconProxy {
	return &IconProxy{icons: icons, cache: newImageCache(imageCacheBudget)}
}

// Serve streams one image.
func (h *IconProxy) Serve(c *gin.Context) {
	if h.icons == nil {
		fail(c, http.StatusServiceUnavailable, "icons_disabled", "Icon fetching is turned off on this instance")
		return
	}

	raw := c.Query("u")
	if raw == "" {
		fail(c, http.StatusBadRequest, "missing_url", "Pass the image address as u")
		return
	}
	target, err := url.QueryUnescape(raw)
	if err != nil {
		fail(c, http.StatusBadRequest, "bad_url", "The address is not valid")
		return
	}
	// The allow-list is checked here rather than only in FetchImage: answering 400 for an address
	// this route does not serve is more useful to a client than a generic fetch failure.
	if !icon.NeedsProxy(target) {
		fail(c, http.StatusBadRequest, "not_proxied", "This address does not need the proxy")
		return
	}

	// A hit answers without touching the network at all, which is the whole point on a link whose
	// round trip to this server is the slowest hop in the path.
	if hit, ok := h.cache.get(target); ok {
		writeCachedImage(c, hit)
		return
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), icon.ProxyTimeout)
	defer cancel()

	image, err := h.icons.FetchImage(ctx, target)
	if err != nil {
		if errors.Is(err, icon.ErrNotImage) {
			fail(c, http.StatusBadGateway, "not_an_image", "The address did not answer with an image")
			return
		}
		fail(c, http.StatusBadGateway, "fetch_failed", "The image could not be loaded")
		return
	}
	defer image.Body.Close()

	// The router sets no-store on every response so a stale timeline cannot be served from a
	// proxy cache. An icon is the opposite: it changes rarely, and re-fetching it on every render
	// would make this endpoint cost more than the broken image it replaces.
	c.Header("Cache-Control", "public, max-age=86400")
	c.Header("Content-Type", image.ContentType)
	if image.Size > 0 {
		c.Header("Content-Length", strconv.FormatInt(image.Size, 10))
	}
	// The content type was declared by the origin and verified here; sniffing could only disagree.
	c.Header("X-Content-Type-Options", "nosniff")

	c.Status(http.StatusOK)
	// A write error means the client went away mid-transfer. The response is already committed, so
	// there is nothing to report and nothing to retry.
	//
	// The bytes are buffered so the next request for this address is answered from memory. The
	// body is already capped by the fetch limit, so a picture truncated on the way in is not cached
	// as if it were whole: only a clean read is stored.
	cached, readErr := io.ReadAll(image.Body)
	if readErr == nil && len(cached) > 0 {
		h.cache.put(target, image.ContentType, cached)
	}
	_, _ = c.Writer.Write(cached)
}

// writeCachedImage answers from memory with the same headers a fresh fetch would set.
func writeCachedImage(c *gin.Context, hit imageCacheEntry) {
	c.Header("Cache-Control", "public, max-age=86400")
	c.Header("Content-Type", hit.contentType)
	c.Header("Content-Length", strconv.Itoa(len(hit.data)))
	c.Header("X-Content-Type-Options", "nosniff")
	// Lets a probe tell a served copy from a fetched one without reading the body.
	c.Header("X-Hark-Cache", "hit")
	c.Status(http.StatusOK)
	_, _ = c.Writer.Write(hit.data)
}

// proxyImageURL rewrites an icon address the browser cannot load into one this server serves.
//
// Everything else is returned unchanged: most icons load fine straight from the publisher, and
// routing them through here would put the server in the path of every image on every page.
func proxyImageURL(raw string) string {
	if !icon.NeedsProxy(raw) {
		return raw
	}
	return "/api/v1/icon?u=" + url.QueryEscape(raw)
}

// thumbImage asks the CDN for a smaller copy of a picture, for the slots that are a few hundred
// pixels wide.
//
// This is about bytes, not pixels. A Weibo post's lead picture is served from `/mw2000/` — 2000px
// wide — and a masonry card is 260–320px; the browser downloads 49MB to fill 30 cards at 300px
// each, which is what makes the social view the slowest screen in the app. The same photo at
// `/mw690/` is 12% of the bytes and still twice the widest card.
//
// Two hosts, two spellings, both measured against the live CDNs:
//
//	sinaimg.cn   /mw2000/, /large/, /woriginal/, /orj1080/, /mw1024/ → /mw690/
//	hdslb.com    no suffix → append `@480w_1e_1c` (480 wide, keep ratio)
//
// `/large/` and `/woriginal/` are 6.1MB and 1.8MB for the same photo that `/mw690/` serves in
// 153KB, so the mapping is by width prefix rather than by "already small enough".
//
// Anything else is returned unchanged. The callers keep the original URL for the full-size view, so
// this never decides what the lightbox shows — only what the grid downloads.
func thumbImage(raw string) string {
	if raw == "" {
		return raw
	}
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Host == "" {
		return raw
	}

	host := strings.ToLower(parsed.Hostname())
	switch {
	case host == "sinaimg.cn" || strings.HasSuffix(host, ".sinaimg.cn"):
		for _, prefix := range sinaWidthPrefixes {
			if strings.HasPrefix(parsed.Path, prefix) {
				parsed.Path = "/mw690/" + parsed.Path[len(prefix):]
				return parsed.String()
			}
		}
	case host == "hdslb.com" || strings.HasSuffix(host, ".hdslb.com"):
		// An address that already carries a transform (`@264w_264h_1e_1c`) was sized by the feed,
		// and an emote or avatar is already small. Rewriting either would either double the
		// transform or ask a 96px file to become 480.
		if strings.Contains(parsed.Path, "@") || strings.Contains(parsed.Path, "/emote/") || strings.Contains(parsed.Path, "/face/") {
			return raw
		}
		parsed.Path += "@480w_1e_1c"
		return parsed.String()
	}
	return raw
}

// sinaWidthPrefixes are the size segments Weibo's image host puts in front of the file name.
var sinaWidthPrefixes = []string{"/mw2000/", "/mw1024/", "/orj1080/", "/woriginal/", "/large/"}
