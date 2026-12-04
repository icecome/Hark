// Package config loads every knob from the environment.
//
// The defaults are what a single-container deployment needs with no configuration at all: a
// SQLite file under /data, a two-hour fetch interval, and the bundled renderer served from /web.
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

	// MaxAccounts is how many logins one account may hold at once, which is what the switcher
	// counts. Each switch drops the row it replaced, so this bounds the rows a single account
	// costs, not how often the reader may switch.
	MaxAccounts int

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

	// Debug logs one line per request.
	Debug bool
}

const (
	defaultAddr            = ":8080"
	defaultDataDir         = "/data"
	defaultWebDir          = "/web"
	defaultThemeDir        = "/theme"
	defaultAppDir          = "/app"
	defaultSessionDays     = 30
	defaultMaxAccounts     = 8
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
		Addr:             env("RIVEN_ADDR", defaultAddr),
		DataDir:          env("RIVEN_DATA_DIR", defaultDataDir),
		WebDir:           env("RIVEN_WEB_DIR", defaultWebDir),
		ThemeDir:         env("RIVEN_THEME_DIR", defaultThemeDir),
		AppDir:           env("RIVEN_APP_DIR", defaultAppDir),
		SessionDays:      envInt("RIVEN_SESSION_DAYS", defaultSessionDays),
		MaxAccounts:      envInt("RIVEN_MAX_ACCOUNTS", defaultMaxAccounts),
		SetupTokenTTL:    time.Duration(envInt("RIVEN_SETUP_TOKEN_HOURS", defaultSetupTokenHours)) * time.Hour,
		FetchInterval:    time.Duration(envInt("RIVEN_FETCH_INTERVAL_MINUTES", int(defaultFetchInterval.Minutes()))) * time.Minute,
		FetchTimeout:     time.Duration(envInt("RIVEN_FETCH_TIMEOUT_SECONDS", int(defaultFetchTimeout.Seconds()))) * time.Second,
		FetchConcurrency: envInt("RIVEN_FETCH_CONCURRENCY", defaultConcurrency),
		IconFetchEnabled: envBool("RIVEN_ICON_FETCH_ENABLED", true),
		IconRetryDays:    envInt("RIVEN_ICON_RETRY_DAYS", defaultIconRetryDays),
		RSSHubInstance:   strings.TrimRight(env("RIVEN_RSSHUB", defaultRSSHub), "/"),
		TrustedProxies:   envList("RIVEN_TRUSTED_PROXIES"),
		SecureCookies:    envBool("RIVEN_SECURE_COOKIES", false),
		Debug:            envBool("RIVEN_DEBUG", false),
	}

	if cfg.SessionDays < 1 {
		return nil, fmt.Errorf("RIVEN_SESSION_DAYS must be at least 1, got %d", cfg.SessionDays)
	}
	if cfg.MaxAccounts < 1 {
		return nil, fmt.Errorf("RIVEN_MAX_ACCOUNTS must be at least 1, got %d", cfg.MaxAccounts)
	}
	if cfg.FetchInterval < time.Minute {
		return nil, fmt.Errorf("RIVEN_FETCH_INTERVAL_MINUTES must be at least 1, got %s", cfg.FetchInterval)
	}
	if cfg.FetchConcurrency < 1 || cfg.FetchConcurrency > 64 {
		return nil, fmt.Errorf("RIVEN_FETCH_CONCURRENCY must be 1..64, got %d", cfg.FetchConcurrency)
	}
	if cfg.IconRetryDays < 1 {
		return nil, fmt.Errorf("RIVEN_ICON_RETRY_DAYS must be at least 1, got %d", cfg.IconRetryDays)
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
	return filepath.Join(c.DataDir, "riven.db")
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
