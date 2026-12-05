package handlers

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/hark/hark/internal/config"
	"github.com/hark/hark/internal/fetch"
	"github.com/hark/hark/internal/icon"
	"github.com/hark/hark/internal/middleware"
	"github.com/hark/hark/internal/store"
)

// Request body ceilings. A feed URL, a login form and a settings patch are all small; OPML is
// the only payload that can legitimately be a file, and even then 4 MB is far past any real export.
const (
	maxRequestBody = 256 << 10
	maxImportBody  = 4 << 20
)

// Router assembles every route.
//
// The layout is: API routes under the paths the client expects, the onboarding and admin pages in plain HTML,
// and everything else falling through to the React shell.
//
// icons may be nil, which turns icon probing and the icon proxy off — the same state
// HARK_ICON_FETCH_ENABLED=false produces.
func Router(cfg *config.Config, st *store.Store, auther *Auth, setup *Setup, admin *Admin, data *Data, status *Status, sub *Subscription, org *Organise, article *Article, scheduler *fetch.Scheduler, icons *icon.Resolver) *gin.Engine {
	if !cfg.Debug {
		gin.SetMode(gin.ReleaseMode)
	}

	r := gin.New()
	r.Use(gin.Logger(), gin.Recovery())
	if len(cfg.TrustedProxies) > 0 {
		_ = r.SetTrustedProxies(cfg.TrustedProxies)
	} else {
		// Behind Caddy or nginx the proxy address arrives as the client; without this every
		// request logs 127.0.0.1.
		_ = r.SetTrustedProxies(nil)
	}

	// Security headers.
	//
	// The policy is deliberately narrow in scope: it forbids framing and plugin content, and it
	// says nothing about where scripts and styles may come from. A full resource policy would have
	// to allow the inline `<script>` blocks in the admin pages and the inline style attributes the
	// interface writes at runtime, and a policy that is 90% 'unsafe-inline' buys little beyond the
	// two directives below — while a mistake in it white-screens the app, which is the failure mode
	// this project has already paid for once.
	r.Use(func(c *gin.Context) {
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("X-Frame-Options", "DENY")
		c.Header("Referrer-Policy", "strict-origin-when-cross-origin")
		c.Header("Content-Security-Policy", "frame-ancestors 'none'; object-src 'none'; base-uri 'self'")
		c.Next()
	})

	// API answers are never cacheable.
	//
	// The renderer registers a service worker that precaches the app shell, and its route matcher
	// does not exclude the API. A cached `get-session` survives sign-out: the cookie is gone, the
	// next boot still reads a signed-in answer from the cache, and the user appears to be logged in
	// permanently. `no-store` on every data response is what breaks that loop, and it also keeps a
	// proxy from serving a stale timeline.
	r.Use(func(c *gin.Context) {
		c.Header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
		c.Header("Pragma", "no-cache")
		c.Header("Expires", "0")
		c.Next()
	})

	// Cap every request body. The outbound side already limits what it reads; without this the
	// inbound side is open, and a signed-out POST to /api/login can allocate as much memory as the
	// client cares to send. OPML import is the one endpoint that legitimately carries a file.
	r.Use(func(c *gin.Context) {
		limit := int64(maxRequestBody)
		if c.Request.URL.Path == "/subscriptions/import" {
			limit = maxImportBody
		}
		if c.Request.Body != nil {
			c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, limit)
		}
		c.Next()
	})

	r.Use(middleware.Session(st))

	// ---------------------------------------------------------------- public
	r.GET("/health", status.Health)
	r.GET("/api/setup/status", setup.Status)
	r.POST("/api/setup/enrol", setup.Enrol)
	r.POST("/api/login", auther.Login)

	// Public on purpose: the client calls this before anyone is signed in, both to read the feature
	// flags and as its reachability probe. Requiring a session here made every request answer 401,
	// the probe reported the API as unreachable, and the reader never reached the sign-in screen.
	r.GET("/status/configs", status.Configs)
	r.GET("/better-auth/get-providers", auther.GetProviders)

	// ---------------------------------------------------------------- onboarding pages
	// Deliberately outside the setup gate, or the gate would redirect to itself.
	r.GET("/setup", setup.Page)
	r.GET("/setup/profile", setup.Page)

	// ---------------------------------------------------------------- client auth surface
	authGroup := r.Group("/better-auth")
	{
		authGroup.GET("/get-session", auther.GetSession)
		authGroup.POST("/sign-out", auther.SignOut)
		// The client probes these and tolerates their absence; registration is administrator-only
		// and there is no mail server yet.
		authGroup.POST("/sign-in/email", auther.SignInWithEmail)
		authGroup.POST("/sign-up/email", auther.SignUpWithEmail)
	}

	// ---------------------------------------------------------------- client data surface
	// Self-service sits behind a login but *outside* the setup gate: changing the password and
	// address is precisely what clears the gate, so gating it would make onboarding unreachable.
	self := r.Group("/")
	self.Use(middleware.RequireUser())
	{
		self.POST("/api/setup/profile", auther.UpdateProfile)
		self.PATCH("/account", auther.UpdateProfile)
	}

	api := r.Group("/")
	api.Use(middleware.RequireUser(), middleware.SetupGate())
	{
		api.GET("/subscriptions", data.Subscriptions)
		api.POST("/subscriptions", sub.Subscribe)
		api.PATCH("/subscriptions", sub.Update)
		api.DELETE("/subscriptions/:feedId", sub.Unsubscribe)
		api.GET("/feeds", sub.Feed)
		api.POST("/feeds/refresh", sub.Refresh)

		api.POST("/entries", data.Entries)
		// GET /entries is the detail view; POST /entries is the list. Same path, different verb.
		api.GET("/entries", article.EntryGet)
		api.POST("/entries/get", article.Entry)
		api.POST("/entries/content", article.Content)
		api.GET("/reads", data.ReadStatus)
		api.GET("/reads/total-count", data.ReadTotal)
		api.POST("/reads", data.MarkRead)
		api.GET("/collections", data.Collections)
		api.POST("/collections", data.ToggleCollection)
		// Both names answer the same handler on purpose: the renderer calls /lists/list, and the
		// bare /lists is the path it used before. The external build is not in this repository, so
		// the old name stays until a release note says it is gone.
		api.GET("/lists", data.Lists)
		api.GET("/lists/list", data.Lists)
		api.POST("/lists", org.CreateList)
		api.PATCH("/lists", org.UpdateList)
		api.DELETE("/lists/:id", org.DeleteList)

		api.GET("/categories", org.Categories)
		api.PATCH("/categories", org.RenameCategory)
		api.DELETE("/categories/:name", org.DeleteCategory)

		api.GET("/subscriptions/export", org.ExportOPML)
		api.POST("/subscriptions/import", org.ImportOPML)
		api.GET("/inboxes", data.Inboxes)
		api.GET("/actions", data.Actions)
		api.GET("/ai/chat/config", data.AIChatConfig)

		// The sync engine probes these first. A 404 is the signal to fall back to full
		// refetches, so they must answer 404 rather than pretend to have data.
		api.GET("/sync/state", syncAbsent)
		api.GET("/sync/delta", syncAbsent)
	}

	// ---------------------------------------------------------------- stable API for the self-built frontend
	//
	// A second surface beside the Folo-shaped one. It returns a small explicit contract instead of
	// the field names an unmodified renderer expects, so the new frontend does not inherit the
	// constraints that force the theme layer to patch the DOM at runtime. Both surfaces read the
	// same tables, so the two frontends can run side by side during the migration.
	v1 := r.Group("/api/v1")
	// The same gate as the Folo surface. An account that has not finished onboarding still carries
	// the placeholder address every scanner tries, so no data path may answer before it is renamed.
	v1.Use(middleware.RequireUser(), middleware.SetupGate())
	{
		// The service is where the per-host icon cache lives; the subscription handler already
		// holds it, so the router does not take another parameter for the same value.
		api := NewAPIServer(st.DB(), scheduler).WithService(sub.fetcher)

		// Hotlink-protected CDNs (Weibo, Douban, Bilibili) answer 403 to the reader's own origin,
		// so those icons are served through this instance instead of from the browser. The route
		// sits behind the same gate as the rest of v1: an <img> on a page of this app is a
		// same-origin request and carries the session cookie, and requiring one keeps the endpoint
		// from becoming an anonymous image proxy.
		v1Icon := NewIconProxy(icons)
		v1.GET("/icon", v1Icon.Serve)

		v1.GET("/feeds", api.Feeds)
		v1.GET("/entries", api.Entries)
		v1.GET("/entries/:id", api.Entry)
		v1.POST("/entries/:id/read", api.MarkRead)
		v1.DELETE("/entries/:id/read", api.MarkRead)
		v1.POST("/entries/:id/star", api.Star)
		v1.DELETE("/entries/:id/star", api.Star)
		v1.GET("/search", api.Search)
		// The three the list header needs to tell the truth about what it is showing: how much is
		// unread in the current scope, one call that marks that scope, and one that polls every
		// feed. Reloading the page alone never fetches anything.
		v1.GET("/unread", api.Unread)
		v1.POST("/read-all", api.MarkScope)
		v1.POST("/refresh", api.RefreshMine)

		// Reader preferences live on the v1 surface because they are settings this instance
		// actually applies. The Folo-shaped /settings returns empty tabs.
		v1.GET("/preferences", api.GetPreferences)
		v1.PATCH("/preferences", api.UpdatePreferences)

		// Reused as-is: their answers are already frontend-neutral.
		//
		// /api/v1/settings is deliberately absent: the Folo-shaped settings payload is all empty
		// tabs, no client calls it, and a route that answers nothing is a route that keeps an
		// interface alive for nobody. The renderer reaches /settings, which the shell route owns.
		v1.GET("/categories", org.Categories)
		v1.GET("/subscriptions/export", org.ExportOPML)

		// Account management. The group sits behind RequireUser like the rest of v1 and every
		// handler repeats the administrator check, because a role lives on the account row while a
		// route table lives in this file: keeping the check next to the query is what stops a later
		// edit from widening access by moving a line.
		members := NewMembers(st)
		v1.GET("/members", members.List)
		v1.POST("/members", members.Create)
		v1.PATCH("/members/:id", members.Update)
		v1.DELETE("/members/:id", members.Delete)

		// Self-service logins. One account only: there is no administrator view of other people's
		// sessions, which is the same boundary that keeps an administrator out of their reading.
		sessions := NewSessions(st)
		v1.GET("/sessions", sessions.List)
		v1.DELETE("/sessions", sessions.RevokeOthers)
		v1.DELETE("/sessions/:id", sessions.Revoke)
	}

	// ---------------------------------------------------------------- admin
	adminGroup := r.Group("/admin")
	adminGroup.Use(middleware.RequireAdmin())
	{
		adminGroup.GET("/users", admin.UsersPage)
		adminGroup.GET("/feeds", org.FeedsPage)
		adminGroup.POST("/feeds/refresh", org.RefreshAll)
		adminGroup.GET("", func(c *gin.Context) { c.Redirect(http.StatusFound, "/admin/users") })
	}

	adminAPI := r.Group("/api/admin")
	adminAPI.Use(middleware.RequireAdmin())
	{
		adminAPI.POST("/users", admin.CreateUser)
		adminAPI.POST("/users/:id/disabled", admin.SetDisabled)
		adminAPI.POST("/users/:id/reset-password", admin.ResetPassword)
	}

	// ---------------------------------------------------------------- theme + shell
	//
	// /settings is two things at once: a page of this frontend and one of the Folo client's data
	// paths. The route is registered here rather than inside the api group so that a browser
	// navigation still reaches the shell — and the sign-in screen — instead of a JSON 401, while a
	// program asking for JSON still gets the settings payload.
	r.GET("/settings", func(c *gin.Context) {
		if !isAPICall(c) {
			serveShell(c, cfg)
			return
		}
		user := middleware.CurrentUser(c)
		if user == nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"code":    1000,
				"message": "Authentication required",
			})
			return
		}
		if middleware.NeedsProfileSetup(user) {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
				"code":    1004,
				"message": "Finish setting up the administrator account first",
				"data":    gin.H{"setupRequired": true},
			})
			return
		}
		data.Settings(c)
	})

	mountTheme(r, cfg)
	mountShell(r, cfg)

	return r
}

// syncAbsent is what makes the client drop incremental sync.
//
// A 404 on /sync/* sets the client's engine to "unavailable" and it keeps its full-refetch
// behaviour. Returning an empty delta instead would be worse: the client would trust the cursor
// and never see new entries.
func syncAbsent(c *gin.Context) {
	c.JSON(http.StatusNotFound, gin.H{"code": 1404, "message": "No sync endpoints on this instance"})
}

// mountTheme serves the standalone theme package.
//
// The theme is a separate directory so it can be replaced wholesale without touching the bundled
// build: tokens.css, overrides.css and the primitives live there, and index.html loads them after
// the app's own stylesheet.
func mountTheme(r *gin.Engine, cfg *config.Config) {
	if cfg.ThemeDir == "" {
		return
	}
	if info, err := os.Stat(cfg.ThemeDir); err != nil || !info.IsDir() {
		return
	}
	r.Static("/theme", cfg.ThemeDir)
}

// mountShell serves the React build with a history fallback.
//
// Two frontends can be present at once:
//
//	web/     the Folo renderer, kept while the new one is verified
//	webapp/  this project's own frontend, served when it exists
//
// The self-built one wins when both are present, so switching is a matter of which directory the
// image contains. Setting HARK_APP_DIR to an empty value keeps the Folo build, which is the
// fallback if the new frontend ever regresses.
func mountShell(r *gin.Engine, cfg *config.Config) {
	// Prefer the self-built frontend when it was built into the image.
	appDir := cfg.AppDir
	if appDir != "" {
		if info, err := os.Stat(filepath.Join(appDir, "index.html")); err == nil && !info.IsDir() {
			mountApp(r, appDir)
			return
		}
	}

	indexPath := filepath.Join(cfg.WebDir, "index.html")
	hasWeb := false
	if info, err := os.Stat(indexPath); err == nil && !info.IsDir() {
		hasWeb = true
	}

	// The build directory is served from NoRoute rather than a wildcard route: gin cannot mount a
	// catch-all alongside the explicit routes above, and a lookup here is both simpler and easier
	// to reason about than a list of subdirectories (the renderer emits /assets, /vendor and
	// /locales today, and hard-coding that list is what produced a blank page once already).

	fileDir := ""
	if hasWeb {
		fileDir = cfg.WebDir
	}
	r.NoRoute(func(c *gin.Context) {
		serveFallback(c, fileDir, func(c *gin.Context) {
			if !hasWeb {
				c.Header("Content-Type", "text/html; charset=utf-8")
				c.String(http.StatusServiceUnavailable, missingWebPage)
				return
			}
			// The theme styles are injected here rather than edited into the build, so upgrading
			// the Folo build never loses the customisation.
			c.Header("Content-Type", "text/html; charset=utf-8")
			c.Status(http.StatusOK)
			_, _ = c.Writer.Write(renderShell(indexPath, cfg.ThemeDir != ""))
		})
	})
}

// serveShell writes the single-page shell, whichever build is present.
//
// A page route is answered with the same document no matter how deep the path goes: the app reads
// the address bar itself. The self-built frontend wins when it exists; otherwise the Folo build is
// served with the theme layer injected.
func serveShell(c *gin.Context, cfg *config.Config) {
	if cfg.AppDir != "" {
		indexPath := filepath.Join(cfg.AppDir, "index.html")
		if raw, err := os.ReadFile(indexPath); err == nil {
			c.Header("Content-Type", "text/html; charset=utf-8")
			c.Status(http.StatusOK)
			_, _ = c.Writer.Write(raw)
			return
		}
	}

	indexPath := filepath.Join(cfg.WebDir, "index.html")
	if _, err := os.Stat(indexPath); err != nil {
		c.Header("Content-Type", "text/html; charset=utf-8")
		c.String(http.StatusServiceUnavailable, missingWebPage)
		return
	}
	c.Header("Content-Type", "text/html; charset=utf-8")
	c.Status(http.StatusOK)
	_, _ = c.Writer.Write(renderShell(indexPath, cfg.ThemeDir != ""))
}

// isAPICall reports whether the request is a program asking for data rather than a page.
//
// Three signals, in order of authority:
//
//	the body is JSON                     a program, always
//	the caller accepts text/html         a browser navigation, never an API call
//	the path has an API prefix           the fallback for fetch() calls, which send */*
//
// The second rule exists because the app has a page at /settings, and /settings is also one of the
// Folo client's data paths. Without it, navigating to the settings page returned a JSON 404 instead
// of the shell.
func isAPICall(c *gin.Context) bool {
	if strings.Contains(c.GetHeader("Content-Type"), "application/json") {
		return true
	}

	accept := c.GetHeader("Accept")
	if strings.Contains(accept, "text/html") {
		return false
	}

	return hasAPIPrefix(c.Request.URL.Path)
}

// apiPrefixes are the root-level paths the client uses for data.
//
// Deliberately not exhaustive: an unknown path that matches none of these falls through to the
// shell, which is the safe direction — a missing page still renders instead of showing JSON.
func hasAPIPrefix(path string) bool {
	var apiPrefixes = []string{
		"/api/", "/better-auth/", "/status/", "/subscriptions", "/entries",
		"/reads", "/collections", "/lists", "/inboxes", "/actions", "/settings",
		"/ai/", "/sync/", "/feeds", "/categories", "/profiles", "/discover",
		"/rsshub", "/trending", "/messaging", "/wallets", "/referrals", "/mcp/",
		"/probes", "/admin/", "/upload", "/update", "/data/", "/auth/",
	}
	for _, prefix := range apiPrefixes {
		if strings.HasPrefix(path, prefix) {
			return true
		}
	}
	return false
}

// serveBuildFile answers a request for a file inside the build directory.
//
// It reports whether it handled the request. Two guards matter for safety: the resolved path must
// stay inside webDir (a request for "/../../etc/passwd" must not escape), and directories are not
// served as files.
func serveBuildFile(c *gin.Context, webDir, urlPath string) bool {
	// Clean and join, then verify containment rather than trusting the cleaned string.
	rel := filepath.Clean("/" + urlPath)
	full := filepath.Join(webDir, rel)

	root, err := filepath.Abs(webDir)
	if err != nil {
		return false
	}
	abs, err := filepath.Abs(full)
	if err != nil {
		return false
	}
	if abs != root && !strings.HasPrefix(abs, root+string(filepath.Separator)) {
		return false
	}

	info, err := os.Stat(abs)
	if err != nil || info.IsDir() {
		return false
	}

	// index.html is handled by the shell path so the theme links are injected.
	if filepath.Base(abs) == "index.html" {
		return false
	}

	c.File(abs)
	return true
}

// serveFallback answers a request no route matched.
//
// Two rules, both learned from real failures:
//
//   - An API call that reaches the fallback is a route this server does not implement. Answering it
//     with the HTML shell and a 200 is worse than useless: the client parses HTML as JSON, gets
//     nothing, and — because the status was 200 — never reports an error. The screen then shows
//     empty data that looks real.
//   - A path with a file extension is a build artifact that is missing, so it is a 404. Only page
//     routes get the shell.
//
// `dir` is the directory the build produced; empty means there is nothing to serve from disk. The
// shell itself is the caller's: the self-built frontend is written as-is, while the Folo build gets
// the theme injected.
func serveFallback(c *gin.Context, dir string, writeShell func(*gin.Context)) {
	path := c.Request.URL.Path

	if isAPICall(c) {
		c.JSON(http.StatusNotFound, gin.H{
			"code":    1404,
			"message": "This instance does not implement that endpoint",
		})
		return
	}

	if dir != "" && serveBuildFile(c, dir, path) {
		return
	}

	if ext := filepath.Ext(path); ext != "" && ext != ".html" {
		c.Status(http.StatusNotFound)
		return
	}

	writeShell(c)
}

// mountApp serves the self-built frontend.
//
// It has no theme layer to inject: the app compiles its own design tokens and styles into the
// bundle, so the shell it ships is served untouched. The Folo theme package under /theme is
// unrelated to it and stays in place only for the fallback renderer.
func mountApp(r *gin.Engine, appDir string) {
	indexPath := filepath.Join(appDir, "index.html")

	r.NoRoute(func(c *gin.Context) {
		serveFallback(c, appDir, func(c *gin.Context) {
			c.Header("Content-Type", "text/html; charset=utf-8")
			c.Status(http.StatusOK)
			if raw, err := os.ReadFile(indexPath); err == nil {
				_, _ = c.Writer.Write(raw)
			}
		})
	})
}

// missingWebPage explains a missing build instead of showing a blank screen.
const missingWebPage = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>踪声 · 缺少前端构建</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f7f7f7;
color:#0a0a0a;font:15px/1.6 -apple-system,"Segoe UI","Microsoft YaHei",system-ui,sans-serif}
.c{max-width:560px;padding:32px;background:#fff;border:1px solid #ebebeb;border-radius:16px}
h1{margin:0 0 10px;font-size:20px}p{margin:0 0 12px;color:#525252}
code{background:#f7f7f7;padding:1px 5px;border-radius:5px;font:12.5px ui-monospace,monospace}</style>
</head><body><div class="c">
<h1>缺少前端构建</h1>
<p>接口在运行，但 web 目录里没有找到 <code>index.html</code>。</p>
<p>构建兼容前端产物并把 <code>HARK_WEB_DIR</code> 指向它，或使用自带构建的镜像。</p>
<p>账号页面仍然可用：<a href="/setup">/setup</a></p>
</div></body></html>`

// renderShell reads the built index.html and appends the theme links.
func renderShell(indexPath string, theme bool) []byte {
	raw, err := os.ReadFile(indexPath)
	if err != nil {
		return []byte(missingWebPage)
	}
	if !theme {
		return raw
	}
	// Appended before </head> so the theme rules load after the app's own stylesheet and win
	// without !important wherever specificity allows.
	// Stylesheets first so the first paint already carries the theme, then the scripts in dependency
	// order: contracts defines the DOM contract, the modules read it, theme.js drives them.
	inject := `<link rel="stylesheet" href="/theme/tokens.css">` +
		`<link rel="stylesheet" href="/theme/layout.css">` +
		`<link rel="stylesheet" href="/theme/components.css">` +
		`<script defer src="/theme/contracts.js"></script>` +
		`<script defer src="/theme/layout.js"></script>` +
		`<script defer src="/theme/nav.js"></script>` +
		`<script defer src="/theme/session.js"></script>` +
		`<script defer src="/theme/content.js"></script>` +
		`<script defer src="/theme/theme.js"></script>`
	html := string(raw)
	if idx := strings.LastIndex(html, "</head>"); idx >= 0 {
		return []byte(html[:idx] + inject + html[idx:])
	}
	return raw
}
