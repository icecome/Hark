package handlers

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/hark/hark/internal/auth"
	"github.com/hark/hark/internal/middleware"
	"github.com/hark/hark/internal/models"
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
}

// NewSetup wires the setup handlers.
func NewSetup(st *store.Store, auther *Auth) *Setup {
	return &Setup{store: st, auther: auther}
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

	// Hash before spending the token: a rejected password must not burn the only way in.
	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": err.Error()})
		return
	}

	// Every check that can reject the request runs before the token is spent. Redemption writes
	// UsedAt immediately, so a 409 after it would burn the only way into the account; the peek
	// resolves the token without touching it.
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
		"Title":         "Set up Hark",
	}
	if user != nil {
		data["Email"] = user.Email
	}
	c.Header("Content-Type", "text/html; charset=utf-8")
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
	c.Header("Content-Type", "text/html; charset=utf-8")
	_ = usersTemplate.Execute(c.Writer, gin.H{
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

// CreateUser makes an ordinary account and returns an enrolment token.
//
// A password is optional. When it is omitted the account is created without one, and the returned
// token is the only way to give it one: the holder visits /setup, enters the token, and chooses the
// address and password the account will use. The token is not a sign-in credential — it cannot open
// a session, and it stops working the moment the account has a password. That is what keeps "hand
// over an account" and "hand over a login" from being the same act.
func (h *Admin) CreateUser(c *gin.Context) {
	var req CreateUserRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "An email address is required"})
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

	passwordHash := ""
	if req.Password != "" {
		passwordHash, err = auth.HashPassword(req.Password)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": err.Error()})
			return
		}
	}

	handle, err := uniqueHandle(h.store, email, "")
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not allocate a handle"})
		return
	}

	user := &models.User{
		ID:           newID(),
		Email:        email,
		PasswordHash: passwordHash,
		Name:         req.Name,
		Handle:       handle,
		Role:         models.RoleUser,
	}
	if err := h.store.CreateUser(user); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not create the account"})
		return
	}

	plain, hash, err := auth.NewToken()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not create a token"})
		return
	}
	_ = h.store.InvalidateTokens(user.ID, models.PurposeSetup)
	if err := h.store.CreateToken(user.ID, models.PurposeSetup, "", hash, 7*24*60*60*1e9); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not store the token"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{
		"id":    user.ID,
		"email": user.Email,
		"token": plain,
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

// ResetPassword mints a fresh enrolment token for an account.
//
// This is the recovery path that keeps working when no mail server is configured. For an account
// that already has a password the token is not a login: the holder signs in with the password as
// usual, and the token is only meaningful for an account that has none yet. Issuing one here is
// how an administrator hands over a newly created account, and how a locked-out account is given a
// fresh enrolment window.
func (h *Admin) ResetPassword(c *gin.Context) {
	id := c.Param("id")
	user, err := h.store.UserByID(id)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"code": 1404, "message": "No such account"})
		return
	}

	plain, hash, err := auth.NewToken()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not create a token"})
		return
	}
	_ = h.store.InvalidateTokens(user.ID, models.PurposeSetup)
	if err := h.store.CreateToken(user.ID, models.PurposeSetup, "", hash, 24*60*60*1e9); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not store the token"})
		return
	}
	_ = h.store.DeleteUserSessions(user.ID)

	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{
		"email": user.Email,
		"token": plain,
		"note":  "Hand this to the user; it expires in 24 hours and works once.",
	}})
}
