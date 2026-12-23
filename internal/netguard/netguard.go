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
	"strconv"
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

// CheckURL validates one URL before a request is built.
//
// The scheme must be http or https: file, gopher and the rest are not refused by the dialer at all,
// so a rule that only looked at addresses would let `file:///etc/passwd` through to whichever
// client accepted it. Ports outside the public set are refused for the same reason — a signed-in
// account must not be able to reach SSH, Redis or a database on the server's own network even when
// that host sits on a public address.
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
	if scheme := strings.ToLower(parsed.Scheme); scheme != "http" && scheme != "https" {
		return fmt.Errorf("%w: only http and https addresses are reachable", ErrBlocked)
	}
	host := parsed.Hostname()
	if host == "" {
		return errors.New("the URL has no host")
	}
	// A trailing dot is a fully qualified spelling of the same name; it must not become a way to
	// sidestep a suffix rule that the literal form would have tripped.
	host = strings.TrimSuffix(host, ".")
	if host == "" {
		return errors.New("the URL has no host")
	}
	if port := parsed.Port(); port != "" {
		if !publicPort(port) {
			return fmt.Errorf("%w: port %s is not reachable", ErrBlocked, port)
		}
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

// publicPorts are the destination ports an outbound request may use when the URL names one.
var publicPorts = map[string]bool{"80": true, "443": true, "8080": true, "8443": true}

// publicPort reports whether a URL may name this port. An empty port means the scheme default and
// is always allowed, so feeds served from 80 and 443 never see this rule.
func publicPort(port string) bool {
	n, err := strconv.Atoi(port)
	if err != nil || n < 1 || n > 65535 {
		return false
	}
	return publicPorts[strconv.Itoa(n)]
}

// checkIP is the single place the address rule lives.
//
// net.IP's own helpers do not cover everything: IsPrivate is IPv4-only, so 2002::/16 (6to4, which
// embeds an IPv4 address inside an IPv6 one) and every non-canonical IPv4 spelling a resolver can
// hand back pass them. The explicit ranges below are the ones a server must never dial on behalf of
// a user.
func (p Policy) checkIP(ip net.IP) error {
	if p.AllowPrivate {
		return nil
	}
	if ip == nil {
		return fmt.Errorf("%w: the address could not be parsed", ErrBlocked)
	}
	if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() ||
		ip.IsLinkLocalMulticast() || ip.IsUnspecified() || ip.IsMulticast() {
		return fmt.Errorf("%w: %s", ErrBlocked, ip)
	}
	if dangerousNets.Contains(ip) || (ip.To4() == nil && ip.To16() != nil && v6DangerousNet != nil && v6DangerousNet.Contains(ip)) {
		return fmt.Errorf("%w: %s", ErrBlocked, ip)
	}
	return nil
}

// dangerousNets are the IPv4 ranges IsPrivate does not cover.
var dangerousNets = mustCIDRs(
	"0.0.0.0/8",       // "this network"; some stacks route 0.0.0.0 to loopback
	"100.64.0.0/10",   // carrier-grade NAT, also the internal side of many cloud networks
	"192.0.0.0/24",    // IETF protocol assignments
	"192.0.2.0/24",    // documentation
	"198.18.0.0/15",   // benchmarking
	"198.51.100.0/24", // documentation
	"203.0.113.0/24",  // documentation
	"240.0.0.0/4",     // reserved, includes 255.255.255.255
)

// v6DangerousNet holds the IPv6 ranges specific to this server's exposure. fc00::/7 is already
// covered by IsPrivate and fe80::/10 by IsLinkLocalUnicast.
var v6DangerousNet = mustCIDRs("2002::/16")

func mustCIDRs(cidrs ...string) *ipNetSet {
	nets := make([]*net.IPNet, 0, len(cidrs))
	for _, raw := range cidrs {
		_, network, err := net.ParseCIDR(raw)
		if err != nil {
			panic("netguard: bad CIDR " + raw)
		}
		nets = append(nets, network)
	}
	return &ipNetSet{nets: nets}
}

// ipNetSet answers "is any of these inside this address" for a list of ranges.
type ipNetSet struct{ nets []*net.IPNet }

func (s *ipNetSet) Contains(ip net.IP) bool {
	for _, n := range s.nets {
		if n.Contains(ip) {
			return true
		}
	}
	return false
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
