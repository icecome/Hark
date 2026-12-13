package handlers

import (
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/hark/hark/internal/fetch"
	"github.com/hark/hark/internal/middleware"
	"github.com/hark/hark/internal/models"
	"github.com/hark/hark/internal/store"
)

// Organise serves categories, lists and OPML.
//
// Categories are a flat label on a subscription (Folo stores them as a string per row), while lists
// are a real object that can hold feeds across categories. Both exist because the sidebar renders
// them as different things, so collapsing them into one concept would break the client's model.
type Organise struct {
	store *store.Store
	// sched queues a manual poll. Without it the admin "refresh all" button only counted rows and
	// reported a number nothing had acted on.
	sched *fetch.Scheduler
	// fetcher normalises a feed URL the same way a subscribe does, so the import can tell an
	// already-followed feed from a new one even when the file spells the URL differently.
	fetcher *fetch.Service
}

// NewOrganise wires the organising handlers.
func NewOrganise(st *store.Store, fetcher *fetch.Service, sched *fetch.Scheduler) *Organise {
	return &Organise{store: st, fetcher: fetcher, sched: sched}
}

// ------------------------------------------------------------------ categories

// Categories answers GET /categories.
//
// Categories are derived from the subscriptions rather than stored separately: a category exists
// because something is filed under it, so keeping a second table would let the two drift apart.
func (h *Organise) Categories(c *gin.Context) {
	user := middleware.CurrentUser(c)

	var rows []struct {
		Category string `gorm:"column:category"`
		View     int    `gorm:"column:view"`
		Count    int    `gorm:"column:count"`
	}
	err := h.store.DB().Model(&models.Subscription{}).
		Select("category, view, COUNT(*) AS count").
		Where("user_id = ? AND category <> ''", user.ID).
		Group("category, view").
		Scan(&rows).Error
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not load categories"})
		return
	}

	out := make([]gin.H, 0, len(rows))
	for _, r := range rows {
		out = append(out, gin.H{
			"id":        categoryID(r.Category, r.View),
			"name":      r.Category,
			"view":      r.View,
			"feedCount": r.Count,
		})
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": out})
}

// RenameCategoryRequest is the body of PATCH /categories.
type RenameCategoryRequest struct {
	From string `json:"from"`
	To   string `json:"to"`
	View *int   `json:"view"`
}

// RenameCategory rewrites the label on every subscription carrying it.
func (h *Organise) RenameCategory(c *gin.Context) {
	user := middleware.CurrentUser(c)

	var req RenameCategoryRequest
	if err := c.ShouldBindJSON(&req); err != nil || strings.TrimSpace(req.From) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "A category name is required"})
		return
	}

	// The view is part of a folder's identity: the same label can exist under two view tabs, and
	// renaming one must not silently rename the other.
	q := h.store.DB().Model(&models.Subscription{}).
		Where("user_id = ? AND category = ?", user.ID, strings.TrimSpace(req.From))
	if req.View != nil {
		q = q.Where("view = ?", *req.View)
	}
	res := q.Update("category", strings.TrimSpace(req.To))
	if res.Error != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not rename the category"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{"updated": res.RowsAffected}})
}

// DeleteCategory unfiles every subscription carrying it. The subscriptions survive: losing a
// folder is not a reason to lose a feed.
func (h *Organise) DeleteCategory(c *gin.Context) {
	user := middleware.CurrentUser(c)

	name := strings.TrimSpace(c.Param("name"))
	if name == "" {
		name = strings.TrimSpace(c.Query("name"))
	}
	if name == "" {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "A category name is required"})
		return
	}

	q := h.store.DB().Model(&models.Subscription{}).
		Where("user_id = ? AND category = ?", user.ID, name)
	// Same reason as rename: deleting one view's folder must leave the other's alone.
	if raw := c.Query("view"); raw != "" {
		if view, err := strconv.Atoi(raw); err == nil {
			q = q.Where("view = ?", view)
		}
	}
	res := q.Update("category", "")
	if res.Error != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not remove the category"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{"unfiled": res.RowsAffected}})
}

// categoryID is a stable identifier derived from the name, so the client can key rows without the
// server keeping a table of labels.
func categoryID(name string, view int) string {
	return strings.ReplaceAll(strings.ToLower(name), " ", "-") + "-" + itoa(view)
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	neg := n < 0
	if neg {
		n = -n
	}
	var buf [12]byte
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	if neg {
		i--
		buf[i] = '-'
	}
	return string(buf[i:])
}

// ------------------------------------------------------------------ lists

// CreateList answers POST /lists.
func (h *Organise) CreateList(c *gin.Context) {
	user := middleware.CurrentUser(c)

	var req struct {
		Name        string   `json:"name" binding:"required"`
		Description string   `json:"description"`
		View        *int     `json:"view"`
		FeedIDs     []string `json:"feedIds"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "A list name is required"})
		return
	}

	view := 0
	if req.View != nil {
		view = *req.View
	}

	now := time.Now().UTC()
	list := &models.List{
		ID:          newID(),
		UserID:      user.ID,
		Name:        strings.TrimSpace(req.Name),
		Description: strings.TrimSpace(req.Description),
		View:        view,
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	// The row and its members land together or not at all: a list that exists but lost the feeds it
	// was created with is a half-saved state the reader cannot see or repair.
	err := h.store.DB().Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(list).Error; err != nil {
			return err
		}
		if len(req.FeedIDs) == 0 {
			return nil
		}
		return h.attachFeeds(tx, list.ID, req.FeedIDs)
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not create the list"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{"id": list.ID, "title": list.Name}})
}

// UpdateList answers PATCH /lists.
func (h *Organise) UpdateList(c *gin.Context) {
	user := middleware.CurrentUser(c)

	var req struct {
		ID          string   `json:"id"`
		Name        string   `json:"name"`
		Description string   `json:"description"`
		FeedIDs     []string `json:"feedIds"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || req.ID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "A list id is required"})
		return
	}

	var list models.List
	if err := h.store.DB().Where("id = ? AND user_id = ?", req.ID, user.ID).First(&list).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"code": 1404, "message": "No such list"})
		return
	}

	updates := map[string]any{"updated_at": time.Now().UTC()}
	if strings.TrimSpace(req.Name) != "" {
		updates["name"] = strings.TrimSpace(req.Name)
	}
	if strings.TrimSpace(req.Description) != "" {
		updates["description"] = strings.TrimSpace(req.Description)
	}
	if err := h.store.DB().Model(&models.List{}).Where("id = ?", list.ID).Updates(updates).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not save the list"})
		return
	}

	// A feedIds array replaces the membership wholesale, which is what the edit dialog sends.
	// Delete and insert share one transaction: a failure between them would leave the reader with
	// an empty list and a response saying the edit was saved.
	if req.FeedIDs != nil {
		err := h.store.DB().Transaction(func(tx *gorm.DB) error {
			if err := tx.Where("list_id = ?", list.ID).Delete(&models.ListFeed{}).Error; err != nil {
				return err
			}
			return h.attachFeeds(tx, list.ID, req.FeedIDs)
		})
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not save the list membership"})
			return
		}
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": nil})
}

// DeleteList answers DELETE /lists/:id.
func (h *Organise) DeleteList(c *gin.Context) {
	user := middleware.CurrentUser(c)
	id := c.Param("id")

	var list models.List
	if err := h.store.DB().Where("id = ? AND user_id = ?", id, user.ID).First(&list).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"code": 1404, "message": "No such list"})
		return
	}

	err := h.store.DB().Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("list_id = ?", list.ID).Delete(&models.ListFeed{}).Error; err != nil {
			return err
		}
		return tx.Delete(&models.List{}, "id = ?", list.ID).Error
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not delete the list"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": nil})
}

// attachFeeds links feeds to a list, ignoring ones already present.
//
// It returns the insert error rather than swallowing it: the caller's edit replaces the whole
// membership, so a silent failure leaves the list empty while the response says it was saved.
func (h *Organise) attachFeeds(tx *gorm.DB, listID string, feedIDs []string) error {
	if len(feedIDs) == 0 {
		return nil
	}
	now := time.Now().UTC()
	rows := make([]models.ListFeed, 0, len(feedIDs))
	seen := map[string]bool{}
	for _, id := range feedIDs {
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		rows = append(rows, models.ListFeed{ListID: listID, FeedID: id, CreatedAt: now})
	}
	if len(rows) == 0 {
		return nil
	}
	return tx.CreateInBatches(rows, 100).Error
}

// ------------------------------------------------------------------ OPML

// ExportOPML answers GET /subscriptions/export.
//
// OPML is the one format every reader agrees on, so it is both the backup format and the migration
// path. Categories become OPML outlines containing the feeds filed under them, which is how
// Feedly, Inoreader and NetNewsWire all lay it out.
//
// A category path (`Articles/博客`, see parseOPML) is written back as nested outlines, so a file
// that went through this instance comes out with the shape it went in with.
//
// Query parameters:
//
//	redact=1  replaces credential-looking query values in each feed URL, for files that will be
//	          shared. A backup wants the real URL; a file pasted into a chat does not.
func (h *Organise) ExportOPML(c *gin.Context) {
	user := middleware.CurrentUser(c)
	redact := c.Query("redact") == "1" || c.Query("redact") == "true"

	var subs []models.Subscription
	if err := h.store.DB().Where("user_id = ?", user.ID).Find(&subs).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not load subscriptions"})
		return
	}

	feedIDs := make([]string, 0, len(subs))
	for _, s := range subs {
		feedIDs = append(feedIDs, s.FeedID)
	}
	feeds := map[string]*models.Feed{}
	if len(feedIDs) > 0 {
		var rows []models.Feed
		h.store.DB().Where("id IN ?", feedIDs).Find(&rows)
		for i := range rows {
			feeds[rows[i].ID] = &rows[i]
		}
	}

	// Build a tree: each category path is a chain of folders, and the feeds hang off the leaf.
	root := newOPMLNode("")
	for _, s := range subs {
		f := feeds[s.FeedID]
		if f == nil {
			continue
		}
		title := s.Title
		if title == "" {
			title = f.Title
		}
		if title == "" {
			title = f.URL
		}
		url := f.URL
		if redact {
			url = redactFeedURL(url)
		}
		line := opmlFeedLine(title, url, f.SiteURL)

		node := root
		for _, part := range splitCategory(s.Category) {
			node = node.child(part)
		}
		node.lines = append(node.lines, line)
	}

	var body strings.Builder
	body.WriteString(`<?xml version="1.0" encoding="UTF-8"?>` + "\n")
	body.WriteString(`<opml version="2.0">` + "\n")
	body.WriteString("  <head>\n")
	body.WriteString("    <title>Hark subscriptions</title>\n")
	body.WriteString("    <dateCreated>" + time.Now().UTC().Format(time.RFC1123Z) + "</dateCreated>\n")
	body.WriteString("  </head>\n")
	body.WriteString("  <body>\n")
	root.writeTo(&body, 2)
	body.WriteString("  </body>\n</opml>\n")

	c.Header("Content-Type", "text/x-opml; charset=utf-8")
	c.Header("Content-Disposition", `attachment; filename="hark-subscriptions.opml"`)
	c.String(http.StatusOK, body.String())
}

// opmlNode is one folder in the export tree. The root has an empty name and is never written.
type opmlNode struct {
	name     string
	lines    []string
	children []*opmlNode
	index    map[string]*opmlNode
}

func newOPMLNode(name string) *opmlNode {
	return &opmlNode{name: name, index: map[string]*opmlNode{}}
}

// child returns the named child, creating it on first use.
func (n *opmlNode) child(name string) *opmlNode {
	if existing, ok := n.index[name]; ok {
		return existing
	}
	created := newOPMLNode(name)
	n.index[name] = created
	n.children = append(n.children, created)
	return created
}

// writeTo renders the node's feeds and children at the given indentation.
func (n *opmlNode) writeTo(body *strings.Builder, depth int) {
	pad := strings.Repeat("  ", depth)
	for _, line := range n.lines {
		body.WriteString(pad + line + "\n")
	}
	// Sorted so two exports of the same account produce the same bytes; map iteration order is
	// random and made the output look like it had changed when it had not.
	sort.SliceStable(n.children, func(i, j int) bool { return n.children[i].name < n.children[j].name })
	for _, child := range n.children {
		body.WriteString(pad + `<outline text="` + xmlEscape(child.name) +
			`" title="` + xmlEscape(child.name) + `">` + "\n")
		child.writeTo(body, depth+1)
		body.WriteString(pad + "</outline>\n")
	}
}

// redactFeedURL blanks credential-looking query values.
//
// RSSHub instances put an access key in the URL (`?key=...`), and an exported OPML is a file
// people paste into chats and issues. The parameter names are matched rather than the values:
// a URL with a `key` that is not a credential is rare enough to accept the over-redaction.
func redactFeedURL(raw string) string {
	parsed, err := url.Parse(raw)
	if err != nil || parsed.RawQuery == "" {
		return raw
	}
	values := parsed.Query()
	changed := false
	for name := range values {
		switch strings.ToLower(name) {
		case "key", "token", "apikey", "api_key", "access_key", "secret", "code", "password", "sig", "signature":
			values.Set(name, "REDACTED")
			changed = true
		}
	}
	if !changed {
		return raw
	}
	parsed.RawQuery = values.Encode()
	return parsed.String()
}

func opmlFeedLine(title, feedURL, siteURL string) string {
	return `<outline type="rss" text="` + xmlEscape(title) + `" title="` + xmlEscape(title) +
		`" xmlUrl="` + xmlEscape(feedURL) + `" htmlUrl="` + xmlEscape(siteURL) + `"/>`
}

// ImportOPMLRequest is the body of POST /subscriptions/import.
type ImportOPMLRequest struct {
	// Content is the OPML document itself; the client sends the file's text.
	Content string `json:"content"`
}

// ImportResult reports what the document contained.
//
// There is no `failed` list here: this endpoint does no network work, so nothing can fail during
// it. Per-feed outcomes belong to the subscribe calls the client makes afterwards, and it reports
// those itself.
//
// Nothing here is dropped for being unreachable either. Whether a source answers today is decided
// by the subscribe call, and an import keeps a source that fails (see fetch.SubscribeOptions) —
// Skipped is only about the document: an outline with no address at all, or a file whose structure
// does not parse.
type ImportResult struct {
	// Found is how many outlines the document held, feeds and folders alike.
	Found int `json:"found"`
	// Skipped names outlines that carried no feed URL, so the client can say so rather than
	// pretending they were imported.
	Skipped []string `json:"skipped"`
	// Items carries every subscribable feed with its folder and title. The client needs the
	// folder to file them, and a bare URL list would force it to re-parse the document itself.
	Items []ImportItem `json:"items"`
}

// ImportItem is one subscribable feed found in an OPML document.
type ImportItem struct {
	URL      string `json:"url"`
	Title    string `json:"title"`
	Category string `json:"category"`
	// View is the tab the feed was filed under, set only for a Folo export whose top level carries
	// view tabs. Omitted otherwise, so the client leaves the subscription's own view alone instead
	// of filing every imported feed under view 0.
	View *int `json:"view,omitempty"`
	// Existing is true when this account already follows the URL. The client counts those
	// separately: reporting a re-import as "imported 83" when 83 were already there is a lie the
	// reader cannot see through.
	Existing bool `json:"existing"`
}

// storeURL normalises a feed URL the way a subscribe would. A nil fetcher (a test harness that
// built the handler without one) leaves the URL untouched.
func (h *Organise) storeURL(raw string) string {
	if h.fetcher == nil {
		return strings.TrimSpace(raw)
	}
	return h.fetcher.StoreURL(raw)
}

// ImportOPML answers POST /subscriptions/import.
//
// The endpoint parses and reports; it does not subscribe. Subscribing needs a network fetch per
// feed, and a 200-feed file takes minutes — long enough that a proxy would time out the request and
// the client would never learn which feeds made it. The client drives the per-feed calls instead,
// which also lets it show progress and report the ones that fail.
func (h *Organise) ImportOPML(c *gin.Context) {
	user := middleware.CurrentUser(c)

	var req ImportOPMLRequest
	if err := c.ShouldBindJSON(&req); err != nil || strings.TrimSpace(req.Content) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": "The OPML content is required"})
		return
	}

	outlines, err := parseOPML(req.Content)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": 1001, "message": err.Error()})
		return
	}

	// One query for the whole document instead of one per outline: a 200-feed file would
	// otherwise issue 200 lookups before the first subscribe call.
	followed := map[string]bool{}
	// Compare in the stored form: a file that spells an RSSHub route as a plain https URL on the
	// configured instance is the same subscription as the `rsshub://` row already saved, and
	// reporting it as new would be wrong.
	urls := make([]string, 0, len(outlines))
	for _, o := range outlines {
		if o.XMLURL != "" {
			urls = append(urls, h.storeURL(o.XMLURL))
		}
	}
	if len(urls) > 0 {
		var rows []string
		if err := h.store.DB().Table("subscriptions").
			Joins("JOIN feeds ON feeds.id = subscriptions.feed_id").
			Where("subscriptions.user_id = ? AND feeds.url IN ?", user.ID, urls).
			Pluck("feeds.url", &rows).Error; err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not read the existing subscriptions"})
			return
		}
		for _, u := range rows {
			followed[u] = true
		}
	}

	result := ImportResult{Found: len(outlines), Skipped: []string{}, Items: []ImportItem{}}
	for _, o := range outlines {
		if o.XMLURL == "" {
			result.Skipped = append(result.Skipped, o.Text)
			continue
		}
		result.Items = append(result.Items, ImportItem{
			URL:      o.XMLURL,
			Title:    o.Text,
			Category: o.Category,
			View:     o.View,
			Existing: followed[h.storeURL(o.XMLURL)],
		})
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": result})
}

// ------------------------------------------------------------------ admin feed status

// FeedStatusRow is one row of the grab-status table.
type FeedStatusRow struct {
	ID            string
	Title         string
	URL           string
	LastSuccessAt string
	LastFetchedAt string
	ErrorAt       string
	ErrorMessage  string
	FailCount     int
	NextRetryAt   string
	BackingOff    bool
	EntryCount    int64
	Subscribers   int64
	DueIn         string
}

// FeedsPage serves the administrator's grab-status table.
func (h *Organise) FeedsPage(c *gin.Context) {
	var rows []models.Feed
	h.store.DB().Order("COALESCE(last_fetched_at, '1970-01-01') ASC").Find(&rows)

	// One grouped query for counts beats two per feed when there are hundreds of rows.
	entryCounts := map[string]int64{}
	var ec []struct {
		FeedID string `gorm:"column:feed_id"`
		N      int64  `gorm:"column:n"`
	}
	h.store.DB().Model(&models.Entry{}).Select("feed_id, COUNT(*) AS n").Group("feed_id").Scan(&ec)
	for _, r := range ec {
		entryCounts[r.FeedID] = r.N
	}
	subCounts := map[string]int64{}
	var sc []struct {
		FeedID string `gorm:"column:feed_id"`
		N      int64  `gorm:"column:n"`
	}
	h.store.DB().Model(&models.Subscription{}).Select("feed_id, COUNT(*) AS n").Group("feed_id").Scan(&sc)
	for _, r := range sc {
		subCounts[r.FeedID] = r.N
	}

	now := time.Now().UTC()
	view := make([]FeedStatusRow, 0, len(rows))
	for i := range rows {
		f := &rows[i]
		row := FeedStatusRow{
			ID:           f.ID,
			Title:        f.Title,
			URL:          f.URL,
			ErrorMessage: f.ErrorMessage,
			FailCount:    f.FailCount,
			EntryCount:   entryCounts[f.ID],
			Subscribers:  subCounts[f.ID],
		}
		if row.Title == "" {
			row.Title = f.URL
		}
		if f.LastSuccessAt != nil {
			row.LastSuccessAt = humanAgo(now, *f.LastSuccessAt)
		}
		if f.LastFetchedAt != nil {
			row.LastFetchedAt = humanAgo(now, *f.LastFetchedAt)
		}
		if f.ErrorAt != nil {
			row.ErrorAt = humanAgo(now, *f.ErrorAt)
		}
		if f.NextRetryAt != nil {
			if f.NextRetryAt.After(now) {
				row.BackingOff = true
				row.NextRetryAt = humanAgo(now, *f.NextRetryAt)
			} else {
				row.NextRetryAt = "due"
			}
		} else {
			row.DueIn = "due"
		}
		view = append(view, row)
	}

	cspForData(c)
	c.Header("Content-Type", "text/html; charset=utf-8")
	_ = feedsTemplate.Execute(c.Writer, gin.H{"Feeds": view, "Now": now.Format("2006-01-02 15:04 UTC")})
}

// RefreshAll queues a poll for every feed that is not backing off.
//
// The answer reports what the scheduler accepted, not how many rows matched: a feed already in
// flight is skipped, and saying "queued: 1" for a poll that never happened is the kind of number
// that makes an operator stop trusting the page.
func (h *Organise) RefreshAll(c *gin.Context) {
	var feeds []models.Feed
	now := time.Now().UTC()
	if err := h.store.DB().Where("next_retry_at IS NULL OR next_retry_at <= ?", now).Find(&feeds).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 1500, "message": "Could not load the feeds"})
		return
	}

	queued := 0
	if h.sched != nil {
		queued = h.sched.RefreshNow(feeds)
	}
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": gin.H{"queued": queued, "total": len(feeds)}})
}

// ------------------------------------------------------------------ helpers

// humanAgo renders a timestamp as "5 minutes ago" or "in 5 minutes", which is what an operator
// scanning a status table needs.
func humanAgo(now, t time.Time) string {
	d := now.Sub(t)
	future := d < 0
	if future {
		d = -d
	}
	var text string
	switch {
	case d < time.Minute:
		text = "just now"
	case d < time.Hour:
		text = itoa(int(d.Minutes())) + " min"
	case d < 24*time.Hour:
		text = itoa(int(d.Hours())) + " h"
	default:
		text = itoa(int(d.Hours()/24)) + " d"
	}
	if text == "just now" {
		return text
	}
	if future {
		return "in " + text
	}
	return text + " ago"
}

// xmlEscape escapes the five characters that matter inside an attribute value.
func xmlEscape(s string) string {
	replacer := strings.NewReplacer(
		"&", "&amp;",
		"<", "&lt;",
		">", "&gt;",
		`"`, "&quot;",
		"'", "&apos;",
	)
	return replacer.Replace(s)
}
