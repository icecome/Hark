package handlers

import (
	"encoding/json"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/hark/hark/internal/middleware"
	"github.com/hark/hark/internal/models"
)

// Preferences is the reader's own configuration.
//
// The Folo-shaped /settings endpoint returns empty tabs because the hosted product's settings live
// in a service this instance does not run. These are the preferences this instance can actually
// honour, so they get their own contract and their own row rather than pretending to fill in
// fields nobody reads.
type Preferences struct {
	// HideReadFeeds drops a subscription from the sidebar once it has no unread articles. Only
	// meaningful while the reader is looking at unread; the server stores the choice, the client
	// applies it, because the sidebar is built from a client-side join.
	HideReadFeeds bool `json:"hideReadFeeds"`
	// HidePrivate keeps private subscriptions out of the all-feeds timeline. A private
	// subscription is still readable from its own row — this only stops it leaking into the
	// aggregated view.
	HidePrivate bool `json:"hidePrivate"`
	// GroupFeedsBySite folds subscriptions that share a site into one sidebar entry. It only
	// applies to subscriptions with no folder: a folder is structure the reader built by hand, so
	// it stays the top level either way. Stored for the client to apply; the server has no opinion
	// about how a list is drawn.
	GroupFeedsBySite bool `json:"groupFeedsBySite"`
}

// DefaultPreferences is what a new account starts with. Hiding read feeds is on by default
// because an unread-focused sidebar is the point of a reader; hiding private feeds is off because
// silently dropping a subscription is the kind of surprise a reader blames on a bug. Grouping by
// site is off because it rewrites the shape of the tree the reader just built; a preference that
// changes how rows are nested is one the reader should turn on deliberately.
func DefaultPreferences() Preferences {
	return Preferences{
		HideReadFeeds:    true,
		HidePrivate:      false,
		GroupFeedsBySite: false,
	}
}

const preferencesTab = "general"

// GetPreferences answers GET /api/v1/preferences.
//
// A missing row is not an error: it means the reader has never changed anything, and the defaults
// are the correct answer.
func (h *APIServer) GetPreferences(c *gin.Context) {
	user := middleware.CurrentUser(c)

	var row models.Setting
	err := h.db.First(&row, "user_id = ? AND tab = ?", user.ID, preferencesTab).Error
	if err != nil {
		c.JSON(http.StatusOK, DefaultPreferences())
		return
	}

	prefs := DefaultPreferences()
	if row.Payload != "" {
		// A payload written by an older build may be missing keys or hold a stale shape. Decoding
		// over the defaults keeps every field valid without a migration.
		_ = json.Unmarshal([]byte(row.Payload), &prefs)
	}
	c.JSON(http.StatusOK, prefs)
}

// UpdatePreferences answers PATCH /api/v1/preferences.
//
// Pointer fields, so "not sent" and "set to false" stay distinguishable: a client that only
// toggles one switch must not silently reset the others to their zero value.
type updatePreferencesRequest struct {
	HideReadFeeds    *bool `json:"hideReadFeeds"`
	HidePrivate      *bool `json:"hidePrivate"`
	GroupFeedsBySite *bool `json:"groupFeedsBySite"`
}

func (h *APIServer) UpdatePreferences(c *gin.Context) {
	user := middleware.CurrentUser(c)

	var req updatePreferencesRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "invalid_body", "The preference body could not be read")
		return
	}

	prefs := DefaultPreferences()
	var row models.Setting
	if err := h.db.First(&row, "user_id = ? AND tab = ?", user.ID, preferencesTab).Error; err == nil && row.Payload != "" {
		_ = json.Unmarshal([]byte(row.Payload), &prefs)
	}

	if req.HideReadFeeds != nil {
		prefs.HideReadFeeds = *req.HideReadFeeds
	}
	if req.HidePrivate != nil {
		prefs.HidePrivate = *req.HidePrivate
	}
	if req.GroupFeedsBySite != nil {
		prefs.GroupFeedsBySite = *req.GroupFeedsBySite
	}

	payload, err := json.Marshal(prefs)
	if err != nil {
		fail(c, http.StatusInternalServerError, "encode_error", "Could not store the preferences")
		return
	}

	row.UserID = user.ID
	row.Tab = preferencesTab
	row.Payload = string(payload)
	row.UpdatedAt = time.Now().UTC()
	if err := h.db.Save(&row).Error; err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not store the preferences")
		return
	}

	c.JSON(http.StatusOK, prefs)
}
