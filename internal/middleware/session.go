// Package middleware resolves the login cookie and gates the two audiences the service has:
// signed-in users and administrators.
package middleware

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/hark/hark/internal/auth"
	"github.com/hark/hark/internal/models"
	"github.com/hark/hark/internal/store"
)

// SessionCookieName is the cookie holding the opaque session token.
const SessionCookieName = "hark_session"

// contextUserKey is where the resolved account is parked for handlers.
const contextUserKey = "hark.user"

// Session reads the cookie on every request and attaches the account when it is valid.
//
// It never rejects: routes decide for themselves whether they need a user. That keeps the public
// set (login, setup, the static shell) simple, because a missing cookie just means no user.
func Session(st *store.Store) gin.HandlerFunc {
	return func(c *gin.Context) {
		cookie, err := c.Cookie(SessionCookieName)
		if err == nil && cookie != "" {
			if user, err := st.SessionUser(auth.HashToken(cookie)); err == nil {
				c.Set(contextUserKey, user)
			}
		}
		c.Next()
	}
}

// CurrentUser returns the signed-in account, or nil.
func CurrentUser(c *gin.Context) *models.User {
	raw, ok := c.Get(contextUserKey)
	if !ok {
		return nil
	}
	user, _ := raw.(*models.User)
	return user
}

// RequireUser answers 401 with Folo's auth error code when nobody is signed in.
//
// 401 plus code 1000 is what the client reads as "the session is gone"; it then drops the local
// user and shows the sign-in dialog.
func RequireUser() gin.HandlerFunc {
	return func(c *gin.Context) {
		if CurrentUser(c) == nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"code":    1000,
				"message": "Authentication required",
			})
			return
		}
		c.Next()
	}
}

// RequireAdmin gates the management pages.
//
// A program gets 401 JSON; a browser navigation is sent to the sign-in screen, which is the app
// shell at "/". The old redirect named "/login", a path this server does not serve.
func RequireAdmin() gin.HandlerFunc {
	return func(c *gin.Context) {
		user := CurrentUser(c)
		if user == nil {
			if wantsJSON(c) {
				c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
					"code":    1000,
					"message": "Authentication required",
				})
				return
			}
			c.Redirect(http.StatusFound, "/")
			c.Abort()
			return
		}
		if user.Role != models.RoleAdmin {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
				"code":    1003,
				"message": "Administrator only",
			})
			return
		}
		c.Next()
	}
}

// SetupGate sends an account that has not finished onboarding back to the profile form.
//
// The account created on first boot carries admin@example.com and no password. Until both are
// replaced every page would be sitting on a guessable address, so the gate is deliberately blunt:
// no bypass flag, no "remind me later".
func SetupGate() gin.HandlerFunc {
	return func(c *gin.Context) {
		user := CurrentUser(c)
		if user == nil {
			c.Next()
			return
		}
		if NeedsProfileSetup(user) && !strings.HasPrefix(c.Request.URL.Path, "/setup/") {
			// Folo's own API lives at the root ("/entries", "/subscriptions"), not under /api,
			// so the check cannot rely on a prefix. Anything that asks for JSON, or sits on a
			// known data path, gets a JSON answer instead of a redirect it cannot follow.
			// A browser navigation wins over the path list: /settings is both a page and a data
			// path, and the page has to reach the shell so the app can route it.
			if wantsJSON(c) || (isDataPath(c.Request.URL.Path) && !acceptsHTML(c)) {
				c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
					"code":    1004,
					"message": "Finish setting up the administrator account first",
					"data":    gin.H{"setupRequired": true},
				})
				return
			}
			c.Redirect(http.StatusFound, "/setup/profile")
			c.Abort()
			return
		}
		c.Next()
	}
}

// acceptsHTML reports whether the caller is a browser asking for a page.
//
// The app has a page at /settings while Folo treats /settings as a data path, so a navigation and a
// fetch share the same URL. The Accept header is what tells them apart.
func acceptsHTML(c *gin.Context) bool {
	return strings.Contains(c.GetHeader("Accept"), "text/html")
}

// wantsJSON reports whether the caller is a program rather than a browser navigation.
func wantsJSON(c *gin.Context) bool {
	if strings.Contains(c.GetHeader("Content-Type"), "application/json") {
		return true
	}
	accept := c.GetHeader("Accept")
	if strings.Contains(accept, "application/json") && !strings.Contains(accept, "text/html") {
		return true
	}
	return c.Request.Method != http.MethodGet
}

// isDataPath lists the prefixes Folo's API occupies at the root.
//
// A browser navigation never hits these, so giving them a JSON 403 is always right.
func isDataPath(path string) bool {
	for _, prefix := range []string{
		"/status/", "/subscriptions", "/entries", "/reads", "/collections",
		"/lists", "/inboxes", "/actions", "/settings", "/ai/", "/sync/",
		"/feeds", "/categories", "/profiles", "/discover", "/rsshub",
	} {
		if strings.HasPrefix(path, prefix) {
			return true
		}
	}
	return false
}

// NeedsProfileSetup reports whether an account still carries the first-boot placeholder.
func NeedsProfileSetup(user *models.User) bool {
	return user != nil && (user.PasswordHash == "" || user.Email == models.DefaultAdminEmail)
}
