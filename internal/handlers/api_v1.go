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
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"golang.org/x/net/html"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/hark/hark/internal/fetch"
	"github.com/hark/hark/internal/middleware"
	"github.com/hark/hark/internal/models"
	"github.com/hark/hark/internal/store"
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
	// View is the viewer's tab grouping (0..3), also per subscription.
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
	// IconStatus says whether a missing icon was looked for: "" (never probed), "ok", "missing"
	// or "failed". The settings pane uses it to tell "no icon" apart from "not checked yet"
	// instead of showing the same blank slot for both.
	IconStatus string `json:"iconStatus,omitempty"`
}

// APIEntry is one article in a list. `content` is omitted unless requested.
type APIEntry struct {
	ID        string `json:"id"`
	FeedID    string `json:"feedId"`
	FeedTitle string `json:"feedTitle"`
	// FeedImage is the subscription's icon, so a row can show the site mark beside the title.
	FeedImage string `json:"feedImage"`
	// SourceImage is the icon of the site this article comes from, resolved per host and cached.
	// Empty on a feed whose articles are all its own — the common case — so the client falls back
	// to FeedImage there. On an aggregator every row carries it, which is what makes a list of a
	// hundred different sites readable instead of a column of the same logo.
	SourceImage string `json:"sourceImage"`
	// SourceHost is the site the article comes from, for the tooltip and for the fallback mark
	// when its icon has not been resolved yet.
	SourceHost  string `json:"sourceHost"`
	Title       string `json:"title"`
	URL         string `json:"url"`
	Summary     string `json:"summary"`
	Author      string `json:"author"`
	PublishedAt string `json:"publishedAt"`
	Read        bool   `json:"read"`
	Starred     bool   `json:"starred"`
	// Image is a lead picture for the row, sized for a grid tile: the feed's own enclosure if it
	// has one, otherwise the first picture in the summary. Empty when the article carries none.
	//
	// It is the thumbnail, not the original. `imageFull` is what the lightbox opens.
	Image string `json:"image"`
	// ImageFull is the same picture at the publisher's size, for the full-size view. Empty when
	// Image is empty, and identical to Image when no smaller copy exists.
	ImageFull string `json:"imageFull"`
	// Images are the article's pictures at tile size, in document order, for the social timeline:
	// a Weibo post is up to nine pictures and a card that shows only the first throws the rest
	// away. Empty on a view that draws one picture per article, and on an article with none.
	Images []string `json:"images,omitempty"`
	// ImagesFull is the same list at the publisher's size, index for index. Empty whenever Images
	// is, and each element is identical to its `Images` counterpart when no smaller copy exists.
	ImagesFull []string `json:"imagesFull,omitempty"`
	// Video is the poster frame of a live photo or a video post: the still the source shows
	// before playback. Empty when the article carries no moving media.
	//
	// It is separate from Images on purpose. A live photo is one object that happens to have a
	// still, so listing the poster among the pictures draws the same moment twice — once as a
	// photograph, once as a video the timeline cannot play. It is also the only picture a post of
	// nothing but live photos has, which is why the wall and the row thumbnails fall back to it.
	Video string `json:"video,omitempty"`
	// Live reports that the media behind Video is a Weibo live photo rather than an ordinary
	// video. The client labels the frame differently for the two.
	Live bool `json:"live,omitempty"`
	// VideoKind is "livephoto", "video", "embed" or "" — what the player should expect when a
	// reader clicks the frame.
	VideoKind string `json:"videoKind,omitempty"`
	// VideoSrc is the playable address of that media. For a live photo the source page is what it
	// plays from; for a direct video file it is the file itself.
	VideoSrc string `json:"videoSrc,omitempty"`
	Content  string `json:"content,omitempty"`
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
	// NextCursor is the position of the last item, to pass back as `before`. Empty when the page
	// was not full.
	//
	// It carries the entry id alongside the timestamp (`<RFC3339>|<id>`) because a timestamp alone
	// is not a position. Aggregators and WeChat-to-RSS bridges publish several articles inside the
	// same second, and "strictly older than T" then drops the rest of that group — measured at 3
	// lost rows out of 1149 on a real 83-feed import. The id breaks the tie in the same order the
	// query sorts by.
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
	cspForData(c)
	c.JSON(status, body)
}

// ------------------------------------------------------------------ handler

// APIServer serves /api/v1.
type APIServer struct {
	db *gorm.DB
	// store is the same handle wrapped for the write paths that belong to the persistence layer.
	// Reads that need a query builder still go through db; the read-mark writer does not, because
	// the compatible surface writes the same rows and one copy of that SQL is enough.
	store *store.Store
	// sched is nil in tests that build the server without a fetch pipeline; Refresh then reports
	// zero queued rather than panicking.
	sched *fetch.Scheduler
	// service is the fetch service, used here only to read the per-host icon cache. Nil in tests
	// that build the server on its own; the lookup then returns nothing and rows fall back to the
	// subscription's icon.
	service *fetch.Service
}

// NewAPIServer wires the stable API.
func NewAPIServer(db *gorm.DB, sched *fetch.Scheduler) *APIServer {
	return &APIServer{db: db, store: store.New(db), sched: sched}
}

// WithService attaches the fetch service, which is where the per-host icon cache lives.
//
// A separate setter rather than a third argument: every existing test builds the server with two
// and none of them care about icons, and a nil service has to be a supported state rather than a
// panic.
func (h *APIServer) WithService(service *fetch.Service) *APIServer {
	h.service = service
	return h
}

// sourceIcons returns the cached icons for a set of publishing hosts.
//
// Missing rows come back as zero values, which the caller treats as "no icon yet" and falls back
// to the subscription's own mark.
func (h *APIServer) sourceIcons(hosts []string) map[string]models.SourceIcon {
	if h.service == nil {
		return map[string]models.SourceIcon{}
	}
	return h.service.SourceIcons(hosts)
}

// RefreshMine answers POST /api/v1/refresh: poll every feed this account follows, now.
//
// The list header's refresh button used to only reload the page it was showing, which reads as
// "check for new articles" and does nothing of the sort. This is what that button now calls.
//
// It answers immediately with a count and lets the scheduler do the fetching: a reader with 200
// feeds would otherwise hold a request open for minutes and hit the proxy timeout. The client
// re-reads the list once the fetches land.
func (h *APIServer) RefreshMine(c *gin.Context) {
	user := middleware.CurrentUser(c)

	var feeds []models.Feed
	if err := h.db.Table("feeds").
		Joins("JOIN subscriptions ON subscriptions.feed_id = feeds.id AND subscriptions.user_id = ?", user.ID).
		Select("feeds.*").
		Find(&feeds).Error; err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not load the feeds")
		return
	}

	queued := 0
	if h.sched != nil {
		queued = h.sched.RefreshNow(feeds)
	}
	c.JSON(http.StatusOK, gin.H{"queued": queued, "total": len(feeds)})
}

// unreadCounts reports the viewer's unread total per feed.
//
// One grouped query for the whole sidebar. The predicate is the same one scopeQuery uses; it lives
// here as a literal because the join shape differs (this one aggregates instead of filtering).
func (h *APIServer) unreadCounts(userID string) (map[string]int, error) {
	var rows []struct {
		FeedID string `gorm:"column:feed_id"`
		Count  int    `gorm:"column:count"`
	}
	err := h.db.Raw(`
		SELECT s.feed_id AS feed_id, COUNT(e.id) AS count
		FROM subscriptions s
		JOIN entries e ON e.feed_id = s.feed_id
		WHERE s.user_id = ?
		  AND `+store.UnreadOfSubscription+`
		GROUP BY s.feed_id
	`, userID).Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	out := make(map[string]int, len(rows))
	for _, r := range rows {
		out[r.FeedID] = r.Count
	}
	return out, nil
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

	if len(subs) == 0 {
		c.JSON(http.StatusOK, gin.H{"items": []APIFeed{}})
		return
	}

	// Two more queries for the whole list, not two per row: the feed rows and the unread counts are
	// both fetched in batches keyed by the subscription list. The per-row form this replaced was
	// 2N+1 round trips on a connection pool of one, so the sidebar's first paint grew linearly with
	// the number of subscriptions.
	feedIDs := make([]string, 0, len(subs))
	for i := range subs {
		feedIDs = append(feedIDs, subs[i].FeedID)
	}

	var feedRows []models.Feed
	if err := h.db.Where("id IN ?", feedIDs).Find(&feedRows).Error; err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not load the feeds")
		return
	}
	feeds := make(map[string]models.Feed, len(feedRows))
	for _, f := range feedRows {
		feeds[f.ID] = f
	}

	unreadByFeed, err := h.unreadCounts(user.ID)
	if err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not count unread entries")
		return
	}

	var out []APIFeed
	for i := range subs {
		sub := &subs[i]

		feed, ok := feeds[sub.FeedID]
		if !ok {
			// The subscription outlived its feed row. Skipping keeps the sidebar honest: a row with
			// no title, no address and no count is not a subscription the reader can act on.
			continue
		}

		item := APIFeed{
			ID:               feed.ID,
			Title:            feed.Title,
			URL:              feed.URL,
			SiteURL:          feed.SiteURL,
			Image:            proxyImageURL(feed.Image),
			Unread:           unreadByFeed[feed.ID],
			Category:         sub.Category,
			View:             sub.View,
			IsPrivate:        sub.IsPrivate,
			HideFromTimeline: sub.HideFromTimeline,
			Error:            feed.ErrorMessage,
			IconStatus:       feed.IconStatus,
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
//	view        numeric view (0..3); omitted or -1 means every view
//	unread      "true" for unread only, "false" for read only
//	starred     "true" for starred only
//	limit       1..100, default 30
//	before      cursor from a previous page
//	withContent "true" to include the body in each item
//	withImages  "true" to include every picture of an article (`images` / `imagesFull`), for the
//	            social timeline; omitted leaves them out and the payload stays one picture per row
func (h *APIServer) Entries(c *gin.Context) {
	user := middleware.CurrentUser(c)

	limit := 30
	if raw := c.Query("limit"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n > 0 && n <= 100 {
			limit = n
		}
	}

	q := h.scopeQuery(c, user.ID)

	if before := c.Query("before"); before != "" {
		if t, id, ok := parseEntryCursor(before); ok {
			// Ties are real: a feed that publishes three articles in one second would otherwise
			// lose two of them at every page boundary, because the cursor only named the second.
			if id != "" {
				q = q.Where(
					"(entries.published_at < ? OR (entries.published_at = ? AND entries.id < ?))",
					t, t, id,
				)
			} else {
				q = q.Where("entries.published_at < ?", t)
			}
		}
	}

	var rows []models.Entry
	// The id is part of the sort as well as the cursor: without a total order the same timestamp
	// can come back in a different order on the next query and either duplicate or skip rows.
	if err := q.Select("entries.*").
		Order("entries.published_at DESC, entries.id DESC").
		Limit(limit + 1).
		Scan(&rows).Error; err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not load entries")
		return
	}

	// One extra row is fetched to know whether another page exists; it is not returned.
	hasMore := len(rows) > limit
	if hasMore {
		rows = rows[:limit]
	}

	withContent := c.Query("withContent") == "true"
	items, err := h.assemble(user.ID, rows, assembleOptions{
		withContent: withContent,
		withImages:  c.Query("withImages") == "true",
	})
	if err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not load the article state")
		return
	}

	page := APIPage{Items: items}
	if hasMore && len(rows) > 0 {
		last := rows[len(rows)-1]
		page.NextCursor = formatEntryCursor(last.PublishedAt, last.ID)
	}
	c.JSON(http.StatusOK, page)
}

// scopeQuery builds the row set a list request selects, without paging.
//
// Shared by Entries, Unread and MarkScope so the three can never disagree about what "the current
// list" means: a count that came from a different filter than the list beside it is the kind of
// bug that looks like a caching problem for an hour.
func (h *APIServer) scopeQuery(c *gin.Context, userID string) *gorm.DB {
	q := h.db.Table("entries").
		Joins("JOIN subscriptions ON subscriptions.feed_id = entries.feed_id AND subscriptions.user_id = ?", userID)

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
	// -1 is "all views". Subscriptions store 0..3, so filtering on -1 would match nothing.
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
		q = q.Where(store.UnreadEntries, userID)
	case "false":
		q = q.Where(store.ReadEntries, userID)
	}

	if c.Query("starred") == "true" {
		// Joins takes the table and a condition, not a raw JOIN clause.
		q = q.Joins("JOIN collections ON collections.entry_id = entries.id AND collections.user_id = ?", userID)
	}
	return q
}

// Unread answers GET /api/v1/unread with the number of unread articles in the current scope.
//
// The list header used to print the unread count of the thirty rows it happened to have loaded,
// which read "4 未读" while the account had 1088. This is the number the header shows instead.
func (h *APIServer) Unread(c *gin.Context) {
	user := middleware.CurrentUser(c)

	var n int64
	q := h.scopeQuery(c, user.ID).
		Where(store.UnreadEntries, user.ID)
	if err := q.Count(&n).Error; err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not count unread entries")
		return
	}
	c.JSON(http.StatusOK, gin.H{"unread": n})
}

// MarkScope answers POST /api/v1/read-all: mark every article in the current scope read.
//
// The header's "mark all read" only touched the loaded page, so a reader with 900 unread saw the
// count drop by thirty and assumed the button was broken. This expands the same filter the list
// uses, server-side, in one statement.
func (h *APIServer) MarkScope(c *gin.Context) {
	user := middleware.CurrentUser(c)

	var req struct {
		Read *bool `json:"read"`
	}
	_ = c.ShouldBindJSON(&req)
	read := true
	if req.Read != nil {
		read = *req.Read
	}

	var ids []string
	q := h.scopeQuery(c, user.ID)
	if read {
		// Only the unread rows need a mark; re-marking a read one is a no-op that costs a scan.
		q = q.Where(store.UnreadEntries, user.ID)
	} else {
		q = q.Where(store.ReadEntries, user.ID)
	}
	if err := q.Pluck("entries.id", &ids).Error; err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not load entries")
		return
	}

	changed, err := h.applyReadScope(user.ID, ids, read)
	if err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not save read state")
		return
	}
	c.JSON(http.StatusOK, gin.H{"updated": changed})
}

// applyReadScope writes or clears read marks for a set of entry ids.
//
// Writes go in chunks: SQLite caps the number of bound parameters in one statement, and a scope
// with several thousand articles would otherwise fail with "too many SQL variables".
func (h *APIServer) applyReadScope(userID string, ids []string, read bool) (int, error) {
	return h.store.SetReadMarks(userID, ids, read)
}

// parseEntryCursor splits a `before` value into its timestamp and id parts.
//
// Two shapes are accepted: `<RFC3339>|<id>` from this server, and a bare RFC3339 timestamp, which
// clients built against the earlier contract still send. The bare form falls back to the
// tie-blind comparison rather than failing the request.
func parseEntryCursor(raw string) (time.Time, string, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return time.Time{}, "", false
	}
	ts, id, found := strings.Cut(raw, "|")
	t, err := time.Parse(time.RFC3339, ts)
	if err != nil {
		return time.Time{}, "", false
	}
	if !found {
		id = ""
	}
	return t, id, true
}

// formatEntryCursor renders the position of one row.
func formatEntryCursor(published time.Time, id string) string {
	return published.UTC().Format(time.RFC3339) + "|" + id
}

// assembleOptions says how much of each article the caller wants back.
type assembleOptions struct {
	// withContent includes the feed's body in each item.
	withContent bool
	// withImages includes every picture of an article, for the social timeline. Off elsewhere:
	// the list and the search view draw one picture per row, and an array nothing reads is bytes
	// on every page.
	withImages bool
}

// assemble turns entry rows into API items with their per-viewer state.
//
// Three queries total, regardless of how many entries: feeds, read marks and stars are fetched in
// batches rather than per row.
//
// The error is returned rather than swallowed. Treating a failed read-mark query as "nothing is
// read" answers 200 with every article unread, which the reader sees as their own marks being lost
// — the kind of defect that gets blamed on a cache and never reported.
func (h *APIServer) assemble(userID string, rows []models.Entry, opts assembleOptions) ([]APIEntry, error) {
	if len(rows) == 0 {
		return []APIEntry{}, nil
	}

	feedIDs := make([]string, 0, len(rows))
	entryIDs := make([]string, 0, len(rows))
	for i := range rows {
		feedIDs = append(feedIDs, rows[i].FeedID)
		entryIDs = append(entryIDs, rows[i].ID)
	}

	feeds := map[string]models.Feed{}
	var feedRows []models.Feed
	if err := h.db.Where("id IN ?", feedIDs).Find(&feedRows).Error; err != nil {
		return nil, err
	}
	for _, f := range feedRows {
		feeds[f.ID] = f
	}

	read := map[string]bool{}
	var reads []models.EntryRead
	if err := h.db.Where("user_id = ? AND entry_id IN ?", userID, entryIDs).Find(&reads).Error; err != nil {
		return nil, err
	}
	for _, r := range reads {
		read[r.EntryID] = true
	}

	starred := map[string]bool{}
	var stars []models.Collection
	if err := h.db.Where("user_id = ? AND entry_id IN ?", userID, entryIDs).Find(&stars).Error; err != nil {
		return nil, err
	}
	for _, s := range stars {
		starred[s.EntryID] = true
	}

	// One query for every publishing host on this page, so an aggregator list costs the same as
	// an ordinary one. The map is keyed by host because that is what the rows carry.
	sourceHosts := make([]string, 0, len(rows))
	for i := range rows {
		if host := rows[i].SourceHost; host != "" {
			sourceHosts = append(sourceHosts, host)
		}
	}
	sourceIcons := h.sourceIcons(sourceHosts)

	out := make([]APIEntry, 0, len(rows))
	for i := range rows {
		e := &rows[i]
		// The lead picture goes through the same rewrite as an icon: the hosts that refuse a
		// foreign Referer refuse it for article pictures too, and a picture view made of broken
		// boxes is worse than the extra hop through this server.
		//
		// The grid gets the CDN's smaller copy; the full-size view keeps the original. Both go
		// through the proxy rewrite, so a hotlink-protected host is served the same way in both.
		var lead string
		var pics []string
		// The poster frame of a live photo or a video post is the still the source shows, and it
		// is never part of the picture list: it belongs to the media it announces.
		moving := movingMediaOf(e.Content)
		if opts.withImages {
			// One scan answers both questions: the timeline needs the list, and the list starts
			// with the same picture the single-image views use.
			pics = leadImages(e.Media, e.Description, e.Content, maxEntryImages)
			if len(pics) > 0 {
				lead = pics[0]
			}
		} else {
			lead = leadImage(e.Media, e.Description, e.Content)
		}
		// A post made only of live photos has no <img> at all, and a video post usually has none
		// either; its poster is the one picture it has, so every caller gets the same fallback.
		// Before this sat inside the `withImages` arm, so `/api/v1/entries` (which asks for no
		// list) and the search results reported an empty `image` for exactly the posts that have
		// nothing but a poster.
		if moving.Poster != "" && (len(pics) == 0 || lead == "") {
			lead = moving.Poster
			if opts.withImages && len(pics) == 0 {
				pics = []string{moving.Poster}
			}
		}
		// A poster that also appears in pictures is the same post's only picture when pictures is
		// just the poster itself; that one stays, and `video` beside it is what the client draws.
		videoPosterURL := moving.Poster
		item := APIEntry{
			ID:          e.ID,
			FeedID:      e.FeedID,
			FeedTitle:   feeds[e.FeedID].Title,
			FeedImage:   proxyImageURL(feeds[e.FeedID].Image),
			SourceHost:  e.SourceHost,
			SourceImage: proxyImageURL(sourceIcons[e.SourceHost].Image),
			Title:       e.Title,
			URL:         e.URL,
			Summary:     e.Description,
			Author:      e.Author,
			PublishedAt: e.PublishedAt.UTC().Format(time.RFC3339),
			Read:        read[e.ID],
			Starred:     starred[e.ID],
			Image:       proxyImageURL(thumbImage(lead)),
			ImageFull:   proxyImageURL(lead),
		}
		if len(pics) > 0 {
			// A post whose only picture is the poster of its own live photo draws that frame with
			// the live marker on it. Listing it again as a picture would draw the same moment
			// twice: once as a still the reader can open, once as the frame of a video.
			if videoPosterURL != "" && len(pics) == 1 && pics[0] == videoPosterURL {
				pics = nil
			}
		}
		if len(pics) > 0 {
			item.Images = make([]string, len(pics))
			item.ImagesFull = make([]string, len(pics))
			for j, src := range pics {
				item.Images[j] = proxyImageURL(thumbImage(src))
				item.ImagesFull[j] = proxyImageURL(src)
			}
		}
		item.Video = proxyImageURL(thumbImage(videoPosterURL))
		item.Live = moving.Live
		item.VideoKind = moving.Kind
		item.VideoSrc = moving.Src
		// An untitled entry is better identified by its link than by an empty row.
		if item.Title == "" {
			item.Title = e.URL
		}
		if opts.withContent {
			item.Content = e.Content
			if item.Content == "" {
				item.Content = e.ReadabilityContent
			}
			// The body's pictures get the same proxy rewrite as the lead picture. A reading pane
			// loads them from the browser, and the hosts that refuse a foreign Referer refuse the
			// READER's Referer just as readily as the publisher's — a Weibo body would open as a
			// column of broken boxes, one per picture, in a pane that otherwise renders fine.
			item.Content = proxyInlineImages(item.Content)
		}
		out = append(out, item)
	}
	return out, nil
}

// mediaItem mirrors the JSON the fetcher stores in Entry.Media.
type mediaItem struct {
	URL  string `json:"url"`
	Type string `json:"type"`
}

// leadImage picks one picture for a list row.
//
// Enclosures come first because a podcast or a photo feed states its lead image explicitly. Only
// then does the summary get scanned, and only until the first usable <img>: a row shows one
// thumbnail, and tokenising every summary to the end would cost more than the feature is worth.
//
// The scan is a tokenizer rather than a regular expression. `<img[^>]+src=...` matches the "src"
// inside "data-src" first, so a lazy-loaded image (the common case in modern feeds) resolved to the
// placeholder instead of the picture, and an attribute value containing ">" made the pattern miss
// the tag entirely. golang.org/x/net/html is already a dependency for feedtext and icon parsing.
//
// Decorative glyphs are skipped rather than taken as the picture. Weibo writes its inline cards as
// `<span class="url-icon"><img style="width:1rem" src="…/timeline_card_small_video_default.png">`,
// and Bilibili writes an emote as `<img alt="[妙啊]" src="…/bfs/emote/…png">`; both are punctuation
// inside a sentence, not a picture of the article. Taking the first one put a 42px blue camera in
// the thumbnail slot of thirty entries — in a masonry card it is blown up to the full column width
// and reads as a rendering bug. Skipping them also finds the real picture behind them: of the 36
// entries affected, 32 resolve to the next image in the body or to the video poster.
func leadImage(media, description, content string) string {
	if pics := leadImages(media, description, content, 1); len(pics) > 0 {
		return pics[0]
	}
	// A video post has no <img> of its own but usually states a poster frame. It is a real picture
	// of the article, so it is the last resort before leaving the slot empty.
	return videoPoster(content)
}

// leadImages collects the pictures of one article, in document order.
//
// The list view needs one, the social timeline needs all of them: a Weibo post is up to nine
// pictures, and a card that shows only the first throws the rest away. The cap is nine because that
// is the most the timeline's grid draws; a tenth would be an image nobody can see.
//
// Order is enclosure first (the feed stated it explicitly), then the summary, then the body, and
// duplicates are dropped: the same picture usually appears in both the description and the content.
func leadImages(media, description, content string, limit int) []string {
	if limit <= 0 {
		return nil
	}
	out := make([]string, 0, limit)
	seen := make(map[string]struct{}, limit)

	add := func(src string) bool {
		src = strings.TrimSpace(src)
		if src == "" {
			return len(out) >= limit
		}
		if _, dup := seen[src]; dup {
			return false
		}
		seen[src] = struct{}{}
		out = append(out, src)
		return len(out) >= limit
	}

	var items []mediaItem
	if media != "" && json.Unmarshal([]byte(media), &items) == nil {
		for _, item := range items {
			if item.URL == "" {
				continue
			}
			if item.Type == "" || strings.HasPrefix(strings.ToLower(item.Type), "image/") {
				if add(item.URL) {
					return out
				}
			}
		}
	}

	for _, source := range []string{description, content} {
		for _, src := range imageSrcs(source, limit-len(out)) {
			if add(src) {
				return out
			}
		}
	}
	return out
}

// imageSrcs returns up to `limit` picture sources from a fragment, in order.
//
// The scan starts at the first "<" rather than at the first "<img": the fragment below the cut is
// what follows it, and a picture written as `<a><img>` would still be found either way, but a body
// whose first tag is a `<div>` used to be skipped in its entirety by a marker that assumed the
// first picture opens the string. The tokenizer visits every tag from the cut; only img ones count.
func imageSrcs(fragment string, limit int) []string {
	if limit <= 0 {
		return nil
	}
	at := strings.Index(fragment, "<")
	if at < 0 {
		return nil
	}

	out := make([]string, 0, limit)
	z := html.NewTokenizer(strings.NewReader(fragment[at:]))
	for {
		switch z.Next() {
		case html.ErrorToken:
			return out
		case html.StartTagToken, html.SelfClosingTagToken:
			name, hasAttr := z.TagName()
			if string(name) != "img" || !hasAttr {
				continue
			}
			var src, style, class, alt string
			for {
				key, val, more := z.TagAttr()
				switch string(key) {
				case "src":
					src = string(val)
				case "style":
					style = string(val)
				case "class":
					class = string(val)
				case "alt":
					alt = string(val)
				}
				if !more {
					break
				}
			}
			if isDecorativeGlyph(src, style, class, alt) {
				continue
			}
			if src = strings.TrimSpace(src); src != "" {
				out = append(out, src)
			}
			if len(out) >= limit {
				return out
			}
		}
	}
}

// firstImageSrc returns the src of the first <img> in a fragment that is a picture, or "".
func firstImageSrc(fragment string) string {
	if srcs := imageSrcs(fragment, 1); len(srcs) > 0 {
		return srcs[0]
	}
	return ""
}

// isDecorativeGlyph reports whether an <img> is punctuation in a sentence rather than a picture.
//
// Three shapes, all measured on the fixture database rather than guessed:
//
//	style="width: 1rem;height: 1rem"   Weibo's inline card icon (42 of the 46 glyphs found)
//	class="url-icon" / "icon-link"     the same icon, in the two wrappers Weibo uses
//	alt="[妙啊]" on a /bfs/emote/ path  a Bilibili emote, which the site itself renders as text
//
// The alt test is paired with the path on purpose: a real picture can carry alt text too (58 of
// them carry "图片"), and an entry whose only image is a picture with a bracketed alt should keep
// it. The bracket plus the emote path is what identifies the glyph.
func isDecorativeGlyph(src, style, class, alt string) bool {
	// Weibo's card icon and Bilibili's emote are the same thing in two spellings: a picture that
	// sits inside a sentence at the size of that sentence's type. The size is a second signal, not
	// the first one, because a caption thumbnail in a real article can be 20px too. What separates
	// them is what the tag *is*: an icon is written with an icon class or on an icon-sized CDN path,
	// and a 1rem image is only treated as an icon when it is one of those. A picture sized 16px
	// with no other mark keeps its place, which is what an article's own figure does.
	lowered := strings.ToLower(class)
	if hasClass(lowered, "url-icon") || hasClass(lowered, "icon-link") {
		return true
	}
	if isSmallFixedSize(style) && (hasClass(lowered, "icon") || isIconAsset(src)) {
		return true
	}
	return isBracketedAlt(alt) && strings.Contains(strings.ToLower(src), "/emote/")
}

// hasClass reports whether a class attribute contains exact word `name`. Substring matching hid
// every picture under a wrapper called `link-icon-card`, which is not a class the source ever wrote.
func hasClass(class, name string) bool {
	for _, word := range strings.Fields(class) {
		if word == name {
			return true
		}
	}
	return false
}

// iconAssetMarkers name the pictures that are UI furniture rather than content.
//
// The same list lives in `webapp/src/lib/sanitize.ts` as `ICON_ASSETS`. The two must hold the same
// strings: the server decides what reaches the list and the picture wall, the client decides what
// reaches the reading column, and a marker present on one side only makes a glyph disappear from
// one surface and survive in the other. Change both together.
var iconAssetMarkers = []string{"interface_icon", "_icon.", "icon_", "timeline_card"}

// isIconAsset reports a CDN path whose file name states it is a UI icon. Sources name these
// explicitly and consistently: `timeline_card_small_video_default.png`, `_icon.png`, `icon_*.gif`.
func isIconAsset(src string) bool {
	lowered := strings.ToLower(src)
	slash := strings.LastIndexByte(lowered, '/')
	if slash >= 0 {
		lowered = lowered[slash+1:]
	}
	for _, marker := range iconAssetMarkers {
		if strings.Contains(lowered, marker) {
			return true
		}
	}
	return false
}

// isSmallFixedSize reports whether an inline style pins the picture to a text-sized box.
//
// The answer is the small side, read as a CSS length in pixels and capped a little above one line
// of text. Two earlier shapes of this test were wrong in opposite directions, and the fixture
// database has entries on both sides:
//
//	strings.Contains(style, "1rem")   a substring test. A real picture written as
//	                                  `width: 1.5rem` has "1rem" inside "1.5rem" and vanished from
//	                                  every list, picture wall and timeline; so did `10rem` and
//	                                  `21rem`, which is the width of a full-width photo.
//	first declared length only        `max-width: 21rem; width: auto` reports 21rem and hides a
//	                                  picture that has no small dimension at all.
//
// So every declared length is read, and a picture is a glyph when *some* side of it is a unit
// length at or below the cap. Properties that only bound a side (max-width, min-width) count as
// well: `max-height: 1rem` still keeps the picture inside one line. A bare number is not a CSS
// length and is ignored, because no feed writes one and `width: 1` would read as one pixel.
func isSmallFixedSize(style string) bool {
	const textBox = 80.0
	smallest := 0.0
	for _, decl := range strings.Split(style, ";") {
		name, value, found := strings.Cut(decl, ":")
		if !found {
			continue
		}
		name = strings.TrimSpace(strings.ToLower(name))
		if !strings.HasSuffix(name, "width") && !strings.HasSuffix(name, "height") {
			continue
		}
		for _, part := range strings.Fields(strings.ToLower(value)) {
			pixels, declared, ok := cssPixels(part)
			if !ok || !declared {
				continue
			}
			if pixels < smallest || smallest == 0 {
				smallest = pixels
			}
		}
	}
	return smallest > 0 && smallest <= textBox
}

// cssPixels converts one CSS length to pixels, reporting false for anything that is not a fixed
// length. Percentages, `auto` and `calc(...)` are reported false: none of them is smaller than a
// sentence by definition, and guessing would hide real pictures. The viewport units are false for
// the same reason. The font units (`rem`, `em`, `ex`, `ch`) are true, read at the default body size
// — see the table below for why relative does not mean unknowable.
//
// The unit is matched longest-first and must be the only one: `1.5rem` ends in both "rem" and "em",
// and taking the shorter suffix parsed "1.5r" as the number, rejected it, and let the 1.5rem branch
// fall through to "not a length".
func cssPixels(value string) (pixels float64, declared bool, ok bool) {
	units := []struct {
		suffix string
		scale  float64
	}{
		// Font-relative units are read at the default 16px body size. They are relative to the
		// element's inherited font size, which this code cannot know, but a glyph declared in `em`
		// is a glyph at any plausible body size: `width: 1.5em` is 24px on a 16px page and 36px on
		// a 24px one, and neither is a picture across a column. Reading them as non-lengths hidden
		// every em-sized icon the sources write in that spelling.
		{"px", 1}, {"rem", 16}, {"em", 16}, {"ex", 8}, {"ch", 8.8},
		{"pt", 4.0 / 3.0}, {"pc", 16}, {"in", 96}, {"cm", 96 / 2.54}, {"mm", 96 / 25.4},
	}
	value = strings.ToLower(strings.Trim(strings.TrimSpace(value), `"'!`))
	if value == "0" || value == "0px" || value == "0rem" || value == "0em" {
		return 0, true, true
	}
	for _, unit := range units {
		if !strings.HasSuffix(value, unit.suffix) {
			continue
		}
		number, err := strconv.ParseFloat(strings.TrimSuffix(value, unit.suffix), 64)
		if err != nil {
			return 0, false, false
		}
		return number * unit.scale, true, true
	}
	// A bare number is a unitless length in quirks mode: declared, but not measurable.
	if _, err := strconv.ParseFloat(value, 64); err == nil {
		return 0, true, false
	}
	return 0, false, false
}

// isBracketedAlt matches the short "[大笑]" form a chat emote carries.
func isBracketedAlt(alt string) bool {
	alt = strings.TrimSpace(alt)
	if len(alt) < 3 || alt[0] != '[' || alt[len(alt)-1] != ']' {
		return false
	}
	// The inner text is a name, not a sentence: eight runes covers every emote in the fixtures
	// while a bracketed caption like "[图片][图片]" stays longer and is not matched.
	return len([]rune(alt[1:len(alt)-1])) <= 8
}

// movingMedia is the first <video> of a fragment: its poster frame and its source.
//
// A Weibo live photo is written as `<video src="https://video.weibo.com/media/play?livephoto=…"
// poster="…jpg">`: the still the post shows and the clip behind it, in one tag. The poster is a
// real picture but not an extra one — it is the same moment the timeline already draws — so the
// caller keeps it out of `images` and reports it as `video` instead.
type movingMedia struct {
	Poster string
	Src    string
	// Live reports a Weibo live photo, which is a still that plays a clip, as opposed to a video
	// file or an embedded player.
	Live bool
	// Kind is the playback family: "livephoto", "video" or "embed".
	Kind string
}

// livePhotoMarker appears in the query string of every Weibo live photo's src.
const livePhotoMarker = "livephoto="

// movingMediaOf reads the first <video> of a fragment. An empty result means the article has none.
func movingMediaOf(fragment string) movingMedia {
	lower := strings.ToLower(fragment)
	at := strings.Index(lower, "<video")
	if at < 0 {
		return movingMedia{}
	}

	var media movingMedia
	sawVideo := false
	z := html.NewTokenizer(strings.NewReader(fragment[at:]))
	for {
		switch z.Next() {
		case html.ErrorToken:
			return finishMovingMedia(media)
		case html.StartTagToken, html.SelfClosingTagToken:
			name, hasAttr := z.TagName()
			switch string(name) {
			case "video":
				if sawVideo {
					continue
				}
				sawVideo = true
				if hasAttr {
					for {
						key, val, more := z.TagAttr()
						switch string(key) {
						case "poster":
							media.Poster = strings.TrimSpace(string(val))
						case "src", "data-src":
							// `data-src` is the lazy-loading spelling; a browser reads it the same
							// way it reads `src` once the element is in view.
							if media.Src == "" {
								media.Src = strings.TrimSpace(string(val))
							}
						}
						if !more {
							break
						}
					}
				}
			case "source":
				// A `<video>` whose address sits in a child `<source>` has no `src` of its own, so
				// reading the opening tag alone reported an embed where a file was meant. Only a
				// source that belongs to the video just seen counts: an unrelated `<source>` before
				// it is a different element.
				if !sawVideo || media.Src != "" || !hasAttr {
					continue
				}
				for {
					key, val, more := z.TagAttr()
					if string(key) == "src" {
						media.Src = strings.TrimSpace(string(val))
					}
					if !more {
						break
					}
				}
			}
		}
	}
}

// finishMovingMedia settles the two derived fields from the address that was found.
func finishMovingMedia(media movingMedia) movingMedia {
	media.Live = strings.Contains(strings.ToLower(media.Src), livePhotoMarker)
	switch {
	case media.Live:
		media.Kind = "livephoto"
	case media.Src != "":
		media.Kind = "video"
	default:
		media.Kind = "embed"
	}
	return media
}

// videoPoster returns the poster frame of the first <video> in a fragment, or "".
func videoPoster(fragment string) string {
	return movingMediaOf(fragment).Poster
}

// proxyInlineURL is proxyImageURL with no special-case for already-relative addresses: a body may
// hold any string, and an empty or relative one is returned untouched.
func proxyInlineURL(raw string) string {
	if raw == "" || !strings.HasPrefix(raw, "http") {
		return raw
	}
	return proxyImageURL(raw)
}

// Entry answers GET /api/v1/entries/:id with one article and its stored full text.
//
// The lookup goes through scopeQuery so the ownership rule is the same one the list uses: an
// entry outside the caller's subscriptions answers 404 rather than leaking a shared row.
func (h *APIServer) Entry(c *gin.Context) {
	user := middleware.CurrentUser(c)

	var entry models.Entry
	err := h.scopeQuery(c, user.ID).
		Where("entries.id = ?", c.Param("id")).
		Select("entries.*").
		Scan(&entry).Error
	if err != nil || entry.ID == "" {
		fail(c, http.StatusNotFound, "not_found", "No such entry")
		return
	}

	items, err := h.assemble(user.ID, []models.Entry{entry}, assembleOptions{withContent: true})
	if err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not load the article state")
		return
	}
	detail := APIEntryDetail{Content: entry.Content, FullText: entry.ReadabilityContent}
	if len(items) > 0 {
		detail.Entry = items[0]
		// `assemble` already rewrote this same body: `detail.Content` is read from the same column
		// the item's copy came from, so it holds the same bytes. Rewriting a second time cost a
		// full tokenizer pass per request and changed nothing — the rewrite is idempotent because
		// a proxied address no longer looks like one that needs proxying.
		detail.Content = itemContent(detail.Content, items[0])
	}
	c.JSON(http.StatusOK, detail)
}

// itemContent returns the assembled body for a detail response, falling back to rewriting the raw
// one only when the two are not the same article.
//
// The fallback is what keeps this correct rather than merely faster: `assemble` drops an empty body
// in favour of the extracted full text, so the item's copy can differ from the column this handler
// read. In that case the raw copy has not been rewritten yet and still needs the pass.
func itemContent(raw string, item APIEntry) string {
	if item.Content != "" && (item.Content == raw || raw == "") {
		return item.Content
	}
	return proxyInlineImages(raw)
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

	// scopeQuery, not a hand-built join: a feed marked "never in any aggregate" or one excluded as
	// private has to stay out of search too, and that rule lives in one place.
	like := "%" + term + "%"
	var rows []models.Entry
	err := h.scopeQuery(c, user.ID).
		Where("entries.title LIKE ? OR entries.description LIKE ?", like, like).
		Select("entries.*").
		Order("entries.published_at DESC, entries.id DESC").
		Limit(50).
		Scan(&rows).Error
	if err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not run the search")
		return
	}
	items, err := h.assemble(user.ID, rows, assembleOptions{})
	if err != nil {
		fail(c, http.StatusInternalServerError, "db_error", "Could not load the article state")
		return
	}
	c.JSON(http.StatusOK, APIPage{Items: items})
}

// maxEntryImages caps the pictures one article contributes to the social timeline.
//
// Nine is the most the timeline's grid draws for one post — the same number a Weibo post can carry
// — so a tenth would be an image nobody can see, and every one of them is a URL in the payload.
const maxEntryImages = 9
