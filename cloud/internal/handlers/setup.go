package handlers

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/riven/riven/internal/auth"
	"github.com/riven/riven/internal/middleware"
	"github.com/riven/riven/internal/models"
	"github.com/riven/riven/internal/store"
)

// Setup drives the first-run flow: the account created on first boot is signed into with a token,
// then forced to replace the placeholder address and pick a password.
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

// Status answers GET /api/setup/status so the shell knows which page to show.
func (h *Setup) Status(c *gin.Context) {
	user := middleware.CurrentUser(c)
	if user == nil {
		c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{"signedIn": false}})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"code": 0,
		"data": gin.H{
			"signedIn":   true,
			"needsSetup": middleware.NeedsProfileSetup(user),
			"email":      user.Email,
			"role":       user.Role,
		},
	})
}

// Page serves the setup HTML shell.
//
// Plain server-rendered HTML rather than the React app: onboarding has to work even when the web
// build is missing or out of date, otherwise a broken frontend locks the administrator out of
// their own instance.
func (h *Setup) Page(c *gin.Context) {
	user := middleware.CurrentUser(c)
	data := gin.H{
		"HasUser":    user != nil,
		"NeedsSetup": middleware.NeedsProfileSetup(user),
		"Email":      "",
		"Title":      "Set up Riven",
	}
	if user != nil {
		data["Email"] = user.Email
	}
	c.Header("Content-Type", "text/html; charset=utf-8")
	c.Status(http.StatusOK)
	_ = setupTemplate.Execute(c.Writer, data)
}

// TokenHint reports whether a setup token is still outstanding, so the login page can tell the
// operator to look at the container log rather than guessing a password.
func (h *Setup) TokenHint(c *gin.Context) {
	var count int64
	_ = h.store.DB().Model(&models.AuthToken{}).
		Where("purpose = ? AND used_at IS NULL", models.PurposeSetup).
		Count(&count).Error
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{"pendingSetupToken": count > 0}})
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

// CreateUser makes an ordinary account and returns a setup token.
//
// A password is optional. When it is omitted the account is created without one and can only be
// entered with the returned token, which the administrator hands over out of band — the same
// mechanism the first-boot account uses, so there is no "initial password" to leak.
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

	user := &models.User{
		ID:           newID(),
		Email:        email,
		PasswordHash: passwordHash,
		Name:         req.Name,
		Handle:       deriveHandle(email),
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

// ResetPassword mints a fresh setup token for an account.
//
// This is the recovery path that keeps working when no mail server is configured: the
// administrator issues a token and passes it on.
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
