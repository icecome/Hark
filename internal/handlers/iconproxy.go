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

	"github.com/gin-gonic/gin"

	"github.com/hark/hark/internal/icon"
)

// IconProxy serves GET /api/v1/icon?u=<encoded image URL>.
type IconProxy struct {
	icons *icon.Resolver
}

// NewIconProxy wires the proxy. A nil resolver makes every request answer 503, which is what an
// instance with icon probing disabled should do.
func NewIconProxy(icons *icon.Resolver) *IconProxy {
	return &IconProxy{icons: icons}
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
	_, _ = io.Copy(c.Writer, image.Body)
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
