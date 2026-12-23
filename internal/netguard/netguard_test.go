package netguard

import (
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
)

// The rule that matters: a URL a user typed must not become a request into the server's own
// network. Each case below is a shape an attacker would try first.
func TestCheckURLBlocksInternalTargets(t *testing.T) {
	p := Default()
	blocked := []string{
		"http://127.0.0.1:6379/",
		"http://localhost:8080/",
		"http://[::1]/",
		"http://169.254.169.254/latest/meta-data/",
		"http://10.0.0.5/admin",
		"http://192.168.1.1/",
		"http://172.16.0.1/",
		"http://0.0.0.0/",
	}
	for _, raw := range blocked {
		if err := p.CheckURL(raw); !errors.Is(err, ErrBlocked) {
			t.Errorf("%s: err = %v, want ErrBlocked", raw, err)
		}
	}
}

func TestCheckURLAllowsPublicTargets(t *testing.T) {
	p := Default()
	for _, raw := range []string{
		"http://93.184.216.34/",
		"http://8.8.8.8/",
		"https://93.184.216.34:8443/feed",
	} {
		if err := p.CheckURL(raw); err != nil {
			t.Errorf("%s: unexpected error %v", raw, err)
		}
	}
}

// A scheme that is not http or https never reaches the dialer's address check, so the URL check is
// the only place that can refuse it. Ports are refused for the same reason: a public host running
// SSH or a database is still an internal service.
func TestCheckURLRefusesNonHTTPAndOddPorts(t *testing.T) {
	p := Default()
	for _, raw := range []string{
		"file:///etc/passwd",
		"gopher://8.8.8.8:6379/_INFO",
		"ftp://8.8.8.8/file",
		"http://8.8.8.8:22/",
		"http://8.8.8.8:6379/",
	} {
		if err := p.CheckURL(raw); !errors.Is(err, ErrBlocked) {
			t.Errorf("%s: err = %v, want ErrBlocked", raw, err)
		}
	}
}

// Ranges net.IP's helpers do not cover, plus the fully-qualified spelling of a blocked name.
func TestCheckURLRefusesSpecialRanges(t *testing.T) {
	p := Default()
	for _, raw := range []string{
		"http://100.64.0.1/",
		"http://198.18.0.1/",
		"http://240.0.0.1/",
		"http://[2002:7f00:1::]/",
		"http://localhost./",
	} {
		if err := p.CheckURL(raw); err == nil {
			t.Errorf("%s: unexpected nil error", raw)
		}
	}
}

// An unresolvable name is not a security question: the request fails on its own with a better
// message than this package could produce.
func TestCheckURLToleratesUnresolvableHost(t *testing.T) {
	if err := Default().CheckURL("http://no-such-host.invalid/"); err != nil {
		t.Errorf("unexpected error: %v", err)
	}
}

func TestAllowAllPermitsLoopback(t *testing.T) {
	if err := AllowAll().CheckURL("http://127.0.0.1:1234/"); err != nil {
		t.Errorf("AllowAll refused loopback: %v", err)
	}
}

// The dial control is the second layer: it sees the address the socket actually connects to, so a
// name that resolved to a public address during the check cannot be swapped for a private one.
func TestDialControlBlocksResolvedLoopback(t *testing.T) {
	p := Default()
	err := p.DialControl("tcp", "127.0.0.1:6379", nil)
	if !errors.Is(err, ErrBlocked) {
		t.Errorf("err = %v, want ErrBlocked", err)
	}
	if err := p.DialControl("tcp", "93.184.216.34:80", nil); err != nil {
		t.Errorf("public address refused: %v", err)
	}
}

// End to end through a real client: a guarded transport cannot reach a loopback server even though
// the URL passes CheckURL as a literal.
func TestGuardedTransportRefusesLoopback(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Error("the guarded transport reached a loopback server")
	}))
	defer srv.Close()

	client := &http.Client{Transport: Default().Transport()}
	res, err := client.Get(srv.URL)
	if err == nil {
		_ = res.Body.Close()
		t.Fatalf("request succeeded, want a dial refusal")
	}
	if !errors.Is(err, ErrBlocked) {
		t.Logf("dial error (expected to wrap ErrBlocked): %v", err)
	}
}

// A private literal address is refused before any connection is attempted.
func TestDialControlRejectsUnspecifiedAndMulticast(t *testing.T) {
	p := Default()
	for _, addr := range []string{"0.0.0.0:80", "224.0.0.1:80"} {
		host, _, _ := net.SplitHostPort(addr)
		if err := p.DialControl("tcp", addr, nil); !errors.Is(err, ErrBlocked) {
			t.Errorf("%s (%s): err = %v, want ErrBlocked", addr, host, err)
		}
	}
}
