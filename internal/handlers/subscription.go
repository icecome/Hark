package handlers

import (
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/hark/hark/internal/fetch"
	"github.com/hark/hark/internal/middleware"
	"github.com/hark/hark/internal/models"
	"github.com/hark/hark/internal/store"
)

// Subscription serves the subscribe and manage surface.
//
// Subscribing is the one place where a request does real network work: it resolves the URL, proves
// it is a feed, creates the shared feed row and imports the back catalogue. That is deliberate —
// answering "subscribed" and failing on the next poll is a worse experience than waiting a second.
type Subscription struct {
	store   *store.Store
	fetcher *fetch.Service
}

// NewSubscription wires the subscription handlers.
func NewSubscription(st *store.Store, fetcher *fetch.Service) *Subscription {
	return &Subscription{store: st, fetcher: fetcher}
}

// SubscribeRequest is the body of POST /subscriptions.
//
// The client sends more than this (userId, type, listId); the extras are ignored rather than
// rejected, because an unknown field is not a reason to fail a subscribe.
type SubscribeRequest struct {
	URL              string `json:"url" binding:"required"`
	View             *int   `json:"view"`
	Category         string `json:"category"`
	Title            string `json:"title"`
	IsPrivate        bool   `json:"isPrivate"`
	HideFromTimeline bool   `json:"hideFromTimeline"`
	FeedID           string `json:"feedId"`
}

// Subscribe answers POST /subscriptions.
func (h *Subscription) Subscribe(c *gin.Context) {
	user := middleware.CurrentUser(c)

	var req SubscribeRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "A feed URL is required"})
		return
	}

	req.URL = strings.TrimSpace(req.URL)
	if req.View != nil && !validView(*req.View) {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "view must be 0..3"})
		return
	}
	if req.URL == "" && req.FeedID != "" {
		// Following an existing feed by id, which is what the discover page does.
		var existing models.Feed
		if err := h.store.DB().First(&existing, "id = ?", req.FeedID).Error; err != nil {
			c.JSON(http.StatusNotFound, gin.H{"code": 1404, "message": "No such feed"})
			return
		}
		req.URL = existing.URL
	}

	feedRow, err := h.fetcher.Subscribe(c.Request.Context(), req.URL)
	if err != nil {
		// The message from the fetch layer names the actual problem (HTML page, HTTP 500, wrong
		// scheme). Passing it through is more useful than a generic failure.
		c.JSON(http.StatusBadRequest, gin.H{
			"code":    1006,
			"message": humanFeedError(err),
		})
		return
	}

	// Already followed? Answer with the existing row so re-subscribing is harmless.
	//
	// Re-subscribing is also how a re-imported OPML applies a folder that changed since the first
	// import: the subscribe call is the only per-feed call the client makes, so the category and
	// title it carries are folded in here. Without this a reader who reorganised their folders in
	// the old reader sees the new structure ignored, and the count reads "imported 83" on a file
	// where nothing was imported at all.
	var existing models.Subscription
	findErr := h.store.DB().Where("user_id = ? AND feed_id = ?", user.ID, feedRow.ID).First(&existing).Error
	if findErr == nil {
		updates := map[string]any{}
		if category := strings.TrimSpace(req.Category); category != "" && category != existing.Category {
			updates["category"] = category
		}
		if title := strings.TrimSpace(req.Title); title != "" && title != existing.Title {
			updates["title"] = title
		}
		if req.View != nil && *req.View != existing.View {
			updates["view"] = *req.View
		}
		if len(updates) > 0 {
			if err := h.store.DB().Model(&models.Subscription{}).
				Where("id = ?", existing.ID).
				Updates(updates).Error; err != nil {
				c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not update the subscription"})
				return
			}
			_ = h.store.DB().First(&existing, "id = ?", existing.ID).Error
		}
		c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{
			"feed":         NewFeedDTO(feedRow),
			"subscription": NewSubscriptionDTO(&existing, feedRow),
			// existing tells the client this URL was already followed, so an import can count
			// "already there" apart from "added".
			"existing": true,
		}})
		return
	}
	if !errors.Is(findErr, gorm.ErrRecordNotFound) {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not check the subscription"})
		return
	}

	view := 0
	if req.View != nil {
		view = *req.View
	}
	sub := &models.Subscription{
		ID:               newID(),
		UserID:           user.ID,
		FeedID:           feedRow.ID,
		View:             view,
		Category:         strings.TrimSpace(req.Category),
		Title:            strings.TrimSpace(req.Title),
		IsPrivate:        req.IsPrivate,
		HideFromTimeline: req.HideFromTimeline,
	}
	if err := h.store.DB().Create(sub).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not save the subscription"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{
		"feed":         NewFeedDTO(feedRow),
		"subscription": NewSubscriptionDTO(sub, feedRow),
		"unread":       gin.H{feedRow.ID: h.countUnread(user.ID, feedRow.ID)},
	}})
}

// UpdateSubscription answers PATCH /subscriptions.
//
// The client sends the whole subscription with the changed fields; only the presentation fields are
// updatable here, since the feed itself belongs to everyone subscribed to it.
type UpdateSubscriptionRequest struct {
	FeedID           string  `json:"feedId"`
	View             *int    `json:"view"`
	Category         *string `json:"category"`
	Title            *string `json:"title"`
	IsPrivate        *bool   `json:"isPrivate"`
	HideFromTimeline *bool   `json:"hideFromTimeline"`
}

// Update answers PATCH /subscriptions.
func (h *Subscription) Update(c *gin.Context) {
	user := middleware.CurrentUser(c)

	var req UpdateSubscriptionRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "Malformed request"})
		return
	}
	if req.View != nil && !validView(*req.View) {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "view must be 0..3"})
		return
	}

	var sub models.Subscription
	q := h.store.DB().Where("user_id = ?", user.ID)
	if req.FeedID != "" {
		q = q.Where("feed_id = ?", req.FeedID)
	}
	if req.FeedID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "feedId is required"})
		return
	}
	if err := q.First(&sub).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"code": 1404, "message": "You are not subscribed to that feed"})
		return
	}

	updates := map[string]any{}
	if req.View != nil {
		updates["view"] = *req.View
	}
	if req.Category != nil {
		updates["category"] = strings.TrimSpace(*req.Category)
	}
	if req.Title != nil {
		updates["title"] = strings.TrimSpace(*req.Title)
	}
	if req.IsPrivate != nil {
		updates["is_private"] = *req.IsPrivate
	}
	if req.HideFromTimeline != nil {
		updates["hide_from_timeline"] = *req.HideFromTimeline
	}
	if len(updates) == 0 {
		c.JSON(http.StatusOK, gin.H{"code": 0, "data": nil})
		return
	}

	updates["updated_at"] = time.Now().UTC()
	if err := h.store.DB().Model(&models.Subscription{}).
		Where("user_id = ? AND feed_id = ?", user.ID, req.FeedID).
		Updates(updates).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not save the subscription"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": nil})
}

// Unsubscribe answers DELETE /subscriptions/:feedId.
//
// The feed row stays: other users may follow it, and keeping it preserves the entries so
// re-subscribing does not re-download the back catalogue.
func (h *Subscription) Unsubscribe(c *gin.Context) {
	user := middleware.CurrentUser(c)
	feedID := c.Param("feedId")
	if feedID == "" {
		var req struct {
			FeedID string `json:"feedId"`
		}
		_ = c.ShouldBindJSON(&req)
		feedID = req.FeedID
	}
	if feedID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "feedId is required"})
		return
	}

	res := h.store.DB().Where("user_id = ? AND feed_id = ?", user.ID, feedID).Delete(&models.Subscription{})
	if res.Error != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not remove the subscription"})
		return
	}
	if res.RowsAffected == 0 {
		c.JSON(http.StatusNotFound, gin.H{"code": 1404, "message": "You are not subscribed to that feed"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": nil})
}

// Feed answers GET /feeds?id=... or ?url=...
//
// This is what the add-feed dialog calls to preview a URL before subscribing, and what the entry
// list calls to render a feed header. It resolves and fetches on a miss, so pasting a new URL into
// the dialog shows its title and latest entries immediately.
func (h *Subscription) Feed(c *gin.Context) {
	id := c.Query("id")
	rawURL := c.Query("url")

	if id == "" && rawURL == "" {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "Provide id or url"})
		return
	}

	user := middleware.CurrentUser(c)

	var feedRow models.Feed
	var err error
	if id != "" {
		// A preview by id is a header lookup for a feed the caller already follows. Answering for
		// any id would let one account read another account's private subscription.
		err = h.store.DB().Table("feeds").
			Joins("JOIN subscriptions ON subscriptions.feed_id = feeds.id AND subscriptions.user_id = ?", user.ID).
			Where("feeds.id = ?", id).
			Select("feeds.*").
			Scan(&feedRow).Error
		if err == nil && feedRow.ID == "" {
			err = gorm.ErrRecordNotFound
		}
	} else {
		err = h.store.DB().Where("url = ?", strings.TrimSpace(rawURL)).First(&feedRow).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			// Preview of a feed nobody follows yet: resolve it now so the dialog can show a title.
			feedRowPtr, subErr := h.fetcher.Subscribe(c.Request.Context(), rawURL)
			if subErr != nil {
				c.JSON(http.StatusBadRequest, gin.H{"code": 1006, "message": humanFeedError(subErr)})
				return
			}
			feedRow = *feedRowPtr
			err = nil
		}
	}
	if errors.Is(err, gorm.ErrRecordNotFound) {
		c.JSON(http.StatusNotFound, gin.H{"code": 1404, "message": "No such feed"})
		return
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not load the feed"})
		return
	}

	entries := h.latestEntries(user.ID, feedRow.ID, 10, false)

	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{
		"feed":    NewFeedDTO(&feedRow),
		"entries": entries,
		"analytics": gin.H{
			"updatesPerWeek":         0,
			"subscriptionCount":      h.subscriberCount(feedRow.ID),
			"latestEntryPublishedAt": firstPublished(entries),
		},
	}})
}

// Refresh answers POST /feeds/refresh, polling one feed immediately.
func (h *Subscription) Refresh(c *gin.Context) {
	var req struct {
		ID string `json:"id"`
	}
	_ = c.ShouldBindJSON(&req)

	user := middleware.CurrentUser(c)

	var feedRow models.Feed
	err := h.store.DB().Table("feeds").
		Joins("JOIN subscriptions ON subscriptions.feed_id = feeds.id AND subscriptions.user_id = ?", user.ID).
		Where("feeds.id = ?", req.ID).
		Select("feeds.*").
		Scan(&feedRow).Error
	if err != nil || feedRow.ID == "" {
		c.JSON(http.StatusNotFound, gin.H{"code": 1404, "message": "No such feed"})
		return
	}

	added, err := h.fetcher.Poll(c.Request.Context(), &feedRow)
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"code": 1502, "message": humanFeedError(err)})
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{"added": added}})
}

// RefreshMine lives on APIServer; see api_v1.go.

// ------------------------------------------------------------------ helpers

// countUnread counts one user's unread entries in one feed.
func (h *Subscription) countUnread(userID, feedID string) int {
	var n int64
	h.store.DB().Table("entries").
		Where("feed_id = ?", feedID).
		Where("NOT EXISTS (SELECT 1 FROM entry_reads r WHERE r.entry_id = entries.id AND r.user_id = ?)", userID).
		Count(&n)
	return int(n)
}

// subscriberCount reports how many users follow a feed, for the preview card.
func (h *Subscription) subscriberCount(feedID string) int {
	var n int64
	h.store.DB().Model(&models.Subscription{}).Where("feed_id = ?", feedID).Count(&n)
	return int(n)
}

// latestEntries reads a feed's newest entries for the preview dialog.
func (h *Subscription) latestEntries(userID, feedID string, limit int, withContent bool) []EntryWithFeedDTO {
	var rows []models.Entry
	if err := h.store.DB().Where("feed_id = ?", feedID).
		Order("published_at DESC").Limit(limit).Find(&rows).Error; err != nil {
		return []EntryWithFeedDTO{}
	}
	var feedRow models.Feed
	h.store.DB().First(&feedRow, "id = ?", feedID)

	out := make([]EntryWithFeedDTO, 0, len(rows))
	for i := range rows {
		out = append(out, NewEntryWithFeedDTO(&rows[i], &feedRow, false, 0, nil, withContent))
	}
	return out
}

func firstPublished(entries []EntryWithFeedDTO) any {
	if len(entries) == 0 {
		return nil
	}
	return entries[0].Entries.PublishedAt
}

// humanFeedError turns a wrapped error into something a reader can act on.
//
// The wrapping prefix ("the feed could not be loaded: ...") is noise in a dialog, so it is stripped
// and the inner reason is kept.
func humanFeedError(err error) string {
	msg := err.Error()
	for _, prefix := range []string{
		fetch.ErrFeedUnavailable.Error() + ": ",
		fetch.ErrAlreadySubscribed.Error() + ": ",
	} {
		msg = strings.TrimPrefix(msg, prefix)
	}
	return msg
}

// validView reports whether a view value is one the UI can show.
//
// The set is Folo's own four tabs (0 articles, 1 social, 2 picture, 3 video). A stored value outside
// it would be a subscription the sidebar has no row for, and the reader could reach it only through
// the aggregated timeline - so it is refused at the edge rather than written and hidden.
func validView(view int) bool {
	return view >= 0 && view <= 3
}
