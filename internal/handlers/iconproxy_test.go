package handlers

import (
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/hark/hark/internal/icon"
	"github.com/hark/hark/internal/netguard"
)

// The proxy exists for the hosts a browser cannot load: they compare the Referer against their own
// origin. These tests pin the refusal side here — an address outside the table is answered with a
// 400 rather than fetched — because that is what keeps the endpoint from becoming a general image
// proxy for any signed-in account. The streaming side is tested in internal/icon, where the table
// can be driven against a local fixture.

func TestIconProxyRefusesUnlistedHosts(t *testing.T) {
	h := NewIconProxy(icon.NewGuardedResolver(time.Second, netguard.AllowAll()))

	cases := []string{
		"/api/v1/icon",
		"/api/v1/icon?u=",
		"/api/v1/icon?u=" + url.QueryEscape("http://127.0.0.1:1/secret"),
		"/api/v1/icon?u=" + url.QueryEscape("http://169.254.169.254/latest/meta-data/"),
		"/api/v1/icon?u=" + url.QueryEscape("https://blog.example.com/favicon.png"),
		"/api/v1/icon?u=" + url.QueryEscape("file:///etc/passwd"),
	}
	for _, target := range cases {
		rec := call(t, nil, http.MethodGet, target, h.Serve)
		if rec.Code != http.StatusBadRequest {
			t.Errorf("%s: status %d, want 400", target, rec.Code)
		}
		if strings.Contains(rec.Body.String(), "root:") {
			t.Errorf("%s: the response leaked a local file", target)
		}
	}
}

// An instance with icon fetching turned off answers 503 rather than fetching anyway.
func TestIconProxyDisabledWithoutResolver(t *testing.T) {
	h := NewIconProxy(nil)
	target := "/api/v1/icon?u=" + url.QueryEscape("https://tvax3.sinaimg.cn/x.jpg")
	rec := call(t, nil, http.MethodGet, target, h.Serve)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("status %d, want 503", rec.Code)
	}
}

// The rewrite is what puts the proxy in front of exactly the icons that need it, and leaves every
// other address alone so the server stays out of the path of ordinary images.
func TestProxyImageURL(t *testing.T) {
	cases := map[string]string{
		"https://tvax3.sinaimg.cn/x.jpg": "/api/v1/icon?u=" + url.QueryEscape("https://tvax3.sinaimg.cn/x.jpg"),
		"https://i2.hdslb.com/x.jpg":     "/api/v1/icon?u=" + url.QueryEscape("https://i2.hdslb.com/x.jpg"),
		"https://blog.example.com/a.png": "https://blog.example.com/a.png",
		"":                               "",
	}
	for in, want := range cases {
		if got := proxyImageURL(in); got != want {
			t.Errorf("proxyImageURL(%q) = %q, want %q", in, got, want)
		}
	}
}
