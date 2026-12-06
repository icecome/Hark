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

// ProxyTimeout bounds one proxied image request. Shorter than a page fetch: the browser is waiting
// on a picture, and a stalled CDN should give up rather than hold the connection.
const ProxyTimeout = 15 * time.Second
