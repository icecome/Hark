// Package fetch retrieves feeds and keeps them in the database.
//
// The design follows what a long-running reader needs and nothing else: conditional requests so an
// unchanged feed costs one round trip, dedup on the feed's own GUID, and backoff that grows with
// consecutive failures so a dead site is not hammered every cycle.
package fetch

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/hark/hark/internal/feed"
	"github.com/hark/hark/internal/models"
	"github.com/hark/hark/internal/netguard"
	"github.com/hark/hark/internal/snowflake"
)

// maxBody caps a feed download. Some podcast feeds ship megabytes of show notes; 32 MB is far more
// than any legitimate feed and small enough that a misbehaving server cannot exhaust memory.
const maxBody = 32 << 20

// userAgent identifies this service. Some hosts serve different content to unknown agents or
// reject requests without one outright.
const userAgent = "Hark/1.0 (+https://github.com/hark/hark)"

// Fetcher performs HTTP requests.
type Fetcher struct {
	client *http.Client
	guard  netguard.Policy
	// rsshub expands rsshub:// subscriptions. Empty means no expansion.
	rsshub string
}

// NewFetcher builds a fetcher that refuses loopback, private and link-local targets.
func NewFetcher(timeout time.Duration, rsshubInstance string) *Fetcher {
	return NewGuardedFetcher(timeout, rsshubInstance, netguard.Default())
}

// NewGuardedFetcher is NewFetcher with an explicit outbound address policy.
//
// Every URL this fetcher dials starts from something a user typed, so the address rule is not
// optional in production. Tests pass netguard.AllowAll() because their fixtures listen on
// 127.0.0.1.
func NewGuardedFetcher(timeout time.Duration, rsshubInstance string, guard netguard.Policy) *Fetcher {
	transport := guard.Transport()
	return &Fetcher{
		guard: guard,
		client: &http.Client{
			Timeout:   timeout,
			Transport: transport,
			CheckRedirect: func(req *http.Request, via []*http.Request) error {
				// Ten hops is ample for a redirect chain; beyond that it is a loop.
				if len(via) >= 10 {
					return errors.New("too many redirects")
				}
				// A public host may redirect to 169.254.169.254. The dial control catches that as
				// well, but failing here gives the reader a sentence instead of a dial error.
				if err := guard.CheckURL(req.URL.String()); err != nil {
					return err
				}
				return nil
			},
		},
		rsshub: strings.TrimRight(rsshubInstance, "/"),
	}
}

// ResolveURL turns a subscription URL into something fetchable.
//
// The client stores RSSHub subscriptions as `rsshub://twitter/user/foo`; the scheme is a marker,
// not a real one, so it is rewritten against the configured instance before any request is made.
func (f *Fetcher) ResolveURL(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", errors.New("the feed URL is empty")
	}

	if strings.HasPrefix(raw, "rsshub://") {
		if f.rsshub == "" {
			return "", errors.New("this subscription needs an RSSHub instance, but none is configured")
		}
		trimmed := strings.TrimPrefix(raw, "rsshub://")
		// An instance can degrade into an empty string; treat that as unconfigured.
		if trimmed == "" {
			return "", errors.New("the RSSHub route is empty")
		}
		return f.rsshub + "/" + strings.TrimLeft(trimmed, "/"), nil
	}

	parsed, err := url.Parse(raw)
	if err != nil {
		return "", fmt.Errorf("that is not a valid URL: %w", err)
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return "", fmt.Errorf("only http and https URLs can be subscribed to, got %q", parsed.Scheme)
	}
	if parsed.Host == "" {
		return "", errors.New("the URL has no host")
	}
	return parsed.String(), nil
}

// StoreURL is the form a subscription should be saved under.
//
// A URL that points at the configured RSSHub instance is stored as `rsshub://<route>` so the
// instance can be moved later without editing every row. Imported OPML is where this matters: a
// file exported from a client that hardcodes one instance would otherwise pin this account to
// that host forever, and changing HARK_RSSHUB would silently do nothing.
//
// Only the configured host is rewritten. A URL pointing at some other RSSHub deployment is a
// different service and is kept as written.
func (f *Fetcher) StoreURL(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return raw
	}
	if strings.HasPrefix(raw, "rsshub://") {
		return "rsshub://" + strings.TrimLeft(strings.TrimPrefix(raw, "rsshub://"), "/")
	}
	if f.rsshub == "" {
		return raw
	}

	instance, err := url.Parse(f.rsshub)
	if err != nil || instance.Host == "" {
		return raw
	}
	parsed, err := url.Parse(raw)
	if err != nil || !strings.EqualFold(parsed.Host, instance.Host) {
		return raw
	}

	route := strings.TrimPrefix(parsed.Path, "/")
	if route == "" {
		return raw
	}
	// The query is kept: RSSHub instances issue per-route access keys, and dropping it would turn
	// a working subscription into a 403 on the next poll.
	stored := "rsshub://" + route
	if parsed.RawQuery != "" {
		stored += "?" + parsed.RawQuery
	}
	return stored
}

// Result is what one poll produced.
type Result struct {
	// NotModified is true when the feed answered 304; nothing else is set.
	NotModified  bool
	Feed         *feed.Feed
	ETag         string
	LastModified string
	// FetchedURL is the concrete address used, which differs from the subscription URL for RSSHub.
	FetchedURL string
}

// Fetch performs one poll.
//
// Conditional headers come from the stored feed row, so an unchanged feed costs a 304 and no
// parsing. A response that is not a feed is reported as an error with the reason, because "this
// URL is a web page" is the single most common mistake when subscribing.
func (f *Fetcher) Fetch(ctx context.Context, feedRow *models.Feed) (*Result, error) {
	target, err := f.ResolveURL(feedRow.URL)
	if err != nil {
		return nil, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return nil, fmt.Errorf("build request: %w", err)
	}
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Accept", "application/rss+xml, application/atom+xml, application/feed+json, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.8")
	if feedRow.ETag != "" {
		req.Header.Set("If-None-Match", feedRow.ETag)
	}
	if feedRow.LastModified != "" {
		req.Header.Set("If-Modified-Since", feedRow.LastModified)
	}

	res, err := f.client.Do(req)
	if err != nil {
		// The transport error includes the URL, which is what the operator needs; wrap without
		// repeating credentials that may be in it.
		return nil, fmt.Errorf("could not reach the feed: %w", err)
	}
	defer res.Body.Close()

	if res.StatusCode == http.StatusNotModified {
		return &Result{NotModified: true, FetchedURL: target}, nil
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return nil, fmt.Errorf("the feed answered HTTP %d", res.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(res.Body, maxBody))
	if err != nil {
		return nil, fmt.Errorf("could not read the feed: %w", err)
	}
	if len(body) >= maxBody {
		return nil, fmt.Errorf("the feed is larger than %d MB", maxBody>>20)
	}

	parsed, err := feed.Parse(body)
	if err != nil {
		return nil, err
	}
	if len(parsed.Items) == 0 {
		// An empty feed is legal but usually means the route is wrong, so it is worth saying.
		return nil, errors.New("the feed parsed but has no entries")
	}

	parsed.FeedURL = target
	return &Result{
		Feed:         parsed,
		ETag:         res.Header.Get("ETag"),
		LastModified: res.Header.Get("Last-Modified"),
		FetchedURL:   target,
	}, nil
}

// nextEntryID returns a new entry id.
//
// Not derived from the feed and GUID: the client validates every id it receives, accepting only a
// 13-to-19 digit decimal string with a plausible timestamp in its high bits (`isBizId`). A hash
// fails that check, and the entry is then reported as missing even though the row exists.
//
// Dedup no longer depends on the id being reproducible. The unique index on (feed_id, guid) does
// that job, and the insert uses ON CONFLICT DO NOTHING — see storeEntriesTx.
func nextEntryID() string {
	return snowflake.NextID()
}

// dedupKey picks the identifier to dedup on.
//
// The feed's GUID is authoritative. When it is missing, the URL is the next best thing. Only when
// both are absent does the title plus timestamp stand in — and that is the one case where editing
// a post's title makes it look new, which is an acceptable trade for feeds that ship neither.
func dedupKey(item feed.Item, fallbackTime time.Time) string {
	if guid := strings.TrimSpace(item.GUID); guid != "" {
		return guid
	}
	if link := strings.TrimSpace(item.URL); link != "" {
		return link
	}
	sum := sha256.Sum256([]byte(item.Title + "\x00" + fallbackTime.UTC().Format(time.RFC3339)))
	return "hash:" + hex.EncodeToString(sum[:12])
}
