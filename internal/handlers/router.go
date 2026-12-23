package handlers

import (
	"compress/gzip"
	"crypto/rand"
	"embed"
	"encoding/base64"
	"io"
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

	// Every answer carries the same five rules, so they are attached before anything else is: gin
	// freezes a route's handler chain at registration, and a route added before a middleware never
	// runs it. The two shells below answer through NoRoute, which is registered on the engine and
	// would otherwise come out with none of these headers — the report that opened this work saw
	// exactly that, a page with a content security policy and a JSON answer without one.
	//
	// Order after this is the order the rules need: the cache rule sets its header before a handler
	// writes, the policy chooses between two strings after the content type is known, and the
	// compression wraps whatever the first four left.
	r.Use(staticChain()...)

	// The shell is mounted next because it is the fallback for everything registered later: the
	// theme route answers a missing file by calling it.
	mountAdminAssets(r)
	mountShell(r, cfg)
	mountTheme(r, cfg)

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

	return r
}

// securityHeaders are the three rules every answer carries, whatever it is.
func securityHeaders() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("X-Frame-Options", "DENY")
		c.Header("Referrer-Policy", "strict-origin-when-cross-origin")
		c.Next()
	}
}

// responsePolicy gives every answer a Content-Security-Policy.
//
// The document policy goes out before the handler runs; nothing decided from the content type can
// be added afterwards. net/http snapshots the header map once the status is logically written,
// so a policy decided after the handler returns would never reach the wire — which is how the
// JSON answers lost their header while the pages kept theirs. The document policy is the stricter
// of the two, so an answer that is not markup keeps a policy that is merely broader than it needs.
func responsePolicy() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("Content-Security-Policy", documentPolicy)
		c.Next()
	}
}

// cspForData sets the policy that means something outside a document.
//
// Callers are the writers that answer with JSON, an image or a file: they know their own content
// type before they hand control back to gin, so the header is in place when the status is written.
func cspForData(c *gin.Context) {
	c.Header("Content-Security-Policy", dataPolicy)
}

// nonceContextKey holds the per-response nonce the administrator pages put on their own script.
const nonceContextKey = "hark.nonce"

// freshNonce mints the value a page's inline script is allowed to carry.
//
// 128 bits from crypto/rand. A nonce is per response and never reused: the point of the value is
// that an injected `<script>` cannot predict it, so a fixed string or a timestamp would defeat it.
//
// A failed read panics rather than returning empty: an empty nonce would ship `script-src
// 'self' 'nonce-'`, and `'nonce-'` is not a valid source expression, so the browser would drop it
// and block the page's own script — a broken page that still looks like it succeeded. Recovery
// middleware turns the panic into a 500, which names the failure for what it is.
func freshNonce() string {
	var raw [16]byte
	if _, err := rand.Read(raw[:]); err != nil {
		panic("crypto/rand failed: " + err.Error())
	}
	return base64.RawURLEncoding.EncodeToString(raw[:])
}

// cspForNonce gives the server-rendered pages a policy whose script-src names exactly one nonce.
//
// Those pages carry one inline script each — they are plain Go templates with no build step, and
// the script is the whole point of the page. `script-src 'self'` would block it, and
// 'unsafe-inline' would reopen the hole this policy exists to close, so the script is allowed by
// nonce instead: nothing else in the page can execute, including anything an administrator's
// browser might have injected through a field.
func cspForNonce(c *gin.Context, nonce string) {
	c.Set(nonceContextKey, nonce)
	c.Header("Content-Security-Policy", documentPolicyWithNonce(nonce))
}

// documentPolicyWithNonce is the document policy with the script directive narrowed to one nonce.
func documentPolicyWithNonce(nonce string) string {
	return strings.Replace(documentPolicy, "script-src 'self';", "script-src 'self' 'nonce-"+nonce+"';", 1)
}

// noStaleTimestamps drops Last-Modified from a non-2xx answer before the header is flushed.
func noStaleTimestamps() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Next()
		if c.Writer.Status() >= http.StatusMultipleChoices {
			c.Writer.Header().Del("Last-Modified")
		}
	}
}

// staticCacheRule sets the cache policy: a year for a hashed build file, nothing for everything
// else. It must run before the handler, because a file answer writes its headers itself.
func staticCacheRule() gin.HandlerFunc {
	return func(c *gin.Context) {
		if strings.HasPrefix(c.Request.URL.Path, "/assets/") {
			c.Header("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			c.Header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
			c.Header("Pragma", "no-cache")
			c.Header("Expires", "0")
		}
		c.Next()
	}
}

// documentPolicy is the policy for answers a browser renders as markup.
//
// `style-src` carries no 'unsafe-inline'. Everything the interface used to write as a `style`
// attribute is declared in the stylesheet now, and the values that really change at runtime — the
// accent palette, the measured position of a floating panel, the scroll thumb's geometry — travel
// as custom properties in a style attribute. React refuses to apply a style attribute a policy
// blocks, and silently: one leftover `style` prop is an element that loses its sizes with no error
// anywhere. Lifting 'unsafe-inline' therefore has one hard prerequisite, and the test in
// headers_test.go pins it: no component may carry a style prop that declares anything but a
// custom property. Inline `<style>` elements in article HTML are refused for the same reason the
// policy exists — a feed's `<style>` would restyle the whole document, not just its own article.
const documentPolicy = "default-src 'self'; " +
	"script-src 'self'; " +
	"style-src 'self'; " +
	"img-src 'self' data: blob: https:; " +
	"media-src 'self' https:; " +
	"font-src 'self' data:; " +
	"connect-src 'self'; " +
	"frame-src 'none'; " +
	"worker-src 'self'; " +
	"manifest-src 'self'; " +
	"form-action 'self'; " +
	"frame-ancestors 'none'; " +
	"object-src 'none'; " +
	"base-uri 'self'"

// dataPolicy is the policy for answers that are data: JSON, images, files.
//
// It names only the directives that still mean something outside a document. default-src and
// script-src here would protect a body that cannot execute anything, and a scanner reading the
// header cannot tell this instance's JSON from a page.
const dataPolicy = "frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"

// contentSecurityPolicy picks the policy a response has earned.
//
// Everything is treated as a document unless it declares a data type. A missing or empty content
// type is an answer that failed to classify itself — a 401 from the auth middleware, an empty
// body — and the document policy is the stricter of the two, so the fallback is safe.
func contentSecurityPolicy(contentType string) string {
	media := strings.ToLower(strings.TrimSpace(contentType))
	if idx := strings.IndexByte(media, ';'); idx >= 0 {
		media = strings.TrimSpace(media[:idx])
	}
	switch {
	case strings.HasPrefix(media, "text/html"),
		strings.HasPrefix(media, "application/xhtml"),
		media == "":
		return documentPolicy
	default:
		return dataPolicy
	}
}

// syncAbsent is what makes the client drop incremental sync.
//
// A 404 on /sync/* sets the client's engine to "unavailable" and it keeps its full-refetch
// behaviour. Returning an empty delta instead would be worse: the client would trust the cursor
// and never see new entries.
func syncAbsent(c *gin.Context) {
	c.JSON(http.StatusNotFound, gin.H{"code": 1404, "message": "No sync endpoints on this instance"})
}

// adminAssets are the stylesheets the server-rendered pages load.
//
// They are compiled in rather than read from disk: these three pages ship inside the binary, and a
// binary whose pages 404 their own stylesheet in the container would be a deployment that looks
// fine until someone opens /setup.
//
//go:embed assets/*.css
var adminAssets embed.FS

// mountAdminAssets serves the stylesheets of the server-rendered pages.
//
// The path is the same /assets/ prefix the app bundle uses, so the cache rule and the compression
// middleware reach them without a second rule; `admin-` in every name is what keeps the two sets
// apart.
func mountAdminAssets(r *gin.Engine) {
	admin := serverStatic(r.Group("/"))
	for _, name := range []string{"admin-setup.css", "admin-users.css", "admin-feeds.css"} {
		body, err := adminAssets.ReadFile("assets/" + name)
		if err != nil {
			// A missing file here is a build problem, not a runtime one: embedding failed to
			// include something the templates reference, and the page would be unstyled.
			continue
		}
		css := body
		admin.GET("/assets/"+name, func(c *gin.Context) {
			c.Header("Content-Type", "text/css; charset=utf-8")
			c.Status(http.StatusOK)
			_, _ = c.Writer.Write(css)
		})
	}
}

// mountTheme serves the standalone theme package.
//
// The theme is a separate directory so it can be replaced wholesale without touching the bundled
// build: tokens.css, overrides.css and the primitives live there, and index.html loads them after
// the app's own stylesheet.
//
// The mount is wrapped in serverStatic because a root-level group takes the application's
// middleware with it: the theme is the fallback renderer's entry point and needs the same headers
// as the app itself.
func mountTheme(r *gin.Engine, cfg *config.Config) {
	if cfg.ThemeDir == "" {
		return
	}
	if info, err := os.Stat(cfg.ThemeDir); err != nil || !info.IsDir() {
		return
	}
	serverStatic(r.Group("/")).
		GET("/theme/*filepath", serveThemedFile(cfg.ThemeDir))
}

// staticChain is the middleware every answer from disk carries, wherever it is registered.
//
// A route keeps the middleware that was registered before it, so these five have to be one value:
// the static mounts are added in several places — the theme route, the shell fallback, the engine's
// NoRoute — and each would otherwise repeat the list and drift from the others.
func staticChain() []gin.HandlerFunc {
	return []gin.HandlerFunc{securityHeaders(), responsePolicy(), noStaleTimestamps(), staticCacheRule(), gzipStatic()}
}

// serverStatic puts that chain on a group that serves files from disk.
func serverStatic(g *gin.RouterGroup) *gin.RouterGroup {
	g.Use(staticChain()...)
	return g
}

// shellHandler answers an unmatched page request, set by mountApp or mountShell.
//
// The theme route is registered before the shell mount and a missing theme file has to end up on the
// shell rather than on an empty 404; gin offers no way to jump to NoRoute from inside a handler, and
// the static mount's own fallback reads engine.noRoute at the moment the mount is registered, which
// is before it exists.
var shellHandler gin.HandlerFunc = notFound

// notFound is the answer before a shell is mounted: nothing matched and there is nothing to serve.
func notFound(c *gin.Context) {
	c.Header("Content-Type", "text/html; charset=utf-8")
	c.String(http.StatusNotFound, "Not found")
}

// serveThemedFile answers one /theme/* request from the directory, or hands the request to the
// shell.
//
// The directory is the one value a route parameter cannot carry, so it is closed over here. The
// `*filepath` value is dropped because FileServer rebuilds the path from the request itself.
func serveThemedFile(root string) gin.HandlerFunc {

	return func(c *gin.Context) {
		path := strings.TrimSuffix(strings.TrimPrefix(c.Param("filepath"), "/"), "/")
		if path == "" {
			// A directory is not a document here: the theme package has no index to list.
			shellHandler(c)
			return
		}

		file, err := os.Open(filepath.Join(root, filepath.FromSlash(path)))
		if err != nil {
			// A missing theme file was a 200 shell before the route existed, and the fallback
			// renderer depends on that: its pages are paths under the theme too.
			shellHandler(c)
			return
		}
		info, statErr := file.Stat()
		_ = file.Close()
		if statErr != nil || info.IsDir() {
			shellHandler(c)
			return
		}

		// Not the FileServer: it copies through the response's ReadFrom, which flushes the headers
		// and switches to sendfile, and the body would then pass the compression middleware
		// unseen. ServeContent keeps the answer in this process, where it can still be encoded.
		serveStaticFile(c, filepath.Join(root, filepath.FromSlash(path)), info)
	}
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

	shell := func(c *gin.Context) {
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
	}
	// Kept where a missing theme file can reach it: gin cannot jump to NoRoute from a handler, and
	// the static mount's own fallback read engine.noRoute before it was set.
	shellHandler = shell
	r.NoRoute(shell)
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

	serveStaticFile(c, abs, info)
	return true
}

// serveStaticFile answers with one file from disk.
//
// It is not `c.File`. http.ServeFile hands the body to the socket through the response's ReadFrom,
// which consumes the first 512 bytes to sniff a content type and then switches to sendfile; the
// gzip middleware would see a body it never buffered and could not compress it. Reading the file
// here keeps the whole answer in the middleware's hands, which is the only way the 478 KB bundle
// leaves compressed on a connection where the proxy in front does not compress.
//
// The range, conditional and content-type behaviour is the standard library's, unchanged: the same
// ServeContent answers 304, 206 and 404 exactly as before. Only the transport changed.
func serveStaticFile(c *gin.Context, abs string, info os.FileInfo) {
	f, err := os.Open(abs)
	if err != nil {
		c.Status(http.StatusNotFound)
		return
	}
	defer f.Close()
	// The body is a file, not a document: the policy names no source it could load.
	cspForData(c)
	http.ServeContent(c.Writer, c.Request, filepath.Base(abs), info.ModTime(), f)
}

// gzipStatic compresses the static build and theme files on the way out.
//
// The reverse proxy in front of a deployment usually compresses already, and this middleware is
// for the case where it does not: the main bundle is 478 KB uncompressed and 140 KB compressed,
// which is most of a first paint on a mobile connection.
//
// It only applies to the two directories this binary serves from disk, and the decision is made
// before the handler writes anything, because a compressed response cannot be assembled after the
// headers are gone. The Content-Length the handler set is dropped for that reason: the compressed
// length is not known until the last byte, and a wrong length truncates the body.
func gzipStatic() gin.HandlerFunc {
	return func(c *gin.Context) {
		path := c.Request.URL.Path
		if !acceptsGzip(c.Request.Header.Get("Accept-Encoding")) || !staticAssetPath(path) {
			c.Next()
			return
		}

		recorder := &statusRecorder{ResponseWriter: c.Writer}
		// Taken before c.Next() for the same reason responsePolicy does: after the chain has run,
		// gin's writer reports the header map it flushed, and a write into that copy is lost.
		header := recorder.Header()
		c.Writer = recorder
		c.Next()

		// From here the answer is this middleware's to write, so nothing below may abort, redirect
		// or touch the recorder again: once any part of the chain has called Written, gin refuses
		// to apply headers, and the answer would go out without the ones set here.
		//
		// A body whose first write blocked on flushing the headers was already sent by the handler
		// and cannot be compressed; that is what `written` without a buffer means.
		streamed := recorder.written && recorder.buffered == 0

		compress := !streamed &&
			recorder.Status() == http.StatusOK &&
			len(recorder.pending) >= minCompressSize &&
			compressible(header.Get("Content-Type"))

		if compress {
			header.Del("Content-Length")
			header.Set("Content-Encoding", "gzip")
			// A proxy that stores one variant has to be told, or it serves gzip to a client that
			// did not ask for it.
			header.Add("Vary", "Accept-Encoding")
		}

		recorder.ResponseWriter.WriteHeader(recorder.Status())

		var w io.Writer = recorder.ResponseWriter
		if compress {
			gz := gzip.NewWriter(recorder.ResponseWriter)
			w = gz
			defer gz.Close()
		}
		if len(recorder.pending) > 0 {
			_, _ = w.Write(recorder.pending)
		}
	}
}

// statusRecorder holds the status until the middleware has decided whether to compress.
//
// gin's writer applies headers on the first write and has no "what would you send" API, so the
// first write is intercepted here. The file handler writes the body in one call, which is why a
// buffer of that body is enough and a streaming compressor is not needed.
type statusRecorder struct {
	gin.ResponseWriter
	Code int
	// pending is the body the handler wrote, held back until the encoding is decided.
	pending []byte
	// buffered is how many of those bytes came through an explicit Write. The other way a body
	// reaches this writer is io.Copy and every sendfile shortcut the standard library offers, which
	// bypass Write and append straight to `pending`; the difference is the part that was only ever
	// in the buffer, and that part can still be compressed.
	buffered int
	written  bool
}

func (r *statusRecorder) WriteHeader(code int) {
	if r.Code == 0 {
		r.Code = code
	}
}

func (r *statusRecorder) Write(b []byte) (int, error) {
	r.written = true
	r.buffered += len(b)
	r.pending = append(r.pending, b...)
	return len(b), nil
}

// ReadFrom lets io.Copy fill the buffer in one call instead of copying through a 32 KB array per
// loop. Counting the bytes it adds is what keeps `buffered` equal to `len(pending)` in that path.
func (r *statusRecorder) ReadFrom(src io.Reader) (int64, error) {
	n, err := io.Copy(&byteBuffer{&r.pending}, src)
	r.buffered += int(n)
	return n, err
}

func (r *statusRecorder) WriteString(s string) (int, error) { return r.Write([]byte(s)) }

func (r *statusRecorder) Status() int {
	if r.Code == 0 {
		return http.StatusOK
	}
	return r.Code
}

// Size reports what will actually be sent; gin uses it only in debug mode.
func (r *statusRecorder) Size() int { return len(r.pending) }

// byteBuffer is an append-only io.Writer over a byte slice, so ReadFrom can hand io.Copy a writer
// without a second copy.
type byteBuffer struct{ dst *[]byte }

func (b *byteBuffer) Write(p []byte) (int, error) {
	*b.dst = append(*b.dst, p...)
	return len(p), nil
}

// acceptsGzip reads the encoding list rather than searching for the substring: "x-gzip" carries
// gzip too, and a client may state how it weighs it.
func acceptsGzip(header string) bool {
	for _, part := range strings.Split(header, ",") {
		name := strings.TrimSpace(part)
		usable := true
		if idx := strings.IndexByte(name, ';'); idx >= 0 {
			// Any parameter of this coding other than its own weight is not one this server can
			// satisfy, so it is skipped rather than sent a body it did not ask for.
			params := strings.ReplaceAll(name[idx+1:], " ", "")
			if q, ok := strings.CutPrefix(params, "q="); ok {
				usable = q != "0" && q != "0.0" && q != "0.00" && q != "0.000"
			} else {
				usable = false
			}
			name = strings.TrimSpace(name[:idx])
		}
		if usable && (name == "gzip" || name == "x-gzip") {
			return true
		}
	}
	return false
}

// staticAssetPath reports whether a path belongs to a directory served from disk.
func staticAssetPath(path string) bool {
	return path == "/theme" || strings.HasPrefix(path, "/theme/") ||
		path == "/assets" || strings.HasPrefix(path, "/assets/")
}

// minCompressSize is where gzip starts to pay. Below it the framing and the gzip dictionary cost
// more than the body they replace, and a theme file is often a few hundred bytes.
const minCompressSize = 1024

// compressibleTypes are the build artifacts worth gzipping. Pictures, fonts and the icon proxy's
// output are already compressed, so re-encoding them would cost CPU for nothing.
var compressibleTypes = []string{
	"application/javascript",
	"text/javascript",
	"text/css",
	"image/svg+xml",
	"application/json",
	"application/manifest+json",
	"text/plain",
}

// compressible reports whether a content type benefits from gzip.
func compressible(contentType string) bool {
	media := strings.ToLower(strings.TrimSpace(contentType))
	if idx := strings.IndexByte(media, ';'); idx >= 0 {
		media = strings.TrimSpace(media[:idx])
	}
	for _, t := range compressibleTypes {
		if media == t {
			return true
		}
	}
	return false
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
		cspForData(c)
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
		// A missing build file: nothing to render, and no Markdown or JSON either.
		cspForData(c)
		c.Writer.Header().Del("Last-Modified")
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

	shell := func(c *gin.Context) {
		serveFallback(c, appDir, func(c *gin.Context) {
			c.Header("Content-Type", "text/html; charset=utf-8")
			c.Status(http.StatusOK)
			if raw, err := os.ReadFile(indexPath); err == nil {
				_, _ = c.Writer.Write(raw)
			}
		})
	}
	// A missing theme file reaches the shell through this value; gin cannot jump to NoRoute from a
	// handler, and reading engine.noRoute at mount time returns nothing, because the field is
	// assigned by the very call below.
	shellHandler = shell
	r.NoRoute(shell)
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
