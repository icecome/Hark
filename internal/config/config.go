// Package config loads every knob from the environment.
//
// The defaults are what a single-container deployment needs with no configuration at all: a
// SQLite file under ./data, a two-hour fetch interval, and the bundled renderer served from
// ./web. Paths are relative to the working directory, so running the binary from the repository
// root uses the repository's own data/ directory — the same directory a maintenance command
// finds when it is run there. The container image overrides all four with absolute paths.
package config

import (
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// Config is the whole runtime configuration. Nothing here is read after start-up.
type Config struct {
	// Listen address, e.g. ":8080".
	Addr string

	// DataDir holds the SQLite file. One file, so backups are a single copy.
	DataDir string

	// WebDir is the bundled renderer (index.html + assets).
	WebDir string

	// ThemeDir is the standalone theme package; may be empty, in which case the stock build
	// is served untouched.
	ThemeDir string

	// AppDir is this project's own frontend build. When it holds an index.html it is served instead
	// of WebDir, which lets the two frontends ship in the same image while the new one is verified.
	// An empty value keeps the Folo renderer.
	AppDir string

	// SessionDays is how long a login cookie stays valid.
	SessionDays int

	// SetupTokenTTL is how long the first-run token stays usable.
	SetupTokenTTL time.Duration

	// FetchInterval is the default per-feed schedule.
	FetchInterval time.Duration

	// FetchTimeout bounds one HTTP request for a feed.
	FetchTimeout time.Duration

	// FetchConcurrency is the worker pool size.
	FetchConcurrency int

	// IconFetchEnabled turns icon probing off entirely. Useful where outbound requests are
	// restricted: the reader keeps the first-letter fallback and nothing is fetched.
	IconFetchEnabled bool

	// IconRetryDays is how long a site that answered "no icon" is left alone before being asked
	// again. Zero is treated as the default.
	IconRetryDays int

	// RSSHubInstance expands rsshub:// prefixed subscriptions.
	RSSHubInstance string

	// TrustedProxies is passed to gin so client IPs survive a reverse proxy.
	TrustedProxies []string

	// SecureCookies sets the Secure flag. Turn it on when served over HTTPS.
	SecureCookies bool

	// AllowPrivateFetch lets outbound fetches reach loopback, private and link-local addresses.
	// Off by default: a subscription URL is user input, and without this rule any signed-in account
	// can use the server to probe its own network. Turn it on when the feeds this instance follows
	// live on the same host or LAN (a self-hosted RSSHub, an intranet wiki).
	AllowPrivateFetch bool

	// Debug logs one line per request.
	Debug bool
}

const (
	defaultAddr = ":8080"
	// Paths are relative to the working directory, not to the filesystem root. A binary run from
	// the repository root then uses the repository's own data/, theme/ and webapp/dist — the same
	// places a maintenance command run from that directory finds. An absolute default of "/data"
	// resolved to D:\data on Windows and to /data on Linux, so a command run inside the repository
	// silently operated on an empty database elsewhere. The container image sets all four to
	// absolute paths, which is where the old values came from.
	defaultDataDir         = "data"
	defaultWebDir          = "web"
	defaultThemeDir        = "theme"
	defaultAppDir          = "webapp/dist"
	defaultSessionDays     = 30
	defaultSetupTokenHours = 24
	defaultFetchInterval   = 2 * time.Hour
	defaultFetchTimeout    = 15 * time.Second
	defaultConcurrency     = 8
	defaultIconRetryDays   = 30
	defaultRSSHub          = "https://rsshub.app"
)

// Load reads the environment and validates it.
func Load() (*Config, error) {
	cfg := &Config{
		Addr:              env("HARK_ADDR", defaultAddr),
		DataDir:           env("HARK_DATA_DIR", defaultDataDir),
		WebDir:            env("HARK_WEB_DIR", defaultWebDir),
		ThemeDir:          env("HARK_THEME_DIR", defaultThemeDir),
		AppDir:            env("HARK_APP_DIR", defaultAppDir),
		SessionDays:       envInt("HARK_SESSION_DAYS", defaultSessionDays),
		SetupTokenTTL:     time.Duration(envInt("HARK_SETUP_TOKEN_HOURS", defaultSetupTokenHours)) * time.Hour,
		FetchInterval:     time.Duration(envInt("HARK_FETCH_INTERVAL_MINUTES", int(defaultFetchInterval.Minutes()))) * time.Minute,
		FetchTimeout:      time.Duration(envInt("HARK_FETCH_TIMEOUT_SECONDS", int(defaultFetchTimeout.Seconds()))) * time.Second,
		FetchConcurrency:  envInt("HARK_FETCH_CONCURRENCY", defaultConcurrency),
		IconFetchEnabled:  envBool("HARK_ICON_FETCH_ENABLED", true),
		IconRetryDays:     envInt("HARK_ICON_RETRY_DAYS", defaultIconRetryDays),
		RSSHubInstance:    strings.TrimRight(env("HARK_RSSHUB", defaultRSSHub), "/"),
		TrustedProxies:    envList("HARK_TRUSTED_PROXIES"),
		SecureCookies:     envBool("HARK_SECURE_COOKIES", false),
		AllowPrivateFetch: envBool("HARK_ALLOW_PRIVATE_FETCH", false),
		Debug:             envBool("HARK_DEBUG", false),
	}

	if cfg.SessionDays < 1 {
		return nil, fmt.Errorf("HARK_SESSION_DAYS must be at least 1, got %d", cfg.SessionDays)
	}
	if cfg.FetchInterval < time.Minute {
		return nil, fmt.Errorf("HARK_FETCH_INTERVAL_MINUTES must be at least 1, got %s", cfg.FetchInterval)
	}
	if cfg.FetchConcurrency < 1 || cfg.FetchConcurrency > 64 {
		return nil, fmt.Errorf("HARK_FETCH_CONCURRENCY must be 1..64, got %d", cfg.FetchConcurrency)
	}
	if cfg.IconRetryDays < 1 {
		return nil, fmt.Errorf("HARK_ICON_RETRY_DAYS must be at least 1, got %d", cfg.IconRetryDays)
	}

	// Resolve to absolute paths once so every log line and error names the same file.
	for _, p := range []*string{&cfg.DataDir, &cfg.WebDir, &cfg.ThemeDir, &cfg.AppDir} {
		if *p == "" {
			continue
		}
		abs, err := filepath.Abs(*p)
		if err != nil {
			return nil, fmt.Errorf("resolve %q: %w", *p, err)
		}
		*p = abs
	}

	return cfg, nil
}

// AddrPort is the listen address with a leading colon, for printing a URL.
func (c *Config) AddrPort() string {
	if strings.HasPrefix(c.Addr, ":") {
		return c.Addr
	}
	if i := strings.LastIndex(c.Addr, ":"); i >= 0 {
		return c.Addr[i:]
	}
	return ":8080"
}

// DBPath is the SQLite file inside DataDir.
func (c *Config) DBPath() string {
	return filepath.Join(c.DataDir, "hark.db")
}

func env(key, fallback string) string {
	if v, ok := os.LookupEnv(key); ok && v != "" {
		return v
	}
	return fallback
}

func envInt(key string, fallback int) int {
	raw, ok := os.LookupEnv(key)
	if !ok || raw == "" {
		return fallback
	}
	n, err := strconv.Atoi(strings.TrimSpace(raw))
	if err != nil {
		return fallback
	}
	return n
}

func envBool(key string, fallback bool) bool {
	raw, ok := os.LookupEnv(key)
	if !ok || raw == "" {
		return fallback
	}
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "1", "true", "yes", "on":
		return true
	case "0", "false", "no", "off":
		return false
	default:
		return fallback
	}
}

func envList(key string) []string {
	raw := os.Getenv(key)
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}
