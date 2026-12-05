package icon

import (
	"net/url"
	"strings"
)

// SourceHost returns the host an article actually comes from.
//
// Aggregators publish their own redirect address rather than the article's: boyouquan and
// blogtalk put the real address in a `link` query parameter. Reading it is what makes a per-site
// icon possible at all — without it every row of such a feed is "from" the aggregator.
//
// A wrapper whose target cannot be decoded (blogsclub's bare `/jump?id=123`) falls back to its own
// host. That host then equals the feed's site host, the row keeps the subscription's icon, and no
// per-site probe is made for it.
func SourceHost(rawURL string) string {
	parsed, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || parsed.Host == "" {
		return ""
	}
	for _, key := range []string{"link", "url", "u", "target"} {
		target := parsed.Query().Get(key)
		if target == "" {
			continue
		}
		inner, err := url.Parse(target)
		if err != nil || inner.Host == "" {
			continue
		}
		return normalizeHost(inner.Host)
	}
	return normalizeHost(parsed.Host)
}

// normalizeHost lowercases a host and drops a leading www, so the same site does not produce two
// rows in the icon cache.
func normalizeHost(host string) string {
	host = strings.ToLower(strings.TrimSpace(host))
	return strings.TrimPrefix(host, "www.")
}
