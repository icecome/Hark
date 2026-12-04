// Package readability fetches an article page and extracts the readable body.
//
// Most feeds ship a summary and link out; the reader needs the whole article. The extraction
// itself is go-readability (the Go port of Mozilla's Readability), which handles the awkward part:
// finding the content container among navigation, sidebars and comment sections.
package readability

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	readability "github.com/go-shiori/go-readability"

	"github.com/hark/hark/internal/netguard"
)

// maxHTML caps the page download. Articles are rarely over a megabyte; 8 MB leaves room for image
// heavy pages without letting a misconfigured URL stream indefinitely.
const maxHTML = 8 << 20

// userAgent is what a browser would send. Some sites serve a stripped page (or a 403) to unknown
// agents, and a reader asking for the article is indistinguishable from a browser reading it.
const userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

// ErrNoContent means the page was fetched but nothing readable was found.
var ErrNoContent = errors.New("no readable content on that page")

// Extractor downloads and parses article pages.
type Extractor struct {
	client *http.Client
	guard  netguard.Policy
}

// NewExtractor builds an extractor that refuses loopback, private and link-local targets.
func NewExtractor(timeout time.Duration) *Extractor {
	return NewGuardedExtractor(timeout, netguard.Default())
}

// NewGuardedExtractor is NewExtractor with an explicit outbound address policy.
//
// Article URLs come from feeds, which come from users, so the address rule is not optional in
// production. Tests pass netguard.AllowAll() because their fixtures listen on 127.0.0.1.
func NewGuardedExtractor(timeout time.Duration, guard netguard.Policy) *Extractor {
	return &Extractor{
		guard: guard,
		client: &http.Client{
			Timeout:   timeout,
			Transport: guard.Transport(),
			CheckRedirect: func(req *http.Request, via []*http.Request) error {
				if len(via) >= 10 {
					return errors.New("too many redirects")
				}
				return guard.CheckURL(req.URL.String())
			},
		},
	}
}

// Result is the extracted article.
type Result struct {
	// Content is HTML with relative URLs made absolute.
	Content string
	Title   string
	// Byline and Length describe the result for the UI.
	Byline string
	Length int
}

// Extract fetches and parses one article.
//
// The URL is passed through untouched apart from validation; the caller decides whether the page
// needs a Referer (some sites block direct hotlinks) by supplying headers.
func (e *Extractor) Extract(ctx context.Context, rawURL string, headers map[string]string) (*Result, error) {
	parsed, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return nil, fmt.Errorf("that article URL is not valid: %w", err)
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return nil, fmt.Errorf("only http and https article URLs can be extracted")
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, parsed.String(), nil)
	if err != nil {
		return nil, fmt.Errorf("build request: %w", err)
	}
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
	req.Header.Set("Accept-Language", "en-US,en;q=0.9,zh-CN;q=0.8")
	for k, v := range headers {
		req.Header.Set(k, v)
	}

	res, err := e.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("could not reach the article: %w", err)
	}
	defer res.Body.Close()

	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return nil, fmt.Errorf("the article answered HTTP %d", res.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(res.Body, maxHTML))
	if err != nil {
		return nil, fmt.Errorf("could not read the article: %w", err)
	}

	// Pass the final URL: a redirect can move the article to a different path, and relative links
	// resolve against the page it actually came from.
	finalURL := res.Request.URL
	if finalURL == nil {
		finalURL = parsed
	}

	article, err := readability.FromReader(strings.NewReader(string(body)), finalURL)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrNoContent, err)
	}
	if strings.TrimSpace(article.Content) == "" {
		return nil, ErrNoContent
	}

	// Readability's own length is a character count of the text, which is what the UI shows.
	return &Result{
		Content: article.Content,
		Title:   article.Title,
		Byline:  article.Byline,
		Length:  article.Length,
	}, nil
}
