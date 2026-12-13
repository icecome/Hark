package handlers

import (
	"errors"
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

// Setup drives the first-run flow: the account created on first boot is enrolled with the token
// printed to the log, which sets its address and password in one step. From then on it signs in
// like any other account.
//
// The order matters. Everything here works without SMTP, so a deployment with no mail server is
// fully usable; email verification is layered on later and only changes what
// UpdateProfile does with a new address.
type Setup struct {
	store  *store.Store
	auther *Auth
	// attempts throttles enrolment attempts per client address.
	//
	// This route is public by necessity — it is how a fresh instance becomes usable — and it is
	// the only unauthenticated endpoint that touches the password hasher, so it needs the same
	// ceiling the sign-in form has.
	attempts *ratelimit.Limiter
}

// NewSetup wires the setup handlers.
func NewSetup(st *store.Store, auther *Auth) *Setup {
	return &Setup{store: st, auther: auther, attempts: ratelimit.New(10, 5*time.Minute)}
}

// throttled answers 429 when this client has used up its enrolment attempts.
func (h *Setup) throttled(c *gin.Context) bool {
	key := c.ClientIP()
	if h.attempts.Allow(key) {
		return false
	}
	retry := h.attempts.RetryAfter(key)
	c.Header("Retry-After", strconv.Itoa(int(retry.Seconds())+1))
	c.JSON(http.StatusTooManyRequests, gin.H{
		"code":    1429,
		"message": "Too many enrolment attempts. Wait a few minutes and try again.",
	})
	return true
}

// EnrolmentRequest is the body of POST /api/setup/enrol.
type EnrolmentRequest struct {
	Token    string `json:"token" binding:"required"`
	Email    string `json:"email" binding:"required"`
	Password string `json:"password" binding:"required"`
}

// Enrol answers POST /api/setup/enrol.
//
// First boot is an enrolment, not a sign-in. The instance creates one account with a placeholder
// address and no password, prints a token to its log, and that token is good for exactly one thing:
// choosing the credentials the account will use from then on. The token is spent inside this
// request, so there is no window in which a spent credential still authenticates anything, and no
// session is issued for an account that has not finished enrolling.
//
// The alternative shape — token login, then a forced profile page — was rejected because it makes
// the token a standing sign-in method: the sign-in screen has to describe two credentials whose
// lifetimes differ, and every reader has to work out which one applies to them. Enrolment has one
// credential per phase and the screen can stay a password form.
func (h *Setup) Enrol(c *gin.Context) {
	if h.throttled(c) {
		return
	}

	var req EnrolmentRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "A token, an email address and a password are required"})
		return
	}

	email := strings.ToLower(strings.TrimSpace(req.Email))
	if !strings.Contains(email, "@") {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "Enter a valid email address"})
		return
	}
	// The placeholder must not survive enrolment: it is the address every scanner tries.
	if email == models.DefaultAdminEmail {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "Choose an address other than the placeholder one"})
		return
	}
	if req.Token == "" {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "The one-time token is required"})
		return
	}

	// The length rules run first: a password that cannot be accepted must not cost 250 ms of
	// bcrypt, and must not spend the only way into the account.
	if err := auth.ValidatePassword(req.Password); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": err.Error()})
		return
	}

	// Every check that can reject the request runs before the token is spent. Redemption writes
	// UsedAt immediately, so a 409 after it would burn the only way into the account; the peek
	// resolves the token without touching it.
	//
	// The peek also comes before the hash: this route is unauthenticated by necessity, so hashing
	// first let anyone who could reach it spend a bcrypt round per request with a token that was
	// never valid.
	_, pending, err := h.store.PeekEnrolmentToken(auth.HashToken(req.Token))
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{
			"code":    1002,
			"message": "This token is invalid, used or expired. An administrator can issue a new one at /admin/users.",
		})
		return
	}

	taken, err := h.store.EmailTaken(email, pending.ID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not check the address"})
		return
	}
	if taken {
		c.JSON(http.StatusConflict, gin.H{"code": 1005, "message": "That email is already in use"})
		return
	}

	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": err.Error()})
		return
	}

	_, user, err := h.store.RedeemEnrolmentToken(auth.HashToken(req.Token))
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{
			"code":    1002,
			"message": "This token is invalid, used or expired. An administrator can issue a new one at /admin/users.",
		})
		return
	}

	user.Email = email
	user.PasswordHash = hash
	user.EmailVerifiedAt = nil
	if err := h.store.SaveUser(user); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not save the account"})
		return
	}
	// The token is spent and the account now has a password, so the enrolment path closes here.
	if err := h.store.InvalidateTokens(user.ID, models.PurposeSetup); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not close the enrolment path"})
		return
	}

	h.auther.issueSession(c, user)
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": NewSessionPayload(user, h.auther.sessionTTL)})
}

// EnrolmentStatus answers GET /api/setup/status.
//
// `enrolRequired` is the only thing the shell needs: an instance with no password-capable account
// has nobody who can sign in, so the sign-in form is the wrong page and this flag routes the
// browser to /setup instead. It is not "a token exists" — an administrator creating a reader mints
// a token on an instance that is already running, and that must not divert every visitor.
func (h *Setup) Status(c *gin.Context) {
	user := middleware.CurrentUser(c)
	pending, _ := h.store.EnrolmentPending()

	if user == nil {
		c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{
			"signedIn":      false,
			"enrolRequired": pending,
		}})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"code": 0,
		"data": gin.H{
			"signedIn":      true,
			"needsSetup":    middleware.NeedsProfileSetup(user),
			"enrolRequired": false,
			"email":         user.Email,
			"role":          user.Role,
		},
	})
}

// Page serves the enrolment and profile HTML shells.
//
// Plain server-rendered HTML rather than the React app: onboarding has to work even when the web
// build is missing or out of date, otherwise a broken frontend locks the administrator out of
// their own instance.
func (h *Setup) Page(c *gin.Context) {
	user := middleware.CurrentUser(c)
	pending, _ := h.store.HasEnrolmentToken()
	uninitialised, _ := h.store.EnrolmentPending()

	data := gin.H{
		"HasUser":    user != nil,
		"NeedsSetup": middleware.NeedsProfileSetup(user),
		"Enrol":      user == nil && pending,
		// Two different dead ends, and they need different instructions. An instance nobody has
		// ever signed into needs its first-boot token back; an instance that is running normally
		// only needs the administrator to issue one more for this particular person.
		"Exhausted":     user == nil && !pending && uninitialised,
		"TokenRequired": user == nil && !pending && !uninitialised,
		"Email":         "",
		"Title":         "初始化 · 踪声",
	}
	if user != nil {
		data["Email"] = user.Email
	}
	cspForNonce(c, freshNonce())
	c.Header("Content-Type", "text/html; charset=utf-8")
	data["Nonce"] = c.GetString(nonceContextKey)
	c.Status(http.StatusOK)
	_ = setupTemplate.Execute(c.Writer, data)
}

// ------------------------------------------------------------------ admin: users

// Admin serves the management pages and their JSON.
type Admin struct {
	store *store.Store
	setup *Setup
}

// NewAdmin wires the admin handlers.
func NewAdmin(st *store.Store, setup *Setup) *Admin {
	return &Admin{store: st, setup: setup}
}

// UsersPage serves the HTML user table.
func (h *Admin) UsersPage(c *gin.Context) {
	users, err := h.store.ListUsers()
	if err != nil {
		c.String(http.StatusInternalServerError, "Could not load users")
		return
	}
	view := make([]gin.H, 0, len(users))
	for i := range users {
		u := &users[i]
		view = append(view, gin.H{
			"ID":          u.ID,
			"Email":       u.Email,
			"Name":        displayName(u),
			"Role":        string(u.Role),
			"Disabled":    u.Disabled,
			"HasPassword": u.PasswordHash != "",
			"NeedsSetup":  middleware.NeedsProfileSetup(u),
			"CreatedAt":   u.CreatedAt.Format("2006-01-02 15:04"),
		})
	}
	cspForNonce(c, freshNonce())
	c.Header("Content-Type", "text/html; charset=utf-8")
	nonce := c.GetString(nonceContextKey)
	_ = usersTemplate.Execute(c.Writer, gin.H{
		"Nonce":     nonce,
		"Users":     view,
		"CurrentID": middleware.CurrentUser(c).ID,
	})
}

// CreateUserRequest is the body of POST /api/admin/users.
type CreateUserRequest struct {
	Email    string `json:"email" binding:"required"`
	Name     string `json:"name"`
	Password string `json:"password"`
}

// CreateUser makes an account that can sign in immediately.
//
// The password is required. An account with no password is one nobody can use, and the token that
// would have let its holder set one belongs to an invitation flow this instance does not have: an
// administrator who wants a second login simply types the password they want it to have.
func (h *Admin) CreateUser(c *gin.Context) {
	var req CreateUserRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "An email address and a password are required"})
		return
	}

	email := strings.ToLower(strings.TrimSpace(req.Email))
	if !strings.Contains(email, "@") {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "Enter a valid email address"})
		return
	}
	// The placeholder address is the one every scanner tries, and it is what the first-boot account
	// carries until enrolment replaces it. Allowing it here would let a second account be created
	// on the same address, and the unique index would answer with an opaque constraint failure.
	if email == models.DefaultAdminEmail {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "Choose an address other than the placeholder one"})
		return
	}
	taken, err := h.store.EmailTaken(email, "")
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not check the address"})
		return
	}
	if taken {
		c.JSON(http.StatusConflict, gin.H{"code": 1005, "message": "That email is already in use"})
		return
	}

	passwordHash, err := auth.HashPassword(req.Password)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": err.Error()})
		return
	}

	key, err := newAccountKey(h.store)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not allocate an account id"})
		return
	}

	name := strings.TrimSpace(req.Name)
	if name == "" {
		name = deriveName(email)
	}

	user := &models.User{
		ID:           newID(),
		Email:        email,
		PasswordHash: passwordHash,
		Name:         name,
		AccountKey:   key,
		Role:         models.RoleUser,
	}
	if err := h.store.CreateUser(user); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not create the account"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{
		"id":    user.ID,
		"email": user.Email,
	}})
}

// SetDisabledRequest is the body of POST /api/admin/users/:id/disabled.
type SetDisabledRequest struct {
	Disabled bool `json:"disabled"`
}

// SetDisabled enables or disables an account, dropping its sessions when it is disabled.
func (h *Admin) SetDisabled(c *gin.Context) {
	id := c.Param("id")
	current := middleware.CurrentUser(c)
	if id == current.ID {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "You cannot disable your own account"})
		return
	}

	user, err := h.store.UserByID(id)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"code": 1404, "message": "No such account"})
		return
	}

	var req SetDisabledRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "Malformed request"})
		return
	}
	// The same invariant the v1 surface enforces: disabling the last administrator who can sign in
	// leaves an instance nobody can administer, and this page is the way back in when the frontend
	// is broken — so it must not be the way to break it either.
	if req.Disabled && user.Role == models.RoleAdmin {
		if err := h.requireAnotherAdmin(user.ID); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": err.Error()})
			return
		}
	}
	user.Disabled = req.Disabled
	if err := h.store.SaveUser(user); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not save the account"})
		return
	}
	if req.Disabled {
		_ = h.store.DeleteUserSessions(user.ID)
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{"id": user.ID, "disabled": user.Disabled}})
}

// ResetPasswordRequest is the body of POST /api/admin/users/:id/reset-password.
type ResetPasswordRequest struct {
	Password string `json:"password" binding:"required"`
}

// ResetPassword sets a new password for an account.
//
// This is the recovery path that keeps working with no mail server: the administrator types the new
// password and tells the holder what it is. The account's sessions are dropped, so whoever was
// signed in with the old password is signed out at the same time.
func (h *Admin) ResetPassword(c *gin.Context) {
	id := c.Param("id")
	user, err := h.store.UserByID(id)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"code": 1404, "message": "No such account"})
		return
	}

	var req ResetPasswordRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "A new password is required"})
		return
	}
	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": err.Error()})
		return
	}

	user.PasswordHash = hash
	if err := h.store.SaveUser(user); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not save the password"})
		return
	}

	// The administrator's own login survives, so resetting your own password from this page does
	// not throw you back to the sign-in screen mid-session.
	current := middleware.CurrentUser(c)
	if user.ID != current.ID {
		_ = h.store.DeleteUserSessions(user.ID)
	}

	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{
		"email": user.Email,
		"note":  "Tell the account holder the new password; the old logins were signed out.",
	}})
}

// requireAnotherAdmin refuses an operation that would leave nobody able to administer the instance.
func (h *Admin) requireAnotherAdmin(excludingID string) error {
	n, err := h.store.CountLoginableAdmins(excludingID)
	if err != nil {
		return errors.New("Could not check the remaining administrators")
	}
	if n == 0 {
		return errors.New("This instance needs at least one administrator who can sign in")
	}
	return nil
}
