package icon

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// maxImage caps a proxied image. Feed icons and avatars are small, but this endpoint also serves
// article pictures: a 2000px Weibo photo is routinely 1–4MB, and 10 of the 159 distinct pictures
// in the fixture database are over 2MB. A cap below them turned the whole tile into a 502, which
// the reader saw as a blank square. 8MB covers every picture in that set with room to spare and
// still refuses a URL that points at a large file.
const maxImage = 8 << 20

// ErrNotImage means the address answered with something that is not an image.
var ErrNotImage = errors.New("that address did not answer with an image")

// Image is one fetched picture, ready to be written to a response.
type Image struct {
	Body        io.ReadCloser
	ContentType string
	// Size is the declared length, or -1 when the origin did not say.
	Size int64
}

// FetchImage downloads an image for the proxy endpoint.
//
// The reader's browser cannot load a hotlink-protected CDN: those hosts compare the Referer
// against the publisher's origin and the reader's own origin never matches. This method exists to
// send the value the CDN wants, and it deliberately accepts only the hosts in referer.go — the
// caller has already checked that, and checking again here keeps a mis-wired route from turning
// into an open image proxy for any address.
func (r *Resolver) FetchImage(ctx context.Context, rawURL string) (*Image, error) {
	rawURL = strings.TrimSpace(rawURL)
	parsed, err := url.Parse(rawURL)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return nil, fmt.Errorf("%w: not an http(s) address", ErrNotImage)
	}
	if !NeedsProxy(rawURL) {
		return nil, fmt.Errorf("%w: this host does not need a proxy", ErrNotImage)
	}

	// Queued behind the other pictures of the same screen, never rejected outright: the caller gets
	// a slot as soon as one frees up, or an error when its own deadline passes.
	if err := acquireProxySlot(ctx); err != nil {
		return nil, err
	}
	defer releaseProxySlot()

	// The address rule runs before the request is built, not only on the dial. A redirect chain is
	// followed by the client, so this check alone would be bypassed by an open redirector; the
	// transport's dial control covers every hop. Both are needed: a `file:` or `gopher:` target
	// never dials at all, and a port outside the public set would be covered by the dial only after
	// the request was already sent.
	if err := r.guard.CheckURL(rawURL); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrNotImage, err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	r.prepare(req, rawURL)
	req.Header.Set("Accept", "image/*")

	res, err := r.client.Do(req)
	if err != nil {
		return nil, err
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		res.Body.Close()
		return nil, fmt.Errorf("%w: the host answered HTTP %d", ErrNotImage, res.StatusCode)
	}
	if !isImageType(res.Header.Get("Content-Type")) {
		res.Body.Close()
		return nil, fmt.Errorf("%w: content type %q", ErrNotImage, res.Header.Get("Content-Type"))
	}

	// Only the declared type is forwarded: the origin may add charset or a boundary this response
	// does not reproduce, and a browser only needs the media type.
	contentType := strings.ToLower(strings.TrimSpace(res.Header.Get("Content-Type")))
	if idx := strings.IndexByte(contentType, ';'); idx >= 0 {
		contentType = strings.TrimSpace(contentType[:idx])
	}

	size := res.ContentLength
	if size > maxImage {
		res.Body.Close()
		return nil, fmt.Errorf("%w: the image is larger than %d bytes", ErrNotImage, maxImage)
	}

	return &Image{
		Body:        limitedBody{Reader: io.LimitReader(res.Body, maxImage), Closer: res.Body},
		ContentType: contentType,
		Size:        size,
	}, nil
}

// limitedBody caps the read without closing the underlying connection early.
type limitedBody struct {
	io.Reader
	io.Closer
}

// ProxyTimeout bounds one proxied image request.
//
// It used to be 15s, which is long enough for a stalled CDN to hold a connection until the browser
// gives up on the whole page instead. A picture that has not started arriving in five seconds is
// not going to arrive in fifteen, and the tile already has a plate to fall back to. Five seconds is
// also well under the browser's own per-connection budget, so the failure is reported as a missing
// picture rather than as a hung timeline.
const ProxyTimeout = 5 * time.Second

// proxyConcurrency caps simultaneous upstream image fetches.
//
// A social timeline asks for twenty pictures at once. Sending all twenty upstream in parallel does
// not make them arrive twenty times faster: the CDN rate-limits a burst from one client, and the
// instance is a single core whose TLS handshakes then compete with everything else. Four keeps a
// screen filling steadily without ever looking idle. The browser itself opens about six
// connections per origin, so this is the point above which more requests only add queueing.
const proxyConcurrency = 4

// proxySlots is the limiter. A semaphore rather than a worker pool: the callers are already
// concurrent (one goroutine per HTTP request) and only need their fan-out bounded.
var proxySlots = make(chan struct{}, proxyConcurrency)

// acquireProxySlot takes one fetch slot, or gives up when the caller's context is done.
//
// The wait is bounded by the same timeout as the fetch: a request that queued behind four slow
// pictures must still fail on time, or the queue itself becomes the stall it was meant to prevent.
func acquireProxySlot(ctx context.Context) error {
	select {
	case proxySlots <- struct{}{}:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func releaseProxySlot() {
	<-proxySlots
}
