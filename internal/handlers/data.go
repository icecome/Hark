package handlers

import (
	"net/http"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/hark/hark/internal/middleware"
	"github.com/hark/hark/internal/models"
	"github.com/hark/hark/internal/store"
)

// Data serves the reading surface: subscriptions, entries, read marks, stars, lists, inboxes and
// settings.
//
// Every query is scoped by the signed-in user; `user_id` comes from the session and never from the
// request, so a crafted body cannot read another account's rows.
type Data struct {
	store *store.Store
}

// NewData wires the data handlers.
func NewData(st *store.Store) *Data {
	return &Data{store: st}
}

// Subscriptions answers GET /subscriptions as {code:0, data:[SubscriptionWithFeed]}.
func (h *Data) Subscriptions(c *gin.Context) {
	user := middleware.CurrentUser(c)

	var subs []models.Subscription
	if err := h.store.DB().Where("user_id = ?", user.ID).Order("created_at ASC").Find(&subs).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not load subscriptions"})
		return
	}

	// One query for every feed keeps this at two round trips regardless of subscription count.
	feedIDs := make([]string, 0, len(subs))
	for _, s := range subs {
		feedIDs = append(feedIDs, s.FeedID)
	}
	feeds := map[string]*models.Feed{}
	if len(feedIDs) > 0 {
		var rows []models.Feed
		if err := h.store.DB().Where("id IN ?", feedIDs).Find(&rows).Error; err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not load feeds"})
			return
		}
		for i := range rows {
			feeds[rows[i].ID] = &rows[i]
		}
	}

	out := make([]SubscriptionDTO, 0, len(subs))
	for i := range subs {
		out = append(out, NewSubscriptionDTO(&subs[i], feeds[subs[i].FeedID]))
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": out})
}

// EntryListRequest mirrors the SDK's EntryListRequest. Only the fields the client actually sends
// are read; the rest are accepted and ignored so an unknown parameter never fails a request.
type EntryListRequest struct {
	View            *int     `json:"view"`
	FeedID          string   `json:"feedId"`
	FeedIDList      []string `json:"feedIdList"`
	Read            *bool    `json:"read"`
	Limit           int      `json:"limit"`
	PublishedAfter  string   `json:"publishedAfter"`
	PublishedBefore string   `json:"publishedBefore"`
	SortOrder       string   `json:"sortOrder"`
	IsCollection    bool     `json:"isCollection"`
	WithContent     bool     `json:"withContent"`
	ExcludePrivate  bool     `json:"excludePrivate"`
}

// Entries answers POST /entries with the reader's timeline.
//
// The cursor is `publishedAt`, matching the client: it pages by sending the oldest timestamp it
// already has as `publishedAfter` and expects strictly older rows back.
func (h *Data) Entries(c *gin.Context) {
	user := middleware.CurrentUser(c)

	var req EntryListRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		// An empty body is legitimate: the first page has no parameters.
		req = EntryListRequest{}
	}

	limit := req.Limit
	if limit <= 0 || limit > 100 {
		limit = 20
	}

	q := h.store.DB().Table("entries").
		Joins("JOIN subscriptions ON subscriptions.feed_id = entries.feed_id AND subscriptions.user_id = ?", user.ID)

	// View -1 is "All", which means every view rather than a view numbered -1.
	//
	// Filtering on the raw value produced an empty timeline for the All tab: subscriptions are
	// stored with view 0..3, so `view = -1` matched nothing, and clicking a feed in All showed
	// "no content" while the same feed worked in its own view.
	if req.View != nil && *req.View >= 0 {
		q = q.Where("subscriptions.view = ?", *req.View)
	}
	if req.FeedID != "" {
		q = q.Where("entries.feed_id = ?", req.FeedID)
	}
	if len(req.FeedIDList) > 0 {
		q = q.Where("entries.feed_id IN ?", req.FeedIDList)
	}
	if req.ExcludePrivate {
		q = q.Where("subscriptions.is_private = ?", false)
	}

	if req.IsCollection {
		q = q.Joins("JOIN collections ON collections.entry_id = entries.id AND collections.user_id = ?", user.ID)
	} else if req.Read != nil {
		// `read: false` means unread only. Doing it as a NOT EXISTS keeps the shared entry table
		// untouched and indexes entry_reads directly.
		if *req.Read {
			q = q.Where("EXISTS (SELECT 1 FROM entry_reads r WHERE r.entry_id = entries.id AND r.user_id = ?)", user.ID)
		} else {
			q = q.Where("NOT EXISTS (SELECT 1 FROM entry_reads r WHERE r.entry_id = entries.id AND r.user_id = ?)", user.ID)
		}
	}

	if req.PublishedBefore != "" {
		if t, err := parseCursor(req.PublishedBefore); err == nil {
			q = q.Where("entries.published_at < ?", t)
		}
	}
	if req.PublishedAfter != "" {
		if t, err := parseCursor(req.PublishedAfter); err == nil {
			// Ascending paging reads forward from the cursor.
			if req.SortOrder == "asc" {
				q = q.Where("entries.published_at > ?", t)
			} else {
				q = q.Where("entries.published_at < ?", t)
			}
		}
	}

	order := "entries.published_at DESC"
	if req.SortOrder == "asc" {
		order = "entries.published_at ASC"
	}

	var rows []struct {
		models.Entry
		SubView int `gorm:"column:sub_view"`
	}
	err := q.Select("entries.*, subscriptions.view AS sub_view").
		Order(order).
		Limit(limit).
		Scan(&rows).Error
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not load entries"})
		return
	}

	if len(rows) == 0 {
		c.JSON(http.StatusOK, gin.H{"code": 0, "data": []EntryWithFeedDTO{}})
		return
	}

	// Read marks and stars for this page, in two queries rather than two per entry.
	entryIDs := make([]string, 0, len(rows))
	feedIDs := make([]string, 0, len(rows))
	for i := range rows {
		entryIDs = append(entryIDs, rows[i].ID)
		feedIDs = append(feedIDs, rows[i].FeedID)
	}

	readSet := map[string]bool{}
	var reads []models.EntryRead
	if err := h.store.DB().Where("user_id = ? AND entry_id IN ?", user.ID, entryIDs).Find(&reads).Error; err == nil {
		for _, r := range reads {
			readSet[r.EntryID] = true
		}
	}

	starSet := map[string]time.Time{}
	var stars []models.Collection
	if err := h.store.DB().Where("user_id = ? AND entry_id IN ?", user.ID, entryIDs).Find(&stars).Error; err == nil {
		for _, s := range stars {
			starSet[s.EntryID] = s.CreatedAt
		}
	}

	feeds := map[string]*models.Feed{}
	var feedRows []models.Feed
	if err := h.store.DB().Where("id IN ?", feedIDs).Find(&feedRows).Error; err == nil {
		for i := range feedRows {
			feeds[feedRows[i].ID] = &feedRows[i]
		}
	}

	out := make([]EntryWithFeedDTO, 0, len(rows))
	for i := range rows {
		row := &rows[i]
		var starred *time.Time
		if at, ok := starSet[row.ID]; ok {
			starred = &at
		}
		out = append(out, NewEntryWithFeedDTO(&row.Entry, feeds[row.FeedID], readSet[row.ID], row.SubView, starred, req.WithContent))
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": out})
}

// ReadStatus answers GET /reads as {code:0, data:{feedId: unreadCount}, lastSyncId}.
//
// The counts are per feed because the sidebar shows a badge on each subscription. `lastSyncId` is
// always 0: the client's incremental sync engine probes /sync/* first and, finding nothing, falls
// back to full refetches, so this number is never used as a cursor.
func (h *Data) ReadStatus(c *gin.Context) {
	user := middleware.CurrentUser(c)

	var rows []struct {
		FeedID string `gorm:"column:feed_id"`
		Count  int    `gorm:"column:count"`
	}
	err := h.store.DB().Raw(`
		SELECT s.feed_id AS feed_id, COUNT(e.id) AS count
		FROM subscriptions s
		JOIN entries e ON e.feed_id = s.feed_id
		WHERE s.user_id = ?
		  AND NOT EXISTS (
		    SELECT 1 FROM entry_reads r WHERE r.entry_id = e.id AND r.user_id = s.user_id
		  )
		GROUP BY s.feed_id
	`, user.ID).Scan(&rows).Error
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not count unread entries"})
		return
	}

	counts := make(map[string]int, len(rows))
	for _, r := range rows {
		counts[r.FeedID] = r.Count
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": counts, "lastSyncId": 0})
}

// ReadTotal answers GET /reads/total-count.
func (h *Data) ReadTotal(c *gin.Context) {
	user := middleware.CurrentUser(c)

	var total int
	err := h.store.DB().Raw(`
		SELECT COUNT(e.id)
		FROM subscriptions s
		JOIN entries e ON e.feed_id = s.feed_id
		WHERE s.user_id = ?
		  AND NOT EXISTS (
		    SELECT 1 FROM entry_reads r WHERE r.entry_id = e.id AND r.user_id = s.user_id
		  )
	`, user.ID).Scan(&total).Error
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not count unread entries"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": total})
}

// MarkReadRequest is the body of POST /reads.
type MarkReadRequest struct {
	EntryIDs []string `json:"entryIds"`
	FeedID   string   `json:"feedId"`
	Read     *bool    `json:"read"`
	// Everything below is sent by some client screens and ignored here.
	IsArchived  *bool    `json:"isArchived"`
	View        *int     `json:"view"`
	UnreadOnly  *bool    `json:"unreadOnly"`
	EntryIDList []string `json:"entryIdList"`
}

// MarkRead answers POST /reads: mark entries read or unread.
func (h *Data) MarkRead(c *gin.Context) {
	user := middleware.CurrentUser(c)

	var req MarkReadRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "Malformed request"})
		return
	}

	read := true
	if req.Read != nil {
		read = *req.Read
	}

	ids := append([]string{}, req.EntryIDs...)
	ids = append(ids, req.EntryIDList...)

	// A feed-wide mark arrives as feedId with no entry ids; expand it first.
	if len(ids) == 0 && req.FeedID != "" {
		q := h.store.DB().Model(&models.Entry{}).Where("feed_id = ?", req.FeedID)
		if !read {
			// Only unread rows need touching when undoing a read.
			q = q.Where("NOT EXISTS (SELECT 1 FROM entry_reads r WHERE r.entry_id = entries.id AND r.user_id = ?)", user.ID)
		}
		var all []string
		if err := q.Pluck("id", &all).Error; err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not load entries"})
			return
		}
		ids = all
	}

	if len(ids) > 0 {
		if err := h.applyRead(user.ID, ids, read); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not save read state"})
			return
		}
	}

	c.JSON(http.StatusOK, gin.H{"code": 0, "data": nil})
}

// applyRead writes or removes read marks, in chunks.
//
// "Mark this whole feed read" can hand this function every id in a source with thousands of
// articles, and SQLite caps the number of bound parameters in one statement: a single IN list
// fails with "too many SQL variables". Re-reading an entry the reader already finished is routine
// (opening a page twice, a retried request), so duplicates are dropped by the database rather than
// by a pre-check that would race with a concurrent mark.
func (h *Data) applyRead(userID string, entryIDs []string, read bool) error {
	const chunk = 400
	for start := 0; start < len(entryIDs); start += chunk {
		end := start + chunk
		if end > len(entryIDs) {
			end = len(entryIDs)
		}
		part := entryIDs[start:end]

		err := h.store.DB().Transaction(func(tx *gorm.DB) error {
			if !read {
				return tx.Where("user_id = ? AND entry_id IN ?", userID, part).
					Delete(&models.EntryRead{}).Error
			}
			now := time.Now().UTC()
			rows := make([]models.EntryRead, 0, len(part))
			for _, id := range part {
				rows = append(rows, models.EntryRead{UserID: userID, EntryID: id, ReadAt: now})
			}
			return tx.Clauses(clause.OnConflict{DoNothing: true}).
				CreateInBatches(rows, chunk).Error
		})
		if err != nil {
			return err
		}
	}
	return nil
}

// Collections answers GET /collections as the starred entries of this user, most recent first.
func (h *Data) Collections(c *gin.Context) {
	user := middleware.CurrentUser(c)

	var rows []struct {
		models.Entry
		StarredAt time.Time `gorm:"column:starred_at"`
	}
	err := h.store.DB().Table("entries").
		Select("entries.*, collections.created_at AS starred_at").
		Joins("JOIN collections ON collections.entry_id = entries.id AND collections.user_id = ?", user.ID).
		Order("collections.created_at DESC").
		Limit(100).
		Scan(&rows).Error
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not load starred entries"})
		return
	}

	if len(rows) == 0 {
		c.JSON(http.StatusOK, gin.H{"code": 0, "data": []EntryWithFeedDTO{}})
		return
	}

	feedIDs := make([]string, 0, len(rows))
	for i := range rows {
		feedIDs = append(feedIDs, rows[i].FeedID)
	}
	feeds := map[string]*models.Feed{}
	var feedRows []models.Feed
	if err := h.store.DB().Where("id IN ?", feedIDs).Find(&feedRows).Error; err == nil {
		for i := range feedRows {
			feeds[feedRows[i].ID] = &feedRows[i]
		}
	}

	out := make([]EntryWithFeedDTO, 0, len(rows))
	for i := range rows {
		at := rows[i].StarredAt
		out = append(out, NewEntryWithFeedDTO(&rows[i].Entry, feeds[rows[i].FeedID], true, 0, &at, false))
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": out})
}

// ToggleCollectionRequest is the body of the star endpoint.
type ToggleCollectionRequest struct {
	EntryID    string `json:"entryId"`
	Collection *bool  `json:"collection"`
}

// ToggleCollection stars or unstars one entry.
func (h *Data) ToggleCollection(c *gin.Context) {
	user := middleware.CurrentUser(c)

	var req ToggleCollectionRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.EntryID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "entryId is required"})
		return
	}

	star := true
	if req.Collection != nil {
		star = *req.Collection
	}

	if !star {
		if err := h.store.DB().Where("user_id = ? AND entry_id = ?", user.ID, req.EntryID).
			Delete(&models.Collection{}).Error; err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not remove the star"})
			return
		}
		c.JSON(http.StatusOK, gin.H{"code": 0, "data": nil})
		return
	}

	row := models.Collection{UserID: user.ID, EntryID: req.EntryID, CreatedAt: time.Now().UTC()}
	if err := h.store.DB().Create(&row).Error; err != nil {
		// A duplicate star is not an error the reader should see.
		c.JSON(http.StatusOK, gin.H{"code": 0, "data": nil})
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{"createdAt": iso(row.CreatedAt)}})
}

// Lists answers GET /lists. Lists live in the sidebar next to subscriptions, so the shape has to
// match what the client renders: title, view, feedIds.
func (h *Data) Lists(c *gin.Context) {
	user := middleware.CurrentUser(c)

	var rows []models.List
	if err := h.store.DB().Where("user_id = ?", user.ID).Order("created_at ASC").Find(&rows).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not load lists"})
		return
	}

	out := make([]gin.H, 0, len(rows))
	for _, l := range rows {
		var feedIDs []string
		if err := h.store.DB().Model(&models.ListFeed{}).Where("list_id = ?", l.ID).Pluck("feed_id", &feedIDs).Error; err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not load the list members"})
			return
		}
		if feedIDs == nil {
			feedIDs = []string{}
		}
		out = append(out, gin.H{
			"id":          l.ID,
			"userId":      l.UserID,
			"title":       l.Name,
			"description": l.Description,
			"view":        l.View,
			"feedIds":     feedIDs,
			"image":       nil,
			"fee":         0,
			"createdAt":   iso(l.CreatedAt),
			"updatedAt":   iso(l.UpdatedAt),
		})
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": out})
}

// Inboxes answers GET /inboxes.
//
// Inboxes are email-to-RSS addresses served by the hosted backend. This deployment has no inbound
// mail, so the list is empty — which the client renders as "no inboxes", not as an error.
func (h *Data) Inboxes(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": []any{}})
}

// Actions answers GET /actions. Automation rules need a webhook receiver; until that exists the
// honest answer is an empty list.
func (h *Data) Actions(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": []any{}})
}

// Settings answers GET /settings.
//
// PlainSuccessResponse again: `settings` and `updated` sit next to `code`, not inside `data`. The
// client reads settings.ai.usage.total for the plan card, so the tabs have to be objects rather
// than null — a missing tab crashes the settings page with a React error.
func (h *Data) Settings(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{
		"code": 0,
		"settings": gin.H{
			"general":     gin.H{},
			"appearance":  gin.H{},
			"integration": gin.H{},
			"ai": gin.H{
				"usage": gin.H{
					"total":     0,
					"today":     0,
					"resetAt":   nil,
					"limit":     unlimited,
					"remaining": unlimited,
				},
				"byok": gin.H{},
			},
		},
		"updated": gin.H{},
	})
}

// AIChatConfig answers GET /ai/chat/config with a bare object.
//
// Not wrapped in `{code,data}`: the client reads `config.usage` from the top level. Wrapping it was
// what crashed the AI settings page during the earlier relay work.
func (h *Data) AIChatConfig(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{
		"usage": gin.H{
			"total":     0,
			"today":     0,
			"limit":     unlimited,
			"remaining": unlimited,
			"resetAt":   nil,
		},
		"models": []any{},
	})
}

// parseCursor accepts the two timestamp shapes the client sends.
func parseCursor(raw string) (time.Time, error) {
	for _, layout := range []string{
		"2006-01-02T15:04:05.000Z",
		"2006-01-02T15:04:05Z",
		time.RFC3339Nano,
		time.RFC3339,
	} {
		if t, err := time.Parse(layout, raw); err == nil {
			return t.UTC(), nil
		}
	}
	// A few screens still send epoch milliseconds as a string.
	if ms, err := strconv.ParseInt(raw, 10, 64); err == nil {
		return time.UnixMilli(ms).UTC(), nil
	}
	return time.Time{}, &parseError{raw}
}

type parseError struct{ raw string }

func (e *parseError) Error() string { return "unrecognised timestamp: " + e.raw }
