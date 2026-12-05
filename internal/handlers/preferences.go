package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/hark/hark/internal/middleware"
	"github.com/hark/hark/internal/models"
)

// Preferences is the reader's own configuration.
//
// The Folo-shaped /settings endpoint returns empty tabs because the hosted product's settings live
// in a service this instance does not run. These are the preferences this instance can actually
// honour, so they get their own contract and their own row rather than pretending to fill in
// fields nobody reads.
//
// The set is split in two by what it decides: the first three govern the shape of the sidebar, the
// rest are the defaults the window opens with. Both halves are stored on the server for the same
// reason — they describe the account's habits, not the device's, so they should follow the reader
// to another machine.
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
	// DefaultView is the view tab the reader lands on, using the same numbers as a subscription:
	// 0 articles, 1 social, 2 pictures, 3 videos, and AllViews for no filter.
	//
	// It is a default, not a lock: the view row in the sidebar still switches it for the session.
	// Storing it stops a reader who only ever reads videos from starting on articles every morning.
	DefaultView int `json:"defaultView"`
	// DefaultUnreadOnly opens the list filtered to unread. The header's dot button still toggles
	// it; this only decides where it starts.
	DefaultUnreadOnly bool `json:"defaultUnreadOnly"`
	// PageSize is how many articles one page holds. The server accepts only the lengths the
	// interface offers (see pageSizes) and defaults to 30; anything else is a 400 rather than a
	// silently clamped value, because a stored length no menu shows is a page the reader cannot
	// explain.
	PageSize int `json:"pageSize"`
	// NewFeedView is the view tab a new subscription is filed under before the reader touches the
	// add sheet. Same numbering as DefaultView.
	NewFeedView int `json:"newFeedView"`
	// MarkReadOnOpen marks an article read when it is opened. Off means read state is only ever set
	// by an explicit action, which is what a reader who treats the list as a to-do queue wants.
	MarkReadOnOpen bool `json:"markReadOnOpen"`
}

// AllViews is the "no view filter" value the client sends for the aggregate timelines.
const AllViews = -1

// pageSizes are the page lengths the interface offers, and therefore the only values the server
// accepts. A free integer here would let a client ask for 5000 rows per request.
var pageSizes = []int{30, 50, 100}

// DefaultPreferences is what a new account starts with. Hiding read feeds is on by default
// because an unread-focused sidebar is the point of a reader; hiding private feeds is off because
// silently dropping a subscription is the kind of surprise a reader blames on a bug. Grouping by
// site is off because it rewrites the shape of the tree the reader just built; a preference that
// changes how rows are nested is one the reader should turn on deliberately.
//
// The defaults of the window state all describe "no filter": every view, both read states, the
// smallest page. A default that hid something would make the first screen look empty for a reader
// who has not learned which switch did it.
func DefaultPreferences() Preferences {
	return Preferences{
		HideReadFeeds:     true,
		HidePrivate:       false,
		GroupFeedsBySite:  false,
		DefaultView:       AllViews,
		DefaultUnreadOnly: false,
		PageSize:          30,
		NewFeedView:       0,
		MarkReadOnOpen:    true,
	}
}

// validViewFilter reports whether a view number is one the client can render for a filter: no
// filter at all, or one of the four tabs `validView` already accepts. The subscription-side check
// stays narrower on purpose — a subscription filed under "all views" would have no row in any tab.
func validViewFilter(view int) bool {
	return view == AllViews || validView(view)
}

// validPageSize reports whether a page length is one of the offered ones.
func validPageSize(size int) bool {
	for _, allowed := range pageSizes {
		if size == allowed {
			return true
		}
	}
	return false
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
	if errors.Is(err, gorm.ErrRecordNotFound) {
		// No row is the normal state of an account that never changed anything.
		c.JSON(http.StatusOK, DefaultPreferences())
		return
	}
	if err != nil {
		// A locked or unreadable database is not "no preferences": answering defaults would look
		// like the reader's settings had been reset, and the next save would make that true.
		fail(c, http.StatusInternalServerError, "db_error", "Could not load the preferences")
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

// updatePreferencesRequest mirrors Preferences with pointers, so "not sent" and "set to false"
// stay distinguishable: a client that only toggles one switch must not silently reset the others to
// their zero value.
type updatePreferencesRequest struct {
	HideReadFeeds     *bool `json:"hideReadFeeds"`
	HidePrivate       *bool `json:"hidePrivate"`
	GroupFeedsBySite  *bool `json:"groupFeedsBySite"`
	DefaultView       *int  `json:"defaultView"`
	DefaultUnreadOnly *bool `json:"defaultUnreadOnly"`
	PageSize          *int  `json:"pageSize"`
	NewFeedView       *int  `json:"newFeedView"`
	MarkReadOnOpen    *bool `json:"markReadOnOpen"`
}

func (h *APIServer) UpdatePreferences(c *gin.Context) {
	user := middleware.CurrentUser(c)

	var req updatePreferencesRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, http.StatusBadRequest, "invalid_body", "The preference body could not be read")
		return
	}

	// Validate before writing anything: a view no navigation surface reaches is worse than a 400,
	// because the row it files simply disappears from the sidebar.
	if req.DefaultView != nil && !validViewFilter(*req.DefaultView) {
		fail(c, http.StatusBadRequest, "invalid_view", "defaultView must be -1 or 0..3")
		return
	}
	if req.NewFeedView != nil && !validView(*req.NewFeedView) {
		fail(c, http.StatusBadRequest, "invalid_view", "newFeedView must be 0..3")
		return
	}
	if req.PageSize != nil && !validPageSize(*req.PageSize) {
		fail(c, http.StatusBadRequest, "invalid_page_size", "pageSize must be one of 30, 50, 100")
		return
	}

	// Read, modify and write inside one transaction.
	//
	// The pool is a single connection, so the window is narrow, but a PATCH that read the row, gave
	// the connection to another request and then wrote it back would silently drop that request's
	// change — the exact failure the pointer fields exist to prevent.
	prefs := DefaultPreferences()
	err := h.db.Transaction(func(tx *gorm.DB) error {
		var row models.Setting
		err := tx.First(&row, "user_id = ? AND tab = ?", user.ID, preferencesTab).Error
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if err == nil && row.Payload != "" {
			// A payload written by an older build may be missing keys or hold a stale shape.
			// Decoding over the defaults keeps every field valid without a migration.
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
		if req.DefaultView != nil {
			prefs.DefaultView = *req.DefaultView
		}
		if req.DefaultUnreadOnly != nil {
			prefs.DefaultUnreadOnly = *req.DefaultUnreadOnly
		}
		if req.PageSize != nil {
			prefs.PageSize = *req.PageSize
		}
		if req.NewFeedView != nil {
			prefs.NewFeedView = *req.NewFeedView
		}
		if req.MarkReadOnOpen != nil {
			prefs.MarkReadOnOpen = *req.MarkReadOnOpen
		}

		payload, err := json.Marshal(prefs)
		if err != nil {
			return err
		}
		row.UserID = user.ID
		row.Tab = preferencesTab
		row.Payload = string(payload)
		row.UpdatedAt = time.Now().UTC()
		return tx.Save(&row).Error
	})
	if err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not store the preferences")
		return
	}

	c.JSON(http.StatusOK, prefs)
}
