package handlers

// The account switcher.
//
// A browser holds one login cookie, so "many accounts" cannot mean many cookies: it means one
// live cookie plus a named list of sessions that the server can hand the cookie back to. This file
// is the server half of that list.
//
// Two rules shape every answer here:
//
//  1. A token never leaves the process. Switching therefore cannot reuse the old row — its token
//     hash is one-way — so a switch mints a new session and drops the one it replaced.
//  2. A switcher entry is not a credential. PublicID only names a session; it cannot authenticate
//     anything. That is why the list route lives outside RequireUser: when the active login has
//     lapsed, the reader must still see the other accounts and be able to switch to one.

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/riven/riven/internal/auth"
	"github.com/riven/riven/internal/config"
	"github.com/riven/riven/internal/middleware"
	"github.com/riven/riven/internal/models"
	"github.com/riven/riven/internal/snowflake"
)

// Accounts serves /api/v1/accounts.
type Accounts struct {
	auther *Auth
	cfg    *config.Config
}

// NewAccounts wires the switcher onto the sign-in machinery, which owns the cookie.
func NewAccounts(auther *Auth, cfg *config.Config) *Accounts {
	return &Accounts{auther: auther, cfg: cfg}
}

// AccountSummary is one row of the switcher.
//
// Deliberately narrow: a name, an address and three flags. Nothing here can be turned into a
// credential, which is what lets the list be readable without a valid session.
type AccountSummary struct {
	PublicID string `json:"publicId"`
	UserID   string `json:"userId"`
	Name     string `json:"name"`
	Current  bool   `json:"current"`
	Expired  bool   `json:"expired"`
	// LastUsedAt is empty for an expired row, which the server cannot date.
	LastUsedAt string `json:"lastUsedAt"`
}

// listRequest carries the ids the browser remembers, plus the one it believes is current.
//
// RequesterPublicID is not a credential and is not trusted as one. It only narrows who may read the
// rows: without it, anyone holding a public id could read the name behind it. With it, the caller
// must also demonstrate it holds one of the sessions it is asking about.
type listRequest struct {
	PublicIDs         []string `json:"publicIds"`
	RequesterPublicID string   `json:"requesterPublicId"`
}

// List answers POST /api/v1/accounts/list.
//
// POST rather than GET because the ids travel in the body: a reader with eight accounts would
// otherwise put them all on a URL that lands in every access log.
//
// A stale or malformed id is answered with `expired: true` rather than dropped. Dropping it would
// silently shrink the switcher every time a session lapsed, and the reader would have nothing to
// click to sign that account back in.
func (a *Accounts) List(c *gin.Context) {
	var req listRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "bad_request", "Malformed request")
		return
	}

	currentPublicID := a.currentPublicID(c)

	// The caller must hold one of the rows it is asking about. A live cookie is the strongest
	// proof; when the cookie has lapsed, the id the browser still presents stands in, which is
	// exactly the case this route exists for (a reader switching away from an expired login).
	requester := currentPublicID
	if requester == "" {
		requester = strings.TrimSpace(req.RequesterPublicID)
	}
	if requester == "" || !containsTrimmed(req.PublicIDs, requester) {
		fail(c, http.StatusForbidden, "insufficient_scope",
			"The account list is only readable to a browser that holds one of these logins")
		return
	}

	// The limit travels with the list because it is a property of this account's switcher, and the
	// frontend has no other way to learn it. A header rather than a field keeps the body the plain
	// array every existing caller already parses.
	c.Header("X-Riven-Max-Accounts", strconv.Itoa(a.cfg.MaxAccounts))

	out := make([]AccountSummary, 0, len(req.PublicIDs))
	seen := make(map[string]struct{}, len(req.PublicIDs))
	for _, id := range req.PublicIDs {
		id = strings.TrimSpace(id)
		if id == "" {
			continue
		}
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}

		session, user, err := a.auther.store.SessionByPublicID(id)
		if err != nil {
			// The row is gone, expired, or its account was disabled. Name it, mark it, move on.
			out = append(out, AccountSummary{PublicID: id, Expired: true, Current: id == currentPublicID})
			continue
		}
		out = append(out, AccountSummary{
			PublicID:   id,
			UserID:     user.ID,
			Name:       user.Name,
			Current:    id == currentPublicID,
			Expired:    false,
			LastUsedAt: session.CreatedAt.UTC().Format(time.RFC3339),
		})
	}
	c.JSON(http.StatusOK, out)
}

// switchRequest names the entry to make current.
type switchRequest struct {
	PublicID string `json:"publicId" binding:"required"`
}

// Current answers GET /api/v1/accounts/current.
//
// A browser cannot name the session its own cookie belongs to: the cookie is HttpOnly, and the
// switcher has no id for the login it is already using until one is handed to it. That is all this
// route does, and it is why it sits outside RequireUser: a lapsed session still wants its name
// back so the row can offer a re-login instead of vanishing.
func (a *Accounts) Current(c *gin.Context) {
	cookie, err := c.Cookie(middleware.SessionCookieName)
	if err != nil || cookie == "" {
		c.JSON(http.StatusOK, gin.H{"publicId": "", "expired": false})
		return
	}

	publicID, expired, err := a.auther.store.SessionPublicIDAndExpiry(auth.HashToken(cookie))
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"publicId": "", "expired": false})
		return
	}
	c.JSON(http.StatusOK, gin.H{"publicId": publicID, "expired": expired})
}

// containsTrimmed reports whether want appears in ids, ignoring surrounding spaces.
func containsTrimmed(ids []string, want string) bool {
	for _, id := range ids {
		if strings.TrimSpace(id) == want {
			return true
		}
	}
	return false
}

// Switch answers POST /api/v1/accounts/switch.
//
// The old row is dropped once the new cookie is set, so switching back and forth does not pile up
// one session per click. The answer carries the new public id, because the browser's list holds
// the old one until it hears otherwise.
func (a *Accounts) Switch(c *gin.Context) {
	var req switchRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "bad_request", "Malformed request")
		return
	}

	// Switching to the entry that is already current is a no-op. Two clicks in a row, or two tabs
	// racing, then cannot mint two sessions for the same account.
	if current := a.currentPublicID(c); current != "" && current == req.PublicID {
		user := middleware.CurrentUser(c)
		if user != nil {
			c.JSON(http.StatusOK, gin.H{
				"code":     0,
				"data":     NewSessionPayload(user),
				"publicId": current,
			})
			return
		}
	}

	_, target, err := a.auther.store.SessionByPublicID(req.PublicID)
	if err != nil {
		fail(c, http.StatusUnauthorized, "session_expired", "That login has expired; sign in again")
		return
	}

	newPublicID, err := a.auther.applySession(c, target)
	if err != nil {
		fail(c, http.StatusInternalServerError, "internal", "Could not switch accounts")
		return
	}
	_ = a.auther.store.DeleteSessionByPublicID(req.PublicID)

	c.JSON(http.StatusOK, gin.H{
		"code":     0,
		"data":     NewSessionPayload(target),
		"publicId": newPublicID,
	})
}

// addRequest carries credentials for another account.
type addRequest struct {
	Email    string `json:"email" binding:"required"`
	Password string `json:"password" binding:"required"`
	// SwitchAfterAdd makes the new account current straight away. Off by default: adding a second
	// account usually means keeping a spare, not abandoning the one being read.
	SwitchAfterAdd bool `json:"switchAfterAdd"`
}

// Add answers POST /api/v1/accounts/add.
//
// The credentials are checked exactly as sign-in checks them, and on success a session is minted
// without touching the current cookie. The new session is therefore ready to switch to later.
func (a *Accounts) Add(c *gin.Context) {
	var req addRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "bad_request", "Email and password are required")
		return
	}

	user, err := a.auther.store.UserByEmail(req.Email)
	if err != nil || user.Disabled {
		// One answer for an unknown address and a wrong password, as sign-in does.
		fail(c, http.StatusUnauthorized, "invalid_credentials", "Email or password is incorrect")
		return
	}
	if auth.CheckPassword(user.PasswordHash, req.Password) != nil {
		fail(c, http.StatusUnauthorized, "invalid_credentials", "Email or password is incorrect")
		return
	}

	count, err := a.auther.store.CountUserSessions(user.ID)
	if err != nil {
		fail(c, http.StatusInternalServerError, "internal", "Could not read the account list")
		return
	}
	if count >= int64(a.cfg.MaxAccounts) {
		fail(c, http.StatusConflict, "account_limit", "This account has reached the limit of saved logins")
		return
	}

	if req.SwitchAfterAdd {
		newPublicID, err := a.auther.applySession(c, user)
		if err != nil {
			fail(c, http.StatusInternalServerError, "internal", "Could not add the account")
			return
		}
		c.JSON(http.StatusOK, gin.H{
			"code":     0,
			"data":     NewSessionPayload(user),
			"publicId": newPublicID,
		})
		return
	}

	// Mint the session without setting the cookie: gin writes one cookie per request, and the
	// current login must survive this call.
	newPublicID, err := a.mintQuietSession(c, user)
	if err != nil {
		fail(c, http.StatusInternalServerError, "internal", "Could not add the account")
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "publicId": newPublicID})
}

// Remove answers DELETE /api/v1/accounts/:publicId.
//
// Removing the current entry also drops the cookie, which leaves the reader signed out of that
// account while the remaining entries stay usable.
func (a *Accounts) Remove(c *gin.Context) {
	publicID := strings.TrimSpace(c.Param("publicId"))
	if publicID == "" {
		fail(c, http.StatusBadRequest, "bad_request", "A session id is required")
		return
	}

	if err := a.auther.store.DeleteSessionByPublicID(publicID); err != nil {
		fail(c, http.StatusInternalServerError, "internal", "Could not remove the account")
		return
	}
	if a.currentPublicID(c) == publicID {
		a.auther.clearCookie(c)
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{"ok": true}})
}

// ReloginRequest re-establishes an expired entry in place.
type reloginRequest struct {
	PublicID string `json:"publicId" binding:"required"`
	Email    string `json:"email" binding:"required"`
	Password string `json:"password" binding:"required"`
}

// Relogin answers POST /api/v1/accounts/relogin.
//
// This is the one thing an expired entry is good for besides being removed: the browser still
// shows the row, and signing it back in replaces it with a live session under the same identity.
func (a *Accounts) Relogin(c *gin.Context) {
	var req reloginRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "bad_request", "Email and password are required")
		return
	}

	user, err := a.auther.store.UserByEmail(req.Email)
	if err != nil || user.Disabled {
		fail(c, http.StatusUnauthorized, "invalid_credentials", "Email or password is incorrect")
		return
	}
	if auth.CheckPassword(user.PasswordHash, req.Password) != nil {
		fail(c, http.StatusUnauthorized, "invalid_credentials", "Email or password is incorrect")
		return
	}

	// The expired row is what the reader clicked; replace it rather than leaving a corpse behind.
	_ = a.auther.store.DeleteSessionByPublicID(req.PublicID)

	newPublicID, err := a.mintQuietSession(c, user)
	if err != nil {
		fail(c, http.StatusInternalServerError, "internal", "Could not sign in again")
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "publicId": newPublicID})
}

// currentPublicID names the session behind this request's cookie, or returns "" when the cookie is
// absent or unknown. A lapsed session still answers its public id, so the list can mark it.
func (a *Accounts) currentPublicID(c *gin.Context) string {
	cookie, err := c.Cookie(middleware.SessionCookieName)
	if err != nil || cookie == "" {
		return ""
	}
	publicID, err := a.auther.store.SessionPublicIDByTokenHash(auth.HashToken(cookie))
	if err != nil {
		return ""
	}
	return publicID
}

// mintQuietSession creates a session row and names it, without touching the request's cookie.
//
// Used where the caller must keep its current login: adding a second account, or replacing an
// expired entry in place.
func (a *Accounts) mintQuietSession(c *gin.Context, user *models.User) (string, error) {
	_, hash, err := auth.NewSessionToken()
	if err != nil {
		return "", err
	}
	publicID := snowflake.NextID()
	if err := a.auther.store.CreateSessionWithPublicID(
		user.ID, hash, publicID, c.Request.UserAgent(), c.ClientIP(), a.auther.sessionTTL,
	); err != nil {
		return "", err
	}
	return publicID, nil
}
