package handlers

import (
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/riven/riven/internal/auth"
	"github.com/riven/riven/internal/middleware"
	"github.com/riven/riven/internal/models"
	"github.com/riven/riven/internal/snowflake"
	"github.com/riven/riven/internal/store"
)

// Auth serves the sign-in surface the client calls.
//
// Only the endpoints the Folo client actually reaches are implemented. Registration, OAuth and
// two-factor all belong to a hosted service; here an administrator creates accounts, so those
// routes are absent rather than stubbed — a 404 is the honest answer.
type Auth struct {
	store         *store.Store
	sessionTTL    time.Duration
	secureCookies bool
	setupTokenTTL time.Duration
}

// NewAuth wires the auth handlers.
func NewAuth(st *store.Store, sessionTTL time.Duration, secureCookies bool, setupTokenTTL time.Duration) *Auth {
	return &Auth{
		store:         st,
		sessionTTL:    sessionTTL,
		secureCookies: secureCookies,
		setupTokenTTL: setupTokenTTL,
	}
}

// GetSession answers /better-auth/get-session.
//
// This is the first request the client makes and the one that decides everything after it. A
// signed-out answer is a 200 with `user: null`, not a 401: the client treats 401 as "session
// expired" and shows a reconnect dialog instead of the sign-in form.
func (h *Auth) GetSession(c *gin.Context) {
	user := middleware.CurrentUser(c)
	if user == nil {
		// 401, not 200-with-a-null-user.
		//
		// The client treats only a 401 as "the session is gone" — see fetchSession in
		// packages/internal/store/src/modules/user/store.ts, where a 200 whose `user` is null takes
		// an early return and leaves the previously stored account in place. Answering 200 here made
		// the reader look permanently signed in: the cached user survived, the local database was
		// never discarded, and sign-out appeared to do nothing.
		c.JSON(http.StatusUnauthorized, NewSessionPayload(nil))
		return
	}
	c.JSON(http.StatusOK, NewSessionPayload(user))
}

// SignOut answers /better-auth/sign-out.
func (h *Auth) SignOut(c *gin.Context) {
	if cookie, err := c.Cookie(middleware.SessionCookieName); err == nil && cookie != "" {
		_ = h.store.DeleteSession(auth.HashToken(cookie))
	}
	h.clearCookie(c)
	c.JSON(http.StatusOK, gin.H{"code": 0, "message": "ok"})
}

// LoginRequest is the body of POST /api/login.
type LoginRequest struct {
	Email    string `json:"email" binding:"required"`
	Password string `json:"password" binding:"required"`
}

// Login verifies a password and sets the session cookie.
func (h *Auth) Login(c *gin.Context) {
	var req LoginRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "Email and password are required"})
		return
	}

	user, err := h.store.UserByEmail(req.Email)
	if err != nil {
		// Same answer for an unknown address and a wrong password, so the form does not reveal
		// which addresses exist.
		c.JSON(http.StatusUnauthorized, gin.H{"code": 1002, "message": "Email or password is incorrect"})
		return
	}
	if user.Disabled {
		c.JSON(http.StatusForbidden, gin.H{"code": 1003, "message": "This account is disabled"})
		return
	}
	if err := auth.CheckPassword(user.PasswordHash, req.Password); err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"code": 1002, "message": "Email or password is incorrect"})
		return
	}

	h.issueSession(c, user)
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": NewSessionPayload(user)})
}

// TokenLoginRequest is the body of POST /api/login/token.
type TokenLoginRequest struct {
	Token string `json:"token" binding:"required"`
}

// LoginWithToken signs in with a one-time token.
//
// This is how the first-boot administrator gets in, and also how an administrator hands a new
// account over. The token is looked up by purpose `setup` only, so an email-verification token
// cannot be used to log in.
func (h *Auth) LoginWithToken(c *gin.Context) {
	var req TokenLoginRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "Token is required"})
		return
	}

	tok, err := h.store.ConsumeToken(auth.HashToken(req.Token), models.PurposeSetup)
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"code": 1002, "message": "This token is invalid, used or expired"})
		return
	}
	user, err := h.store.UserByID(tok.UserID)
	if err != nil || user.Disabled {
		c.JSON(http.StatusUnauthorized, gin.H{"code": 1002, "message": "This token is invalid, used or expired"})
		return
	}

	h.issueSession(c, user)
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": NewSessionPayload(user)})
}

// UpdateProfileRequest is the body of POST /api/setup/profile and PATCH /api/account.
type UpdateProfileRequest struct {
	Email           string `json:"email"`
	Name            string `json:"name"`
	Handle          string `json:"handle"`
	CurrentPassword string `json:"currentPassword"`
	NewPassword     string `json:"newPassword"`
}

// UpdateProfile changes the address, the display name and the password.
//
// Used both by the forced onboarding and by the normal account page. When the address changes and
// SMTP is not configured the change lands immediately; once mail is set up (M8) it will go through
// a confirmation link instead, without changing this handler's contract.
func (h *Auth) UpdateProfile(c *gin.Context) {
	user := middleware.CurrentUser(c)
	if user == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"code": 1000, "message": "Authentication required"})
		return
	}

	var req UpdateProfileRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "Malformed request"})
		return
	}

	// A password change always requires the current one. The first-boot account has none, which is
	// the only case where an empty current password is accepted.
	if req.NewPassword != "" {
		if user.PasswordHash != "" {
			if err := auth.CheckPassword(user.PasswordHash, req.CurrentPassword); err != nil {
				c.JSON(http.StatusUnauthorized, gin.H{"code": 1002, "message": "Current password is incorrect"})
				return
			}
		}
		hash, err := auth.HashPassword(req.NewPassword)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": err.Error()})
			return
		}
		user.PasswordHash = hash
	}

	if req.Email != "" {
		email := strings.ToLower(strings.TrimSpace(req.Email))
		if !strings.Contains(email, "@") {
			c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "Enter a valid email address"})
			return
		}
		if email != strings.ToLower(user.Email) {
			taken, err := h.store.EmailTaken(email, user.ID)
			if err != nil {
				c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not check the address"})
				return
			}
			if taken {
				c.JSON(http.StatusConflict, gin.H{"code": 1005, "message": "That email is already in use"})
				return
			}
			user.Email = email
			// Nothing verifies the new address yet; the column is here for M8.
			user.EmailVerifiedAt = nil
		}
	}
	if req.Name != "" {
		user.Name = req.Name
	}
	if req.Handle != "" {
		user.Handle = strings.ToLower(strings.TrimSpace(req.Handle))
	}

	if err := h.store.SaveUser(user); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not save the account"})
		return
	}

	// A password change invalidates every other login, so a stolen cookie does not outlive it.
	if req.NewPassword != "" {
		if cookie, err := c.Cookie(middleware.SessionCookieName); err == nil {
			_ = h.store.DeleteUserSessions(user.ID)
			_ = h.store.DeleteSession(auth.HashToken(cookie))
		}
		h.issueSession(c, user)
	}

	c.JSON(http.StatusOK, gin.H{"code": 0, "data": NewSessionPayload(user)})
}

// issueSession mints a session row and sets the cookie.
func (h *Auth) issueSession(c *gin.Context, user *models.User) {
	publicID, err := h.applySession(c, user)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not create a session"})
		return
	}
	_ = publicID
}

// applySession mints a session, sets the cookie, and names the row.
//
// The public id comes back so callers that answer a switcher can hand it over: the browser's list
// points at the row that was just replaced, and only this id tells it what to point at next.
func (h *Auth) applySession(c *gin.Context, user *models.User) (string, error) {
	plain, hash, err := auth.NewSessionToken()
	if err != nil {
		return "", err
	}
	publicID := snowflake.NextID()
	if err := h.store.CreateSessionWithPublicID(
		user.ID, hash, publicID, c.Request.UserAgent(), c.ClientIP(), h.sessionTTL,
	); err != nil {
		return "", err
	}

	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(
		middleware.SessionCookieName,
		plain,
		int(h.sessionTTL.Seconds()),
		"/",
		"",
		h.secureCookies,
		true, // HttpOnly: the client never needs to read it, and XSS should not be able to.
	)
	return publicID, nil
}

func (h *Auth) clearCookie(c *gin.Context) {
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(middleware.SessionCookieName, "", -1, "/", "", h.secureCookies, true)
}

// GetProviders answers /better-auth/get-providers.
//
// The client asks which sign-in methods exist and renders one button per entry. This instance has
// no OAuth, so the list is empty — but the route has to exist, because a 404 makes the sign-in
// screen log an error and fall back to a bare form.
func (h *Auth) GetProviders(c *gin.Context) {
	// The client treats `data` as the provider map itself: every key becomes a sign-in button. The
	// answer is therefore a map with one entry, not a wrapper holding a list — a wrapper renders as
	// two nameless buttons ("continue with " with nothing after it).
	//
	// Only email-and-password exists here. OAuth needs a registered application at each provider,
	// which a self-hosted instance does not have.
	//
	// An empty map is deliberate. The client merges this answer with two placeholder entries of its
	// own (`code`, `data`), which render as nameless buttons, and it appends a `credential` entry by
	// itself when the server does not supply one. Returning `{}` therefore produces exactly one
	// button — "continue with email" — while returning a map adds a button beside the two
	// placeholders.
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{}})
}

// SignInWithEmail answers POST /better-auth/sign-in/email.
//
// The renderer's sign-in form posts here rather than to this service's own /api/login. The body and
// the answer follow the better-auth shape the client parses: a user object plus a session, or an
// error with a readable message.
func (h *Auth) SignInWithEmail(c *gin.Context) {
	var req LoginRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "Email and password are required"})
		return
	}

	user, err := h.store.UserByEmail(req.Email)
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"code": 1002, "message": "Email or password is incorrect"})
		return
	}
	if user.Disabled {
		c.JSON(http.StatusForbidden, gin.H{"code": 1003, "message": "This account is disabled"})
		return
	}
	if err := auth.CheckPassword(user.PasswordHash, req.Password); err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"code": 1002, "message": "Email or password is incorrect"})
		return
	}

	h.issueSession(c, user)
	c.JSON(http.StatusOK, gin.H{
		"code":  0,
		"user":  NewSessionPayload(user).User,
		"role":  "pro",
		"token": nil,
		"session": map[string]any{
			"id":        "session-" + user.ID,
			"userId":    user.ID,
			"expiresAt": iso(time.Now().UTC().Add(h.sessionTTL)),
		},
	})
}

// SignUpWithEmail answers POST /better-auth/sign-up/email.
//
// This instance has no public registration: accounts are created by an administrator. The client's
// sign-in modal, however, opens in *register* mode until it has a memory of a previous sign-in, so
// the first thing a new visitor does is press the register button. Answering 501 there showed a raw
// "not implemented" message and left them stuck on a form that could not work.
//
// The answer is a 403 with an explanation the modal renders, and the message tells them what to do
// instead of what is missing.
func (h *Auth) SignUpWithEmail(c *gin.Context) {
	c.JSON(http.StatusForbidden, gin.H{
		"code":    1006,
		"message": "This instance has no public sign-up. Ask the administrator for an account, then sign in with the email and password they give you.",
	})
}
