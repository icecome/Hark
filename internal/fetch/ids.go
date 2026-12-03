package fetch

import (
	"net/url"

	"github.com/riven/riven/internal/snowflake"
)

// newID returns an id for a new feed row.
//
// Snowflake-shaped, because the client validates every id it receives: `isBizId` accepts a 13 to
// 19 digit decimal string and unpacks a timestamp from it. A hex id fails that check and the entry
// it belongs to is reported as missing.
func newID() string {
	return snowflake.NextID()
}

// urlHost extracts the host for use as a fallback feed title.
func urlHost(raw string) (string, error) {
	parsed, err := url.Parse(raw)
	if err != nil {
		return "", err
	}
	return parsed.Host, nil
}

// siteURLOrHost returns the feed's declared site URL, or its host when the feed declares none.
//
// The client groups subscriptions by a label derived from the site URL's host; an empty string
// yields no label, and a subscription with no label is not rendered in the sidebar at all. Feeds
// that omit <link> are common enough that this has to be handled at ingest.
func siteURLOrHost(declared, feedURL string) string {
	if declared != "" {
		return declared
	}
	parsed, err := url.Parse(feedURL)
	if err != nil || parsed.Host == "" {
		return ""
	}
	return parsed.Scheme + "://" + parsed.Host
}
