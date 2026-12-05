package handlers

import (
	"log"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/hark/hark/internal/auth"
	"github.com/hark/hark/internal/middleware"
	"github.com/hark/hark/internal/store"
)

// Sessions is the "where am I signed in" surface.
//
// It answers a question the instance could not answer before: the sessions table has always stored
// the user agent, the address and the times, but nothing read them back, so a reader who signed in
// on a phone once had no way to see that login, let alone end it.
//
// Scope is deliberately one account. There is no administrator view of other people's logins: the
// administrator's job is running the instance, not watching where its members read from.
type Sessions struct {
	store *store.Store
}

// NewSessions wires the session handlers.
func NewSessions(st *store.Store) *Sessions {
	return &Sessions{store: st}
}

// SessionView is one login as the security pane renders it.
type SessionView struct {
	ID        string `json:"id"`
	Current   bool   `json:"current"`
	UserAgent string `json:"userAgent"`
	IP        string `json:"ip"`
	CreatedAt string `json:"createdAt"`
	ExpiresAt string `json:"expiresAt"`
}

// List answers GET /api/v1/sessions with the caller's own live logins.
//
// A row written before the ID column existed has no handle, so it cannot be revoked one by one. It
// is still listed — hiding it would make the list lie about how many logins are open — with an
// empty id, which the client renders without a revoke button.
func (h *Sessions) List(c *gin.Context) {
	user := middleware.CurrentUser(c)
	if user == nil {
		fail(c, http.StatusUnauthorized, "unauthorized", "Sign in first")
		return
	}

	rows, err := h.store.ListSessions(user.ID)
	if err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not load sessions")
		return
	}

	// The cookie is the only thing that identifies "this" login, so the comparison happens here.
	current := ""
	if cookie, err := c.Cookie(middleware.SessionCookieName); err == nil && cookie != "" {
		current = auth.HashToken(cookie)
	}

	out := make([]SessionView, 0, len(rows))
	for i := range rows {
		row := &rows[i]
		out = append(out, SessionView{
			ID:        row.ID,
			Current:   current != "" && row.TokenHash == current,
			UserAgent: row.UserAgent,
			IP:        row.IP,
			CreatedAt: row.CreatedAt.UTC().Format(time.RFC3339),
			ExpiresAt: row.ExpiresAt.UTC().Format(time.RFC3339),
		})
	}
	c.JSON(http.StatusOK, gin.H{"items": out})
}

// Revoke answers DELETE /api/v1/sessions/:id, ending one of the caller's own logins.
func (h *Sessions) Revoke(c *gin.Context) {
	user := middleware.CurrentUser(c)
	if user == nil {
		fail(c, http.StatusUnauthorized, "unauthorized", "Sign in first")
		return
	}

	id := c.Param("id")
	if id == "" {
		fail(c, http.StatusBadRequest, "bad_request", "A session id is required")
		return
	}

	// The account id is part of the condition: an id taken from the URL alone would let any signed-in
	// account end any other account's login.
	removed, err := h.store.DeleteSessionByID(user.ID, id)
	if err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not end that login")
		return
	}
	if !removed {
		fail(c, http.StatusNotFound, "not_found", "No such login")
		return
	}

	log.Printf("sessions: %s revoked login %s", user.ID, id)
	c.JSON(http.StatusOK, gin.H{"code": 0})
}

// RevokeOthers answers DELETE /api/v1/sessions: end every login of the caller but this one.
//
// The current login survives so the reader stays where they are. Reading the cookie rather than
// taking an id from the body means a stale tab cannot ask the server to end the session that is
// actually in use.
func (h *Sessions) RevokeOthers(c *gin.Context) {
	user := middleware.CurrentUser(c)
	if user == nil {
		fail(c, http.StatusUnauthorized, "unauthorized", "Sign in first")
		return
	}

	cookie, err := c.Cookie(middleware.SessionCookieName)
	if err != nil || cookie == "" {
		fail(c, http.StatusBadRequest, "bad_request", "No session to keep")
		return
	}

	removed, err := h.store.DeleteOtherSessions(user.ID, auth.HashToken(cookie))
	if err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not end the other logins")
		return
	}

	log.Printf("sessions: %s revoked %d other logins", user.ID, removed)
	c.JSON(http.StatusOK, gin.H{"removed": removed})
}
