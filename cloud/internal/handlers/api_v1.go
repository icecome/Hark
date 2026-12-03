package handlers

// A stable API for the self-built frontend.
//
// Everything else in this package speaks the shape Folo's renderer expects: `feeds` plural, dates
// as millisecond ISO strings, `view` as a numeric enum, and so on. That shape exists because an
// unmodified client reads it, and it is the reason the theme layer has to patch DOM at runtime.
//
// The endpoints below are the opposite: a small, explicit contract designed for a frontend that
// this project owns. They never return a field the frontend does not need, dates are RFC 3339, and
// names are spelled out. Both surfaces share the same tables, so the two frontends can run side by
// side while the new one is built.

import (
	"encoding/json"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/riven/riven/internal/middleware"
	"github.com/riven/riven/internal/models"
)

// ------------------------------------------------------------------ shapes

// APIFeed is a subscription target as the new frontend sees it.
type APIFeed struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	URL     string `json:"url"`
	SiteURL string `json:"siteUrl"`
	Image   string `json:"image"`
	// Unread is the viewer's unread count for this feed, not a global number.
	Unread int `json:"unread"`
	// Category is the folder the viewer filed this subscription under, empty when unfiled. It is a
	// property of the subscription rather than of the feed, which is why the sidebar cannot read it
	// from the feed table.
	Category string `json:"category"`
	// View is the viewer's tab grouping (0..4), also per subscription.
	View int `json:"view"`
	// IsPrivate keeps this subscription out of the aggregated timeline when the reader asks for
	// that; the flag lives on the subscription, not the feed.
	IsPrivate bool `json:"isPrivate"`
	// HideFromTimeline is the stronger form: never show this feed's articles in any aggregate.
	HideFromTimeline bool `json:"hideFromTimeline"`
	// Error explains the last failed poll, empty when the feed is healthy.
	Error string `json:"error,omitempty"`
	// LastFetchedAt is empty until the first poll completes.
	LastFetchedAt string `json:"lastFetchedAt,omitempty"`
}

// APIEntry is one article in a list. `content` is omitted unless requested.
type APIEntry struct {
	ID        string `json:"id"`
	FeedID    string `json:"feedId"`
	FeedTitle string `json:"feedTitle"`
	// FeedImage is the subscription's icon, so a row can show the site mark beside the title.
	FeedImage   string `json:"feedImage"`
	Title       string `json:"title"`
	URL         string `json:"url"`
	Summary     string `json:"summary"`
	Author      string `json:"author"`
	PublishedAt string `json:"publishedAt"`
	Read        bool   `json:"read"`
	Starred     bool   `json:"starred"`
	// Image is a lead picture for the row: the feed's own enclosure if it has one, otherwise the
	// first picture in the summary. Empty when the article carries none.
	Image   string `json:"image"`
	Content string `json:"content,omitempty"`
}

// APIEntryDetail is one article with its full text.
type APIEntryDetail struct {
	Entry APIEntry `json:"entry"`
	// Content is the feed's body; FullText is the readability extraction, empty until requested.
	Content  string `json:"content"`
	FullText string `json:"fullText"`
}

// APIPage is the paginated envelope every list endpoint returns.
type APIPage struct {
	Items []APIEntry `json:"items"`
	// NextCursor is the publishedAt of the last item, to pass back as `before`. Empty when the
	// page was not full.
	NextCursor string `json:"nextCursor"`
}

// APIError is the only error shape the frontend has to handle.
type APIError struct {
	Error struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

// fail writes an error in the documented shape.
func fail(c *gin.Context, status int, code, message string) {
	var body APIError
	body.Error.Code = code
	body.Error.Message = message
	c.JSON(status, body)
}

// ------------------------------------------------------------------ handler

// APIServer serves /api/v1.
type APIServer struct {
	db *gorm.DB
}

// NewAPIServer wires the stable API.
func NewAPIServer(db *gorm.DB) *APIServer {
	return &APIServer{db: db}
}

// ------------------------------------------------------------------ feeds

// Feeds answers GET /api/v1/feeds with every subscription of the viewer.
//
// One request gives the sidebar everything it renders: the list of feeds, their titles, and each
// one's unread count. The Folo-shaped surface needs three, because the counts live in a separate
// endpoint and the client joins them itself.
func (h *APIServer) Feeds(c *gin.Context) {
	user := middleware.CurrentUser(c)

	var subs []models.Subscription
	if err := h.db.Where("user_id = ?", user.ID).Order("created_at ASC").Find(&subs).Error; err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not load subscriptions")
		return
	}

	var out []APIFeed
	for i := range subs {
		sub := &subs[i]

		var feed models.Feed
		if err := h.db.First(&feed, "id = ?", sub.FeedID).Error; err != nil {
			continue
		}

		var unread int64
		h.db.Table("entries").
			Where("feed_id = ?", feed.ID).
			Where("NOT EXISTS (SELECT 1 FROM entry_reads r WHERE r.entry_id = entries.id AND r.user_id = ?)", user.ID).
			Count(&unread)

		item := APIFeed{
			ID:               feed.ID,
			Title:            feed.Title,
			URL:              feed.URL,
			SiteURL:          feed.SiteURL,
			Image:            feed.Image,
			Unread:           int(unread),
			Category:         sub.Category,
			View:             sub.View,
			IsPrivate:        sub.IsPrivate,
			HideFromTimeline: sub.HideFromTimeline,
			Error:            feed.ErrorMessage,
		}
		if item.Title == "" {
			item.Title = feed.URL
		}
		if feed.LastFetchedAt != nil {
			item.LastFetchedAt = feed.LastFetchedAt.UTC().Format(time.RFC3339)
		}

		// A per-subscription title overrides the feed's own, which is what renaming does.
		if sub.Title != "" {
			item.Title = sub.Title
		}

		out = append(out, item)
	}

	if out == nil {
		out = []APIFeed{}
	}
	c.JSON(http.StatusOK, gin.H{"items": out})
}

// ------------------------------------------------------------------ entries

// Entries answers GET /api/v1/entries.
//
// Query parameters:
//
//	feedId      limit to one feed
//	feedIds     comma-separated feed ids, for a folder or a list
//	view        numeric view (0..4); omitted or -1 means every view
//	unread      "true" for unread only, "false" for read only
//	starred     "true" for starred only
//	limit       1..100, default 30
//	before      cursor from a previous page
//	withContent "true" to include the body in each item
func (h *APIServer) Entries(c *gin.Context) {
	user := middleware.CurrentUser(c)

	limit := 30
	if raw := c.Query("limit"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n > 0 && n <= 100 {
			limit = n
		}
	}

	q := h.db.Table("entries").
		Joins("JOIN subscriptions ON subscriptions.feed_id = entries.feed_id AND subscriptions.user_id = ?", user.ID)

	if feedID := c.Query("feedId"); feedID != "" {
		q = q.Where("entries.feed_id = ?", feedID)
	}
	// A folder or a saved list is a set of feeds rather than one, so the list view needs an IN
	// clause. Sent comma-separated to keep the URL short and the contract to one parameter.
	if raw := strings.TrimSpace(c.Query("feedIds")); raw != "" {
		ids := make([]string, 0, 8)
		for _, id := range strings.Split(raw, ",") {
			if trimmed := strings.TrimSpace(id); trimmed != "" {
				ids = append(ids, trimmed)
			}
		}
		if len(ids) > 0 {
			q = q.Where("entries.feed_id IN ?", ids)
		}
	}
	// -1 is "all views". Subscriptions store 0..4, so filtering on -1 would match nothing.
	if raw := c.Query("view"); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil && v >= 0 {
			q = q.Where("subscriptions.view = ?", v)
		}
	}

	// A feed marked "hide from timeline" is only reachable through its own row. Applying this
	// whenever the request is an aggregate (no single feed) keeps the flag's promise without
	// breaking the feed's own list.
	if c.Query("feedId") == "" && c.Query("includeHidden") != "true" {
		q = q.Where("subscriptions.hide_from_timeline = ?", false)
	}

	// Private subscriptions are excluded from the aggregate only when the reader asks. The flag is
	// per subscription, so a private feed stays readable through its own row.
	if c.Query("excludePrivate") == "true" {
		q = q.Where("subscriptions.is_private = ?", false)
	}

	switch c.Query("unread") {
	case "true":
		q = q.Where("NOT EXISTS (SELECT 1 FROM entry_reads r WHERE r.entry_id = entries.id AND r.user_id = ?)", user.ID)
	case "false":
		q = q.Where("EXISTS (SELECT 1 FROM entry_reads r WHERE r.entry_id = entries.id AND r.user_id = ?)", user.ID)
	}

	if c.Query("starred") == "true" {
		// Joins takes the table and a condition, not a raw JOIN clause.
		q = q.Joins("JOIN collections ON collections.entry_id = entries.id AND collections.user_id = ?", user.ID)
	}

	if before := c.Query("before"); before != "" {
		if t, err := time.Parse(time.RFC3339, before); err == nil {
			q = q.Where("entries.published_at < ?", t)
		}
	}

	var rows []models.Entry
	if err := q.Select("entries.*").Order("entries.published_at DESC").Limit(limit + 1).Scan(&rows).Error; err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not load entries")
		return
	}

	// One extra row is fetched to know whether another page exists; it is not returned.
	hasMore := len(rows) > limit
	if hasMore {
		rows = rows[:limit]
	}

	withContent := c.Query("withContent") == "true"
	items := h.assemble(user.ID, rows, withContent)

	page := APIPage{Items: items}
	if hasMore && len(items) > 0 {
		page.NextCursor = items[len(items)-1].PublishedAt
	}
	c.JSON(http.StatusOK, page)
}

// assemble turns entry rows into API items with their per-viewer state.
//
// Three queries total, regardless of how many entries: feeds, read marks and stars are fetched in
// batches rather than per row.
func (h *APIServer) assemble(userID string, rows []models.Entry, withContent bool) []APIEntry {
	if len(rows) == 0 {
		return []APIEntry{}
	}

	feedIDs := make([]string, 0, len(rows))
	entryIDs := make([]string, 0, len(rows))
	for i := range rows {
		feedIDs = append(feedIDs, rows[i].FeedID)
		entryIDs = append(entryIDs, rows[i].ID)
	}

	feeds := map[string]models.Feed{}
	var feedRows []models.Feed
	if err := h.db.Where("id IN ?", feedIDs).Find(&feedRows).Error; err == nil {
		for _, f := range feedRows {
			feeds[f.ID] = f
		}
	}

	read := map[string]bool{}
	var reads []models.EntryRead
	if err := h.db.Where("user_id = ? AND entry_id IN ?", userID, entryIDs).Find(&reads).Error; err == nil {
		for _, r := range reads {
			read[r.EntryID] = true
		}
	}

	starred := map[string]bool{}
	var stars []models.Collection
	if err := h.db.Where("user_id = ? AND entry_id IN ?", userID, entryIDs).Find(&stars).Error; err == nil {
		for _, s := range stars {
			starred[s.EntryID] = true
		}
	}

	out := make([]APIEntry, 0, len(rows))
	for i := range rows {
		e := &rows[i]
		item := APIEntry{
			ID:          e.ID,
			FeedID:      e.FeedID,
			FeedTitle:   feeds[e.FeedID].Title,
			FeedImage:   feeds[e.FeedID].Image,
			Title:       e.Title,
			URL:         e.URL,
			Summary:     e.Description,
			Author:      e.Author,
			PublishedAt: e.PublishedAt.UTC().Format(time.RFC3339),
			Read:        read[e.ID],
			Starred:     starred[e.ID],
			Image:       leadImage(e.Media, e.Description, e.Content),
		}
		// An untitled entry is better identified by its link than by an empty row.
		if item.Title == "" {
			item.Title = e.URL
		}
		if withContent {
			item.Content = e.Content
			if item.Content == "" {
				item.Content = e.ReadabilityContent
			}
		}
		out = append(out, item)
	}
	return out
}

// mediaItem mirrors the JSON the fetcher stores in Entry.Media.
type mediaItem struct {
	URL  string `json:"url"`
	Type string `json:"type"`
}

var imgTagPattern = regexp.MustCompile(`(?i)<img[^>]+src=["']([^"']+)["']`)

// leadImage picks one picture for a list row.
//
// Enclosures come first because a podcast or a photo feed states its lead image explicitly. Only
// then does the summary get scanned, and only for the first <img>: a row shows one thumbnail, and
// parsing every tag in every summary of a thirty-row page would cost more than the feature is worth.
func leadImage(media, description, content string) string {
	var items []mediaItem
	if media != "" && json.Unmarshal([]byte(media), &items) == nil {
		for _, item := range items {
			if item.URL == "" {
				continue
			}
			if item.Type == "" || strings.HasPrefix(strings.ToLower(item.Type), "image/") {
				return item.URL
			}
		}
	}

	for _, source := range []string{description, content} {
		if match := imgTagPattern.FindStringSubmatch(source); len(match) == 2 {
			return match[1]
		}
	}
	return ""
}

// Entry answers GET /api/v1/entries/:id with one article and its stored full text.
func (h *APIServer) Entry(c *gin.Context) {
	user := middleware.CurrentUser(c)

	var entry models.Entry
	if err := h.db.First(&entry, "id = ?", c.Param("id")).Error; err != nil {
		fail(c, http.StatusNotFound, "not_found", "No such entry")
		return
	}

	items := h.assemble(user.ID, []models.Entry{entry}, true)
	detail := APIEntryDetail{Content: entry.Content, FullText: entry.ReadabilityContent}
	if len(items) > 0 {
		detail.Entry = items[0]
	}
	c.JSON(http.StatusOK, detail)
}

// MarkRead answers POST /api/v1/entries/:id/read and DELETE for unread.
func (h *APIServer) MarkRead(c *gin.Context) {
	user := middleware.CurrentUser(c)
	id := c.Param("id")

	if c.Request.Method == http.MethodDelete {
		if err := h.db.Where("user_id = ? AND entry_id = ?", user.ID, id).Delete(&models.EntryRead{}).Error; err != nil {
			fail(c, http.StatusInternalServerError, "db_error", "Could not clear the read mark")
			return
		}
		c.Status(http.StatusNoContent)
		return
	}

	row := models.EntryRead{UserID: user.ID, EntryID: id, ReadAt: time.Now().UTC()}
	// Re-reading an article is routine; a duplicate is not an error.
	h.db.Clauses(clause.OnConflict{DoNothing: true}).Create(&row)
	c.Status(http.StatusNoContent)
}

// Star answers POST /api/v1/entries/:id/star and DELETE to unstar.
func (h *APIServer) Star(c *gin.Context) {
	user := middleware.CurrentUser(c)
	id := c.Param("id")

	if c.Request.Method == http.MethodDelete {
		if err := h.db.Where("user_id = ? AND entry_id = ?", user.ID, id).Delete(&models.Collection{}).Error; err != nil {
			fail(c, http.StatusInternalServerError, "db_error", "Could not remove the star")
			return
		}
		c.Status(http.StatusNoContent)
		return
	}

	row := models.Collection{UserID: user.ID, EntryID: id, CreatedAt: time.Now().UTC()}
	h.db.Clauses(clause.OnConflict{DoNothing: true}).Create(&row)
	c.Status(http.StatusNoContent)
}

// ------------------------------------------------------------------ search

// Search answers GET /api/v1/search?q=.
//
// Matched on title and summary, which is what the reader is looking at. Full-text search over
// article bodies would need a search index; the entries table has no FTS virtual table, and adding
// one is a separate step.
func (h *APIServer) Search(c *gin.Context) {
	user := middleware.CurrentUser(c)

	term := strings.TrimSpace(c.Query("q"))
	if term == "" {
		c.JSON(http.StatusOK, APIPage{Items: []APIEntry{}})
		return
	}

	like := "%" + term + "%"
	var rows []models.Entry
	err := h.db.Table("entries").
		Joins("JOIN subscriptions ON subscriptions.feed_id = entries.feed_id AND subscriptions.user_id = ?", user.ID).
		Where("entries.title LIKE ? OR entries.description LIKE ?", like, like).
		Select("entries.*").
		Order("entries.published_at DESC").
		Limit(50).
		Scan(&rows).Error
	if err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not run the search")
		return
	}
	c.JSON(http.StatusOK, APIPage{Items: h.assemble(user.ID, rows, false)})
}
