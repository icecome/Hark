// Package netguard decides which outbound addresses this server may dial.
//
// Every fetch this process makes starts from a URL a user typed: a subscription address, an
// article address derived from a feed, or a site address used to find an icon. Without a check,
// any signed-in account can point the server at its own loopback, its private network or the cloud
// metadata endpoint and read the answer back through the app.
//
// Two layers, because one is not enough: CheckURL rejects a host before a request is built, and
// DialControl re-checks the address the socket actually connects to. A name that resolves to a
// public address during the check and to a private one a moment later — DNS rebinding — is caught
// by the second layer.
package netguard

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"syscall"
	"time"
)

// ErrBlocked means the target address is outside the allowed set.
var ErrBlocked = errors.New("this address is not reachable from the server")

// lookupTimeout bounds the DNS lookup done by CheckURL. It is short on purpose: the check runs
// before the request, and a slow resolver should not become a slow request.
const lookupTimeout = 3 * time.Second

// Policy is the allow-list rule. The zero value blocks loopback, private, link-local and
// unspecified addresses.
type Policy struct {
	// AllowPrivate disables every check. Only tests use it, because their fixtures listen on
	// 127.0.0.1.
	AllowPrivate bool
}

// Default is the policy production uses.
func Default() Policy { return Policy{} }

// AllowAll permits every address. Tests only.
func AllowAll() Policy { return Policy{AllowPrivate: true} }

// CheckURL validates the host of one URL.
//
// A literal IP is checked directly; a name is resolved and every answer must pass, so a record set
// that mixes a public and a private address is rejected rather than raced.
func (p Policy) CheckURL(rawURL string) error {
	if p.AllowPrivate {
		return nil
	}
	parsed, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return fmt.Errorf("that is not a valid URL: %w", err)
	}
	host := parsed.Hostname()
	if host == "" {
		return errors.New("the URL has no host")
	}
	if ip := net.ParseIP(host); ip != nil {
		return p.checkIP(ip)
	}

	ctx, cancel := context.WithTimeout(context.Background(), lookupTimeout)
	defer cancel()
	addrs, err := net.DefaultResolver.LookupIPAddr(ctx, host)
	if err != nil {
		// An unresolvable name is not a security question; the request will fail on its own and
		// the caller reports that failure with more context than this package has.
		return nil
	}
	for _, addr := range addrs {
		if err := p.checkIP(addr.IP); err != nil {
			return err
		}
	}
	return nil
}

// checkIP is the single place the address rule lives.
func (p Policy) checkIP(ip net.IP) error {
	if p.AllowPrivate || ip == nil {
		return nil
	}
	if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() ||
		ip.IsLinkLocalMulticast() || ip.IsUnspecified() || ip.IsMulticast() {
		return fmt.Errorf("%w: %s", ErrBlocked, ip)
	}
	return nil
}

// DialControl is a net.Dialer Control hook. It runs after DNS resolution, on the address the
// socket is about to connect to, which is what makes a rebinding attack fail.
func (p Policy) DialControl(network, address string, _ syscall.RawConn) error {
	if p.AllowPrivate {
		return nil
	}
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return nil
	}
	return p.checkIP(net.ParseIP(host))
}

// Transport builds an HTTP transport whose dialer enforces this policy.
//
// The pool settings match what a long-running poller needs: reuse connections, keep the idle pool
// small, and drop idle connections before a proxy does.
func (p Policy) Transport() *http.Transport {
	dialer := &net.Dialer{
		Timeout:   10 * time.Second,
		KeepAlive: 30 * time.Second,
		Control:   p.DialControl,
	}
	return &http.Transport{
		Proxy:               http.ProxyFromEnvironment,
		DialContext:         dialer.DialContext,
		MaxIdleConns:        64,
		MaxIdleConnsPerHost: 4,
		IdleConnTimeout:     90 * time.Second,
		ForceAttemptHTTP2:   true,
	}
}
