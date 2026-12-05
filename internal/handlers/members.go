package handlers

import (
	"errors"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/hark/hark/internal/auth"
	"github.com/hark/hark/internal/middleware"
	"github.com/hark/hark/internal/models"
	"github.com/hark/hark/internal/store"
)

// Members is the account management surface of the v1 API.
//
// The model is Tiny Tiny RSS's, not a hosted service's: an instance is one person's server, and a
// second account exists so that one login is the administrator and the others are not. Accounts are
// created by the administrator, with a password set on the spot. There is no invitation, no
// "pending" state and no token to hand over — those belong to products where an account is issued to
// somebody outside the server, and every one of them adds a step between "create" and "can sign in".
//
// It sits beside /api/admin/* rather than replacing it. The admin group serves a server-rendered
// HTML page that depends on no frontend assets, which is the only way back into an instance whose
// React build is missing or stale. This surface is what the settings window calls, and it is where
// the actions that page never had live: changing a role, resetting a password, deleting an account,
// and revoking a single login.
//
// Every handler here repeats the administrator check even though the routes are registered behind
// RequireUser. That is deliberate: a role is a property of the account row, and a route table is a
// property of the binary, so a future edit that moves a route into a wider group would otherwise
// hand out account management silently. The check costs one comparison.
type Members struct {
	store *store.Store
}

// NewMembers wires the member handlers.
func NewMembers(st *store.Store) *Members {
	return &Members{store: st}
}

// MemberView is one row of the account list.
type MemberView struct {
	ID        string `json:"id"`
	Email     string `json:"email"`
	Name      string `json:"name"`
	Handle    string `json:"handle"`
	Role      string `json:"role"`
	Disabled  bool   `json:"disabled"`
	IsSelf    bool   `json:"isSelf"`
	CreatedAt string `json:"createdAt"`
	// LastLoginAt is empty when the account has never signed in.
	LastLoginAt string `json:"lastLoginAt"`
	// SessionCount is how many logins this account currently holds. An administrator looking at a
	// stale account wants to know whether anything is still using it, and that is one number.
	SessionCount int `json:"sessionCount"`
}

// viewMember renders one account.
func (h *Members) viewMember(user *models.User, selfID string, sessions map[string]int) MemberView {
	view := MemberView{
		ID:           user.ID,
		Email:        user.Email,
		Name:         displayName(user),
		Handle:       user.Handle,
		Role:         string(user.Role),
		Disabled:     user.Disabled,
		IsSelf:       user.ID == selfID,
		SessionCount: sessions[user.ID],
	}
	view.CreatedAt = user.CreatedAt.UTC().Format(time.RFC3339)
	if user.LastLoginAt != nil {
		view.LastLoginAt = user.LastLoginAt.UTC().Format(time.RFC3339)
	}
	return view
}

// sessionCounts reports how many live logins each account holds.
//
// One grouped query rather than one per row: the list is small, but a per-row query is the shape
// that stops being small.
func (h *Members) sessionCounts() (map[string]int, error) {
	var rows []struct {
		UserID string `gorm:"column:user_id"`
		N      int    `gorm:"column:n"`
	}
	err := h.store.DB().Model(&models.Session{}).
		Select("user_id, COUNT(*) AS n").
		Where("expires_at > ?", time.Now().UTC()).
		Group("user_id").
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	out := make(map[string]int, len(rows))
	for _, r := range rows {
		out[r.UserID] = r.N
	}
	return out, nil
}

// requireAdmin answers 403 unless the caller is an administrator.
func requireAdmin(c *gin.Context) (*models.User, bool) {
	user := middleware.CurrentUser(c)
	if user == nil {
		fail(c, http.StatusUnauthorized, "unauthorized", "Sign in first")
		return nil, false
	}
	if user.Role != models.RoleAdmin {
		fail(c, http.StatusForbidden, "forbidden", "Administrator only")
		return nil, false
	}
	return user, true
}

// List answers GET /api/v1/members.
func (h *Members) List(c *gin.Context) {
	user, ok := requireAdmin(c)
	if !ok {
		return
	}

	users, err := h.store.ListUsers()
	if err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not load accounts")
		return
	}
	sessions, err := h.sessionCounts()
	if err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not load logins")
		return
	}

	out := make([]MemberView, 0, len(users))
	for i := range users {
		out = append(out, h.viewMember(&users[i], user.ID, sessions))
	}
	c.JSON(http.StatusOK, gin.H{"items": out})
}

// CreateMemberRequest is the body of POST /api/v1/members.
type CreateMemberRequest struct {
	Email    string `json:"email" binding:"required"`
	Password string `json:"password" binding:"required"`
	Name     string `json:"name"`
	Role     string `json:"role"`
}

// Create answers POST /api/v1/members: an administrator makes an account that can sign in now.
//
// The password is required. An account with no password is one nobody can use, and the token that
// would have let its holder set one is the invitation flow this instance does not have — an
// administrator who wants a second login can simply type the password they want it to have.
func (h *Members) Create(c *gin.Context) {
	admin, ok := requireAdmin(c)
	if !ok {
		return
	}

	var req CreateMemberRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "bad_request", "An email address and a password are required")
		return
	}

	email := strings.ToLower(strings.TrimSpace(req.Email))
	if !strings.Contains(email, "@") {
		fail(c, http.StatusBadRequest, "bad_request", "Enter a valid email address")
		return
	}
	// The placeholder address belongs to the first-boot account until enrolment replaces it.
	// Allowing it here would collide on the unique index and surface as an opaque 500.
	if email == models.DefaultAdminEmail {
		fail(c, http.StatusBadRequest, "bad_request", "Choose an address other than the placeholder one")
		return
	}

	role := models.RoleUser
	if req.Role != "" {
		parsed, err := parseRole(req.Role)
		if err != nil {
			fail(c, http.StatusBadRequest, "bad_request", err.Error())
			return
		}
		role = parsed
	}

	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		fail(c, http.StatusBadRequest, "bad_request", err.Error())
		return
	}

	taken, err := h.store.EmailTaken(email, "")
	if err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not check the address")
		return
	}
	if taken {
		fail(c, http.StatusConflict, "email_taken", "That email is already in use")
		return
	}

	handle, err := uniqueHandle(h.store, email, "")
	if err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not allocate a handle")
		return
	}

	member := &models.User{
		ID:           newID(),
		Email:        email,
		PasswordHash: hash,
		Name:         req.Name,
		Handle:       handle,
		Role:         role,
	}
	if err := h.store.CreateUser(member); err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not create the account")
		return
	}

	log.Printf("members: %s created %s (%s, role %s)", admin.ID, member.ID, member.Email, member.Role)

	sessions, _ := h.sessionCounts()
	c.JSON(http.StatusOK, gin.H{"member": h.viewMember(member, admin.ID, sessions)})
}

// parseRole validates a role name.
func parseRole(raw string) (models.Role, error) {
	switch models.Role(strings.ToLower(strings.TrimSpace(raw))) {
	case models.RoleAdmin:
		return models.RoleAdmin, nil
	case models.RoleUser:
		return models.RoleUser, nil
	default:
		return "", errors.New("Role must be admin or user")
	}
}

// UpdateMemberRequest is the body of PATCH /api/v1/members/:id.
type UpdateMemberRequest struct {
	Role     string `json:"role"`
	Disabled *bool  `json:"disabled"`
}

// Update answers PATCH /api/v1/members/:id: change a role, or turn an account on or off.
//
// The guards are the point of this handler. Each of them protects a state the instance cannot be
// argued out of afterwards: no administrator left who can sign in, or an administrator who took
// their own access away by accident.
func (h *Members) Update(c *gin.Context) {
	admin, ok := requireAdmin(c)
	if !ok {
		return
	}

	target, err := h.store.UserByID(c.Param("id"))
	if err != nil {
		fail(c, http.StatusNotFound, "not_found", "No such account")
		return
	}

	var req UpdateMemberRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "bad_request", "Malformed request")
		return
	}

	self := target.ID == admin.ID
	changed := false

	if req.Role != "" {
		role, err := parseRole(req.Role)
		if err != nil {
			fail(c, http.StatusBadRequest, "bad_request", err.Error())
			return
		}
		if role != target.Role {
			if self {
				fail(c, http.StatusBadRequest, "bad_request", "You cannot change your own role")
				return
			}
			if target.Role == models.RoleAdmin {
				if err := h.requireAnotherAdmin(target.ID); err != nil {
					fail(c, http.StatusBadRequest, "bad_request", err.Error())
					return
				}
			}
			target.Role = role
			changed = true
		}
	}

	if req.Disabled != nil && *req.Disabled != target.Disabled {
		if self && *req.Disabled {
			fail(c, http.StatusBadRequest, "bad_request", "You cannot disable your own account")
			return
		}
		if *req.Disabled && target.Role == models.RoleAdmin {
			if err := h.requireAnotherAdmin(target.ID); err != nil {
				fail(c, http.StatusBadRequest, "bad_request", err.Error())
				return
			}
		}
		target.Disabled = *req.Disabled
		changed = true
	}

	if !changed {
		sessions, _ := h.sessionCounts()
		c.JSON(http.StatusOK, gin.H{"member": h.viewMember(target, admin.ID, sessions)})
		return
	}

	if err := h.store.SaveUser(target); err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not save the account")
		return
	}

	// A disabled account loses every way back in. The sessions go now rather than at their expiry,
	// so "disabled" means disabled on the next request rather than in thirty days.
	if target.Disabled {
		if err := h.store.DeleteUserSessions(target.ID); err != nil {
			log.Printf("members: could not drop sessions for %s: %v", target.ID, err)
		}
	}

	log.Printf("members: %s updated %s (role %s, disabled %t)", admin.ID, target.ID, target.Role, target.Disabled)

	sessions, _ := h.sessionCounts()
	c.JSON(http.StatusOK, gin.H{"member": h.viewMember(target, admin.ID, sessions)})
}

// requireAnotherAdmin refuses an operation that would leave nobody able to administer the instance.
//
// "Another" means a different account that could actually sign in: an administrator row with no
// password is not a fallback, and neither is a disabled one.
func (h *Members) requireAnotherAdmin(excludingID string) error {
	n, err := h.store.CountLoginableAdmins(excludingID)
	if err != nil {
		return errors.New("Could not check the remaining administrators")
	}
	if n == 0 {
		return errors.New("This instance needs at least one administrator who can sign in")
	}
	return nil
}

// ResetPassword answers POST /api/v1/members/:id/password.
//
// This is the recovery path on an instance with no mail server: the administrator sets a new
// password and tells the holder what it is. The account's sessions are dropped, so whoever was
// signed in with the old password is signed out at the same time — a reset that left the old logins
// alive would not be a reset.
func (h *Members) ResetPassword(c *gin.Context) {
	admin, ok := requireAdmin(c)
	if !ok {
		return
	}

	target, err := h.store.UserByID(c.Param("id"))
	if err != nil {
		fail(c, http.StatusNotFound, "not_found", "No such account")
		return
	}

	var req ResetPasswordRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "bad_request", "A new password is required")
		return
	}

	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		fail(c, http.StatusBadRequest, "bad_request", err.Error())
		return
	}

	target.PasswordHash = hash
	if err := h.store.SaveUser(target); err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not save the password")
		return
	}

	// The caller's own login survives: an administrator changing their own password from here
	// should not be thrown back to the sign-in screen mid-session.
	if target.ID != admin.ID {
		if err := h.store.DeleteUserSessions(target.ID); err != nil {
			log.Printf("members: could not drop sessions for %s: %v", target.ID, err)
		}
	}

	log.Printf("members: %s reset the password of %s", admin.ID, target.ID)

	sessions, _ := h.sessionCounts()
	c.JSON(http.StatusOK, gin.H{"member": h.viewMember(target, admin.ID, sessions)})
}

// Delete answers DELETE /api/v1/members/:id.
//
// Feeds and entries are left alone: they are shared, and a feed this account followed may still
// have other subscribers. What is left behind is a feed nobody subscribes to, which the scheduler
// already skips; `hark prune-feeds` reclaims the disk.
func (h *Members) Delete(c *gin.Context) {
	admin, ok := requireAdmin(c)
	if !ok {
		return
	}

	target, err := h.store.UserByID(c.Param("id"))
	if err != nil {
		fail(c, http.StatusNotFound, "not_found", "No such account")
		return
	}
	if target.ID == admin.ID {
		fail(c, http.StatusBadRequest, "bad_request", "You cannot delete your own account")
		return
	}
	if target.Role == models.RoleAdmin {
		if err := h.requireAnotherAdmin(target.ID); err != nil {
			fail(c, http.StatusBadRequest, "bad_request", err.Error())
			return
		}
	}

	removed, err := h.store.DeleteUser(target.ID)
	if err != nil {
		log.Printf("members: could not delete %s: %v", target.ID, err)
		fail(c, http.StatusInternalServerError, "db_error", "Could not delete the account")
		return
	}

	log.Printf("members: %s deleted %s (%d subscriptions dropped)", admin.ID, target.ID, removed)
	c.JSON(http.StatusOK, gin.H{"removedSubscriptions": removed})
}
