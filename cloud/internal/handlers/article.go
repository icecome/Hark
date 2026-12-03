package handlers

import (
	"errors"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/riven/riven/internal/middleware"
	"github.com/riven/riven/internal/models"
	"github.com/riven/riven/internal/readability"
	"github.com/riven/riven/internal/store"
)

// Article serves full-text extraction.
//
// Folo's reader shows `content` from the feed, which for many sites is a two-line summary followed
// by a link. Opening an entry asks this endpoint for the rest; the result is written back to the
// entry so the next open is a database read.
type Article struct {
	store     *store.Store
	extractor *readability.Extractor
}

// NewArticle wires the article handlers.
func NewArticle(st *store.Store, extractor *readability.Extractor) *Article {
	return &Article{store: st, extractor: extractor}
}

// ContentRequest is the body of POST /entries/content.
type ContentRequest struct {
	EntryID string `json:"entryId" binding:"required"`
}

// Content answers POST /entries/content with the extracted body.
//
// The flow is: cached in the row -> extract -> store -> return. Storing means a busy article is
// downloaded once, not once per open, and it survives a restart.
func (h *Article) Content(c *gin.Context) {
	var req ContentRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "entryId is required"})
		return
	}

	var entry models.Entry
	if err := h.store.DB().First(&entry, "id = ?", req.EntryID).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"code": 1404, "message": "No such entry"})
		return
	}

	// Already extracted: hand it back without touching the network.
	if entry.ReadabilityContent != "" {
		c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{
			"entryId": entry.ID,
			"content": entry.ReadabilityContent,
			"source":  "stored",
		}})
		return
	}

	if entry.URL == "" {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "This entry has no article URL"})
		return
	}

	// Some publishers block requests without a Referer from their own site.
	headers := map[string]string{}
	var feedRow models.Feed
	if err := h.store.DB().First(&feedRow, "id = ?", entry.FeedID).Error; err == nil && feedRow.SiteURL != "" {
		headers["Referer"] = feedRow.SiteURL
	}

	result, err := h.extractor.Extract(c.Request.Context(), entry.URL, headers)
	if err != nil {
		if errors.Is(err, readability.ErrNoContent) {
			c.JSON(http.StatusUnprocessableEntity, gin.H{
				"code":    1422,
				"message": "That page has no readable article; the feed content is all there is",
			})
			return
		}
		c.JSON(http.StatusBadGateway, gin.H{"code": 1502, "message": err.Error()})
		return
	}

	// Best-effort persistence: a failed write should not cost the reader the article they asked for.
	h.store.DB().Model(&models.Entry{}).Where("id = ?", entry.ID).Updates(map[string]any{
		"readability_content": result.Content,
	})

	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{
		"entryId": entry.ID,
		"content": result.Content,
		"title":   result.Title,
		"byline":  result.Byline,
		"length":  result.Length,
		"source":  "extracted",
	}})
}

// EntryGet answers GET /entries?id=...
//
// This is the endpoint the client actually calls to open an article; without it the reading pane
// shows "entry not found" even though the entry is in the database. The SDK defines it as
// GET /entries with an `id` query parameter (entriesModule.get), which is easy to miss because the
// POST beside it is the list.
func (h *Article) EntryGet(c *gin.Context) {
	user := middleware.CurrentUser(c)

	entryID := c.Query("id")
	if entryID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "id is required"})
		return
	}

	var entry models.Entry
	if err := h.store.DB().First(&entry, "id = ?", entryID).Error; err != nil {
		// null, not an error object: the client reads a missing data value as "not found" and
		// falls back to its cached copy, whereas a non-2xx response surfaces as a request failure.
		c.JSON(http.StatusOK, gin.H{"code": 0, "data": nil})
		return
	}

	var feedRow models.Feed
	h.store.DB().First(&feedRow, "id = ?", entry.FeedID)

	var read models.EntryRead
	isRead := h.store.DB().Where("user_id = ? AND entry_id = ?", user.ID, entry.ID).
		First(&read).Error == nil

	var starred *time.Time
	var coll models.Collection
	if err := h.store.DB().Where("user_id = ? AND entry_id = ?", user.ID, entry.ID).First(&coll).Error; err == nil {
		at := coll.CreatedAt
		starred = &at
	}

	dto := NewEntryWithFeedDTO(&entry, &feedRow, isRead, 0, starred, true)
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{
		"feeds":   dto.Feeds,
		"entries": dto.Entries,
	}})
}

// Entry answers POST /entries/get with one entry, including its stored full text.
func (h *Article) Entry(c *gin.Context) {
	user := middleware.CurrentUser(c)

	var req struct {
		EntryID string `json:"entryId" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "entryId is required"})
		return
	}

	var entry models.Entry
	if err := h.store.DB().First(&entry, "id = ?", req.EntryID).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"code": 1404, "message": "No such entry"})
		return
	}
	var feedRow models.Feed
	h.store.DB().First(&feedRow, "id = ?", entry.FeedID)

	var read models.EntryRead
	read = models.EntryRead{}
	h.store.DB().Where("user_id = ? AND entry_id = ?", user.ID, entry.ID).First(&read)
	isRead := read.ReadAt.IsZero() == false

	var starred *time.Time
	var coll models.Collection
	if err := h.store.DB().Where("user_id = ? AND entry_id = ?", user.ID, entry.ID).First(&coll).Error; err == nil {
		at := coll.CreatedAt
		starred = &at
	}

	dto := NewEntryWithFeedDTO(&entry, &feedRow, isRead, 0, starred, true)
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{
		"feeds":   dto.Feeds,
		"entries": dto.Entries,
	}})
}
