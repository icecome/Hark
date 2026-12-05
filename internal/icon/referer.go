package icon

import (
	"net/url"
	"strings"
)

// refererHosts maps an image CDN to the Referer it requires.
//
// These hosts answer 403 to a request that carries no Referer, or one from a foreign origin, which
// is what a reader's browser and this server both send. The publisher's own origin is the only
// value they accept. Measured on the real hosts:
//
//	sinaimg.cn  no Referer 403, weibo.com 200
//	hdslb.com   reader origin 403, bilibili.com 200
//	doubanio.com no Referer 418, any origin 200
//
// The map is keyed by the registrable part of the host and matched as a suffix, because the CDN
// picks a numbered subdomain per request (tvax3.sinaimg.cn, img3.doubanio.com).
var refererHosts = map[string]string{
	"sinaimg.cn":   "https://weibo.com/",
	"hdslb.com":    "https://www.bilibili.com/",
	"doubanio.com": "https://www.douban.com/",
}

// RefererFor returns the Referer an image URL requires, or "" when it needs none.
func RefererFor(imageURL string) string {
	parsed, err := url.Parse(strings.TrimSpace(imageURL))
	if err != nil || parsed.Hostname() == "" {
		return ""
	}
	host := strings.ToLower(parsed.Hostname())
	for suffix, referer := range refererHosts {
		if host == suffix || strings.HasSuffix(host, "."+suffix) {
			return referer
		}
	}
	return ""
}

// NeedsProxy reports whether an image URL can only be loaded through this server.
//
// The browser cannot fix these: a hotlink-protected CDN compares the Referer against the
// publisher's origin, and the reader's own origin never matches. Routing the request through the
// server is the only way to send the value the CDN wants.
func NeedsProxy(imageURL string) bool {
	return RefererFor(imageURL) != ""
}
