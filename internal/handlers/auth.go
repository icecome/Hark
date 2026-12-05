package handlers

import (
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/hark/hark/internal/auth"
	"github.com/hark/hark/internal/middleware"
	"github.com/hark/hark/internal/models"
	"github.com/hark/hark/internal/ratelimit"
	"github.com/hark/hark/internal/store"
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
	// attempts throttles password guessing per client address. bcrypt alone lets one core try
	// about four passwords a second; this is the ceiling that makes guessing pointless.
	attempts *ratelimit.Limiter
}

// NewAuth wires the auth handlers.
func NewAuth(st *store.Store, sessionTTL time.Duration, secureCookies bool, setupTokenTTL time.Duration) *Auth {
	return &Auth{
		store:         st,
		sessionTTL:    sessionTTL,
		secureCookies: secureCookies,
		setupTokenTTL: setupTokenTTL,
		attempts:      ratelimit.New(10, 5*time.Minute),
	}
}

// throttled answers 429 when this client has used up its sign-in attempts.
//
// Keyed on the address, not on address+email: an attacker who rotates the email would otherwise
// get a fresh allowance for every guess.
func (h *Auth) throttled(c *gin.Context) bool {
	key := c.ClientIP()
	if h.attempts.Allow(key) {
		return false
	}
	retry := h.attempts.RetryAfter(key)
	c.Header("Retry-After", strconv.Itoa(int(retry.Seconds())+1))
	c.JSON(http.StatusTooManyRequests, gin.H{
		"code":    1429,
		"message": "Too many sign-in attempts. Wait a few minutes and try again.",
	})
	return true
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
		c.JSON(http.StatusUnauthorized, NewSessionPayload(nil, h.sessionTTL))
		return
	}
	c.JSON(http.StatusOK, NewSessionPayload(user, h.sessionTTL))
}

// SignOut answers /better-auth/sign-out.
func (h *Auth) SignOut(c *gin.Context) {
	if cookie, err := c.Cookie(middleware.SessionCookieName); err == nil && cookie != "" {
		_ = h.store.DeleteSession(auth.HashToken(cookie))
	}
	h.clearCookie(c)
	c.JSON(http.StatusOK, gin.H{"code": 0, "message": "ok"})
}

// The two answers a failed password attempt can produce.
//
// They are separate on purpose. "Email or password is incorrect" is true only when the account has
// a password and it did not match. An account created without one has never had a password, so that
// sentence is false about it, and acting on it — reset the password, retype it, ask the
// administrator to check the account — cannot work. What can work is the enrolment token, and the
// answer has to say so.
const (
	msgBadCredentials = "Email or password is incorrect"
	msgNotEnrolled    = "This account has not been set up yet. Use the one-time token at /setup to choose its email and password."
)

// credentialFailure classifies a failed password check.
//
// `user` may be nil, which is the unknown-address case: it must answer exactly like a wrong
// password, or the form becomes an address oracle. Only a known account with no password gets the
// distinct answer.
func credentialFailure(user *models.User, err error) (status int, code int, message string) {
	if user != nil && errors.Is(err, auth.ErrAccountNotEnrolled) {
		return http.StatusForbidden, 1007, msgNotEnrolled
	}
	return http.StatusUnauthorized, 1002, msgBadCredentials
}

// LoginRequest is the body of POST /api/login.
type LoginRequest struct {
	Email    string `json:"email" binding:"required"`
	Password string `json:"password" binding:"required"`
}

// Login verifies a password and sets the session cookie.
func (h *Auth) Login(c *gin.Context) {
	if h.throttled(c) {
		return
	}

	var req LoginRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "Email and password are required"})
		return
	}

	user, err := h.store.UserByEmail(req.Email)
	if err != nil {
		// Same answer for an unknown address and a wrong password, so the form does not reveal
		// which addresses exist. The answer has to cost the same too: returning in a millisecond
		// where a real address spends 250 ms in bcrypt is an account enumerator that reads the
		// clock instead of the message.
		auth.BurnPasswordCost(req.Password)
		c.JSON(http.StatusUnauthorized, gin.H{"code": 1002, "message": "Email or password is incorrect"})
		return
	}
	if user.Disabled {
		c.JSON(http.StatusForbidden, gin.H{"code": 1003, "message": "This account is disabled"})
		return
	}
	if err := auth.CheckPassword(user.PasswordHash, req.Password); err != nil {
		status, code, message := credentialFailure(user, err)
		c.JSON(status, gin.H{"code": code, "message": message})
		return
	}

	// One good password clears the record of the guesses before it.
	h.attempts.Reset(c.ClientIP())
	h.recordLogin(user)
	h.issueSession(c, user)
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": NewSessionPayload(user, h.sessionTTL)})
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
		if err := validateEmail(email); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": err.Error()})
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
		name := strings.TrimSpace(req.Name)
		if err := validateName(name); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": err.Error()})
			return
		}
		user.Name = name
	}
	if req.Handle != "" {
		handle := strings.ToLower(strings.TrimSpace(req.Handle))
		if handle != user.Handle {
			if err := validateHandle(handle); err != nil {
				c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": err.Error()})
				return
			}
			// The column is unique. Without this check a second account picking the same handle
			// hits the constraint and the caller sees "Could not save the account" — a 500 for what
			// is an ordinary conflict, with no way to tell what to change.
			taken, err := h.store.HandleTaken(handle, user.ID)
			if err != nil {
				c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not check the handle"})
				return
			}
			if taken {
				c.JSON(http.StatusConflict, gin.H{"code": 1005, "message": "That handle is already in use"})
				return
			}
			user.Handle = handle
		}
	}

	if err := h.store.SaveUser(user); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not save the account"})
		return
	}

	// A password change invalidates every other login, so a stolen cookie does not outlive it. The
	// session that made the request is kept rather than deleted and re-minted: the reader is using
	// it, and replacing a working cookie to prove a point costs a round trip and can lose the
	// response if the write fails.
	if req.NewPassword != "" {
		cookie, err := c.Cookie(middleware.SessionCookieName)
		if err != nil || cookie == "" {
			if err := h.store.DeleteUserSessions(user.ID); err != nil {
				log.Printf("auth: could not drop sessions for %s: %v", user.ID, err)
			}
			h.issueSession(c, user)
		} else if _, err := h.store.DeleteOtherSessions(user.ID, auth.HashToken(cookie)); err != nil {
			log.Printf("auth: could not drop other sessions for %s: %v", user.ID, err)
		}
	}

	c.JSON(http.StatusOK, gin.H{"code": 0, "data": NewSessionPayload(user, h.sessionTTL)})
}

// recordLogin stamps the account with the time of a successful password sign-in.
//
// Best effort: a failure here costs the member list one stale "last seen" and is not worth turning
// a correct password into an error. Enrolment does not call it — that step establishes a credential
// rather than using one, and the first real sign-in is what the column is for.
func (h *Auth) recordLogin(user *models.User) {
	now := time.Now().UTC()
	if err := h.store.TouchLogin(user.ID); err != nil {
		log.Printf("auth: could not record sign-in for %s: %v", user.ID, err)
		return
	}
	user.LastLoginAt = &now
}

// issueSession mints a session row and sets the cookie.
func (h *Auth) issueSession(c *gin.Context, user *models.User) {
	if err := h.applySession(c, user); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not create a session"})
		return
	}
}

// applySession mints a session and sets the cookie.
//
// The row is named by its hash alone. A browser holds one login, so nothing needs to address a
// second row: signing in again is a fresh login, not an entry in a list.
func (h *Auth) applySession(c *gin.Context, user *models.User) error {
	plain, hash, err := auth.NewSessionToken()
	if err != nil {
		return err
	}
	if err := h.store.CreateSession(
		user.ID, hash, c.Request.UserAgent(), c.ClientIP(), h.sessionTTL,
	); err != nil {
		return err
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
	return nil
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
	if h.throttled(c) {
		return
	}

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
		status, code, message := credentialFailure(user, err)
		c.JSON(status, gin.H{"code": code, "message": message})
		return
	}

	h.attempts.Reset(c.ClientIP())
	h.recordLogin(user)
	h.issueSession(c, user)
	c.JSON(http.StatusOK, gin.H{
		"code":  0,
		"user":  NewSessionPayload(user, h.sessionTTL).User,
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
