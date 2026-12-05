package fetch

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/url"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/hark/hark/internal/feed"
	"github.com/hark/hark/internal/feedtext"
	"github.com/hark/hark/internal/icon"
	"github.com/hark/hark/internal/models"
)

// backoffSteps are the waits after consecutive failures, in minutes. After the last step the wait
// stays at the final value: a site that has been down for a week may come back, so the poll is
// slowed rather than stopped.
var backoffSteps = []int{5, 15, 30, 60, 120, 240, 480}

// backoffDelay returns how long to wait before retrying after n consecutive failures.
func backoffDelay(failCount int) time.Duration {
	if failCount <= 0 {
		return 0
	}
	idx := failCount - 1
	if idx >= len(backoffSteps) {
		idx = len(backoffSteps) - 1
	}
	return time.Duration(backoffSteps[idx]) * time.Minute
}

// Service owns the feed lifecycle: resolving a URL, creating a feed row, and polling.
type Service struct {
	db      *gorm.DB
	fetcher *Fetcher
	// interval is the default schedule for a feed that has no override.
	interval time.Duration

	// Icon probing. A nil resolver disables it, which is what every test that does not care about
	// icons gets, and what HARK_ICON_FETCH_ENABLED=false produces at run time.
	icons      *icon.Resolver
	iconRSSHub string
	iconRetry  time.Duration

	// iconQueue carries feed ids whose icon should be probed off the request path. A subscribe
	// must not wait on a second network round trip, but the row still deserves a probe before the
	// next poll interval comes round.
	iconQueue chan string
	iconOnce  sync.Once

	// sourceQueue carries publishing hosts whose icon should be probed. One aggregator feed names
	// a hundred sites, so this queue is longer-lived than the feed one and is drained strictly one
	// host at a time: it runs beside the poll workers and must not become a burst of requests.
	sourceQueue chan string
}

// NewService wires the fetch service.
func NewService(db *gorm.DB, fetcher *Fetcher, interval time.Duration) *Service {
	return &Service{db: db, fetcher: fetcher, interval: interval}
}

// IconOptions configures icon probing.
//
// Passed separately from NewService so the many call sites that do not exercise icons stay
// unchanged, and so a nil Resolver is an explicit "off" rather than a missing argument.
type IconOptions struct {
	// Resolver does the lookup. Nil disables probing.
	Resolver *icon.Resolver
	// RSSHub is the configured instance. A site URL on it is an instance address rather than the
	// publisher's site, so probing it would store the instance's own icon.
	RSSHub string
	// Retry is how long a "missing" verdict is trusted before the site is asked again.
	Retry time.Duration
}

// SetIcons turns on icon probing and starts its queue.
func (s *Service) SetIcons(opts IconOptions) {
	s.icons = opts.Resolver
	s.iconRSSHub = strings.TrimRight(opts.RSSHub, "/")
	s.iconRetry = opts.Retry
	if s.iconRetry <= 0 {
		s.iconRetry = 30 * 24 * time.Hour
	}
	if s.icons == nil {
		return
	}
	s.iconOnce.Do(func() {
		// Buffered so a burst of subscribes never blocks; a dropped id is picked up by the next
		// poll or the startup backfill, so losing one is not a correctness problem.
		s.iconQueue = make(chan string, 256)
		go s.drainIconQueue()
		s.sourceQueue = make(chan string, 1024)
		go s.drainSourceQueue()
	})
}

// queueIconProbe asks for a background probe of one feed, dropping the request when the queue is
// full. Used on the request path, where blocking is not acceptable.
func (s *Service) queueIconProbe(feedID string) {
	if s.iconQueue == nil {
		return
	}
	select {
	case s.iconQueue <- feedID:
	default:
		// The queue is full. The row will be picked up by the poll or the backfill instead.
	}
}

// drainIconQueue probes queued feeds one at a time.
//
// One at a time on purpose: this runs alongside the poll workers, and a subscribe storm (an OPML
// import) must not add a burst of site requests on top of the ones the import is already making.
func (s *Service) drainIconQueue() {
	for feedID := range s.iconQueue {
		ctx, cancel := context.WithTimeout(context.Background(), iconProbeTimeout)
		var row models.Feed
		if err := s.db.First(&row, "id = ?", feedID).Error; err == nil {
			s.probeIconIfDue(ctx, &row, time.Now().UTC())
		}
		cancel()
	}
}

// iconProbeTimeout bounds one queued probe. Shorter than a feed poll: an icon is decoration, and
// a site that will not answer in this window can be tried again on the next poll.
const iconProbeTimeout = 10 * time.Second

// queueSourceProbe asks for a background probe of one publishing host.
//
// Dropped when the queue is full, like the feed queue: a host that misses its turn is retried the
// next time an article from it is stored, and the startup backfill covers the rest.
func (s *Service) queueSourceProbe(host string) {
	if s.sourceQueue == nil || host == "" {
		return
	}
	select {
	case s.sourceQueue <- host:
	default:
	}
}

// drainSourceQueue resolves the icon of one publishing host at a time.
//
// Strictly serial: an aggregator feed can name a hundred hosts, and running them concurrently
// beside the poll workers would multiply the outbound request rate by the worker count. A host is
// looked up once and cached in source_icons, so the cost is paid per site, not per article.
func (s *Service) drainSourceQueue() {
	for host := range s.sourceQueue {
		ctx, cancel := context.WithTimeout(context.Background(), iconProbeTimeout)
		s.probeSourceIcon(ctx, host)
		cancel()
	}
}

// probeSourceIcon resolves and stores one host's icon.
//
// The status field works like the feed's: "missing" is settled for the retry window, "failed" is
// retried, and the row exists either way so the render path can tell "no icon" from "not looked".
func (s *Service) probeSourceIcon(ctx context.Context, host string) {
	if s.icons == nil || host == "" {
		return
	}

	now := time.Now().UTC()
	var row models.SourceIcon
	err := s.db.First(&row, "host = ?", host).Error
	if err != nil {
		row = models.SourceIcon{Host: host}
	}
	if row.Status == models.IconStatusOK && row.Image != "" {
		return
	}
	if row.Status == models.IconStatusMissing && row.CheckedAt != nil &&
		now.Before(row.CheckedAt.Add(s.iconRetry)) {
		return
	}
	if row.Status == models.IconStatusFailed && row.CheckedAt != nil &&
		now.Before(row.CheckedAt.Add(backoffDelay(row.FailCount))) {
		return
	}

	// The scheme is assumed, because a host on its own carries none. https first: it is what a
	// site with an icon serves. The http retry is not politeness — a minority of sites, including
	// the loopback fixtures in the tests, answer only in the clear, and a single failed attempt
	// would mark them "failed" and then retry on the backoff schedule for nothing.
	result, resolveErr := s.icons.Resolve(ctx, "https://"+host+"/")
	if resolveErr != nil {
		result, resolveErr = s.icons.Resolve(ctx, "http://"+host+"/")
	}

	record := models.SourceIcon{Host: host, CheckedAt: &now}
	switch {
	case resolveErr != nil:
		record.Status = models.IconStatusFailed
		record.FailCount = row.FailCount + 1
		log.Printf("icon: %s: %v", host, resolveErr)
	case result.URL == "":
		record.Status = models.IconStatusMissing
	default:
		record.Status = models.IconStatusOK
		record.Image = result.URL
	}

	// Upserted rather than updated: the row does not exist on the first probe, and an Update on a
	// missing row affects nothing while reporting success.
	upsert := s.db.Clauses(clause.OnConflict{
		Columns: []clause.Column{{Name: "host"}},
		DoUpdates: clause.AssignmentColumns([]string{
			"image", "status", "fail_count", "checked_at", "updated_at",
		}),
	}).Create(&record)
	if upsert.Error != nil {
		log.Printf("icon: %s: could not record the outcome: %v", host, upsert.Error)
	}
}

// queueSourceProbes asks for icon lookups for the publishing hosts of one feed's articles.
//
// One query per poll, not one per row: an aggregator feed names a hundred hosts, and asking for
// each in turn would turn a single feed refresh into a hundred lookups on the request path. The
// LEFT JOIN skips hosts already resolved, so a steady-state poll queues nothing.
func (s *Service) queueSourceProbes(feedID string) {
	if s.sourceQueue == nil {
		return
	}
	var hosts []string
	err := s.db.Table("entries").
		Select("DISTINCT entries.source_host").
		Joins("LEFT JOIN source_icons ON source_icons.host = entries.source_host").
		Where("entries.feed_id = ? AND entries.source_host != ''", feedID).
		Where("source_icons.host IS NULL OR source_icons.status <> ?", models.IconStatusOK).
		Pluck("entries.source_host", &hosts).Error
	if err != nil {
		return
	}
	for _, host := range hosts {
		s.queueSourceProbe(host)
	}
}

// SourceIcons returns the cached icons for a set of hosts, keyed by host.
//
// Used by the list endpoint so a page of rows costs one query, not one per row.
func (s *Service) SourceIcons(hosts []string) map[string]models.SourceIcon {
	out := map[string]models.SourceIcon{}
	if len(hosts) == 0 {
		return out
	}
	var rows []models.SourceIcon
	if err := s.db.Where("host IN ?", hosts).Find(&rows).Error; err != nil {
		return out
	}
	for _, r := range rows {
		out[r.Host] = r
	}
	return out
}

// ErrAlreadySubscribed reports a duplicate subscribe.
var ErrAlreadySubscribed = errors.New("already subscribed")

// ErrFeedUnavailable wraps a problem reaching or parsing the feed.
var ErrFeedUnavailable = errors.New("the feed could not be loaded")

// StoreURL is the form a subscription is saved under, so callers that need to compare against the
// feeds table (the OPML importer does) use the same spelling the subscribe path writes.
func (s *Service) StoreURL(raw string) string {
	return s.fetcher.StoreURL(raw)
}

// SubscribeOptions tunes one subscribe.
type SubscribeOptions struct {
	// KeepOnFailure writes the feed row even when the address cannot be read right now, and returns
	// it with ErrorMessage set.
	//
	// An import uses this. Whether a source answers today is not a property of the subscription the
	// reader asked for: a moved host, an expired credential or a network this server cannot reach
	// are all repairable, and the row is the only place the address can be repaired from. Dropping
	// the entry leaves the reader with nothing to edit and no record that the source existed.
	//
	// It does not cover a broken document: that is decided while parsing the file, before any of
	// this runs.
	KeepOnFailure bool
	// Title is the title to store when the fetch produced none. An unreachable address has no
	// document to read a title from, and an untitled row is unrecognisable in the sidebar.
	Title string
}

// Subscribe resolves a URL, creates the feed when it is new, and returns the row.
//
// A feed that already exists by URL is reused rather than re-fetched: several users following the
// same site share one row (and one poll), which is what keeps the scheduler cheap.
//
// This is the strict form: an address that cannot be read is an error and no row is written.
func (s *Service) Subscribe(ctx context.Context, rawURL string) (*models.Feed, error) {
	return s.SubscribeWithOptions(ctx, rawURL, SubscribeOptions{})
}

// SubscribeWithOptions is Subscribe with the failure policy made explicit.
//
// With KeepOnFailure the row is written even when the address fails, and the returned row carries
// the reason in ErrorMessage instead of the call failing. The row is otherwise ordinary — same
// table, same scheduler — so the next poll retries it on the usual backoff and a source that comes
// back needs nothing from the reader.
func (s *Service) SubscribeWithOptions(ctx context.Context, rawURL string, opts SubscribeOptions) (*models.Feed, error) {
	// Validate first: a rejected scheme should fail here, not after a row has been shaped. When the
	// row is being kept anyway, the rejection becomes the reason recorded on it — an unusable scheme
	// is one of the things the reader can repair in the address field, and the entry did carry an
	// address. Only an entry with no address at all is a parse-level skip.
	var invalid error
	if _, err := s.fetcher.ResolveURL(rawURL); err != nil {
		if !opts.KeepOnFailure {
			return nil, fmt.Errorf("%w: %s", ErrFeedUnavailable, err)
		}
		invalid = err
	}

	// RSSHub subscriptions are stored with their marker scheme so the instance can be changed
	// later without every subscription pointing at a stale host. A plain https URL on the
	// configured instance is normalised too — imported OPML almost always hardcodes one host.
	storeURL := s.fetcher.StoreURL(rawURL)

	var existing models.Feed
	err := s.db.Where("url = ?", storeURL).First(&existing).Error
	if err == nil {
		return &existing, nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}

	now := time.Now().UTC()
	if invalid != nil {
		return s.keepUnreachable(storeURL, opts.Title, invalid, now)
	}

	// Before creating a row, prove the URL is actually a feed. Subscribing to a web page and only
	// finding out on the next poll is a bad first experience.
	probe := &models.Feed{URL: storeURL}
	result, err := s.fetcher.Fetch(ctx, probe)
	if err != nil {
		if !opts.KeepOnFailure {
			return nil, fmt.Errorf("%w: %s", ErrFeedUnavailable, err)
		}
		return s.keepUnreachable(storeURL, opts.Title, err, now)
	}

	row := &models.Feed{
		ID:    newID(),
		URL:   storeURL,
		Title: result.Feed.Title,
		// The site URL is not decoration: the client derives the sidebar grouping label from it
		// (getDefaultCategory parses its host). A feed that omits <link> leaves it empty, and the
		// subscription then renders nowhere at all. Falling back to the feed's own host keeps the
		// row visible.
		SiteURL:       siteURLOrHost(result.Feed.SiteURL, storeURL),
		Description:   result.Feed.Description,
		Image:         result.Feed.Image,
		Language:      result.Feed.Language,
		ETag:          result.ETag,
		LastModified:  result.LastModified,
		LastFetchedAt: &now,
		LastSuccessAt: &now,
	}

	if row.Title == "" {
		// Some feeds omit a title; the host is a better label than an empty row.
		if u, err := urlHost(storeURL); err == nil {
			row.Title = u
		}
	}

	if err := s.db.Create(row).Error; err != nil {
		// A concurrent subscribe won the race; return the row it created.
		var other models.Feed
		if e := s.db.Where("url = ?", storeURL).First(&other).Error; e == nil {
			return &other, nil
		}
		return nil, err
	}

	if err := s.storeEntries(row.ID, result.Feed.Items, now); err != nil {
		return nil, err
	}

	// Subscribing already paid for one request, so this is the cheapest moment to look for an
	// icon — but the reader is waiting on this call, and a probe adds up to the fetch timeout.
	// Queue it instead: the subscribe response is not worth a second network round trip.
	s.queueIconProbe(row.ID)
	// The articles are already stored, so the sites they come from can be queued now rather than
	// waiting for the first poll.
	s.queueSourceProbes(row.ID)

	return row, nil
}

// keepUnreachable writes a feed row for an address that could not be read.
//
// The row is what makes the source recoverable: it holds the address the reader will edit, it is
// polled like every other row, and the reason it failed is stored next to it so the sidebar can say
// why. Nothing here is special-cased in the schema — a kept row is an ordinary feed that happens to
// have an error and no entries yet.
//
// LastSuccessAt stays nil on purpose. It means "this source has never been read", which is true,
// and the admin table and the sidebar both read it that way.
func (s *Service) keepUnreachable(storeURL, fallbackTitle string, cause error, now time.Time) (*models.Feed, error) {
	// The sidebar labels a row with the host of its site URL, so a kept row needs one even though
	// nothing was read: the instance is the only address that exists for an rsshub:// route, and
	// the feed's own host is the right answer for everything else.
	siteURL := storeURL
	if resolved, err := s.fetcher.ResolveURL(storeURL); err == nil {
		siteURL = resolved
	}
	row := &models.Feed{
		ID:      newID(),
		URL:     storeURL,
		Title:   strings.TrimSpace(fallbackTitle),
		SiteURL: siteURLOrHost("", siteURL),
		// Recorded through the same backoff as a failed poll, so a kept row is retried on the
		// normal schedule instead of being hammered on every tick.
		LastFetchedAt: &now,
		ErrorAt:       &now,
		ErrorMessage:  truncate(cause.Error(), 500),
		FailCount:     1,
		NextRetryAt:   timePointer(now.Add(backoffDelay(1))),
	}
	if row.Title == "" {
		if u, err := urlHost(storeURL); err == nil {
			row.Title = u
		}
	}
	if row.Title == "" {
		// Not a parseable URL either, which is exactly the case the reader has to see to fix.
		row.Title = storeURL
	}

	if err := s.db.Create(row).Error; err != nil {
		// A concurrent subscribe won the race; the row it wrote is the one to use.
		var other models.Feed
		if e := s.db.Where("url = ?", storeURL).First(&other).Error; e == nil {
			return &other, nil
		}
		return nil, err
	}
	return row, nil
}

func timePointer(t time.Time) *time.Time {
	return &t
}

// Poll fetches one feed and writes the result.
//
// The whole write happens in one transaction so a partial feed never leaves orphan entries, and a
// failed poll does not advance the ETag (otherwise the entries it would have delivered are lost
// permanently).
func (s *Service) Poll(ctx context.Context, feedRow *models.Feed) (added int, err error) {
	result, fetchErr := s.fetcher.Fetch(ctx, feedRow)
	now := time.Now().UTC()

	if fetchErr != nil {
		s.recordFailure(feedRow, fetchErr, now)
		return 0, fetchErr
	}

	if result.NotModified {
		// 304 still counts as a success: the feed is alive and unchanged.
		s.db.Model(&models.Feed{}).Where("id = ?", feedRow.ID).Updates(map[string]any{
			"last_fetched_at": now,
			"last_success_at": now,
			"error_at":        nil,
			"error_message":   "",
			"fail_count":      0,
			"next_retry_at":   nil,
		})
		// The feed did not change, but its icon may still be missing. A 304 is the periodic
		// opportunity to retry that; the due check keeps it from costing a request every time.
		s.probeIconAfterPoll(ctx, feedRow, "", now)
		// Same for the icons of the sites its articles come from: a feed that never changes still
		// has hosts whose first probe failed or was never made.
		s.queueSourceProbes(feedRow.ID)
		return 0, nil
	}

	// Named separately from the return value: the closure needs to write it, and Go would
	// otherwise shadow the result parameter.
	var inserted int64
	err = s.db.Transaction(func(tx *gorm.DB) error {
		n, txErr := s.storeEntriesTx(tx, feedRow.ID, result.Feed.Items, now)
		if txErr != nil {
			return txErr
		}
		inserted = n
		updates := map[string]any{
			"last_fetched_at": now,
			"last_success_at": now,
			"error_at":        nil,
			"error_message":   "",
			"fail_count":      0,
			"next_retry_at":   nil,
			"etag":            result.ETag,
			"last_modified":   result.LastModified,
		}
		// Metadata can be corrected by the publisher; take the fresher values.
		if result.Feed.Title != "" {
			updates["title"] = result.Feed.Title
		}
		if result.Feed.SiteURL != "" {
			updates["site_url"] = result.Feed.SiteURL
		}
		if result.Feed.Image != "" {
			updates["image"] = result.Feed.Image
		}
		if result.Feed.Language != "" {
			updates["language"] = result.Feed.Language
		}
		return tx.Model(&models.Feed{}).Where("id = ?", feedRow.ID).Updates(updates).Error
	})
	if err != nil {
		s.recordFailure(feedRow, err, now)
		return 0, err
	}

	// The feed parsed, so this is the moment its site URL is known to be current. Probing here
	// costs one extra request on the same worker and only while the feed still has no icon.
	s.probeIconAfterPoll(ctx, feedRow, result.Feed.Image, now)

	// Articles from other sites need their own icons. Queued rather than probed here: a hundred
	// hosts would otherwise hold this worker for minutes.
	s.queueSourceProbes(feedRow.ID)

	return int(inserted), nil
}

// probeIconAfterPoll runs the probe with the row as it now stands.
//
// The row passed in was read before the write, so its Image is stale: a feed that just started
// declaring an icon must not be probed at all.
func (s *Service) probeIconAfterPoll(ctx context.Context, feedRow *models.Feed, declaredImage string, now time.Time) {
	if s.icons == nil {
		return
	}
	row := *feedRow
	if declaredImage != "" {
		row.Image = declaredImage
	}
	if row.SiteURL == "" {
		// A feed that omits <link> still has a host; Poll's write may have filled site_url in.
		var fresh models.Feed
		if err := s.db.First(&fresh, "id = ?", feedRow.ID).Error; err == nil {
			row = fresh
		}
	}
	s.probeIconIfDue(ctx, &row, now)
}

// storeEntries writes a batch outside an explicit transaction.
func (s *Service) storeEntries(feedID string, items []feed.Item, now time.Time) error {
	_, err := s.storeEntriesTx(s.db, feedID, items, now)
	return err
}

// storeEntriesTx inserts entries, ignoring ones already present, and reports how many were new.
//
// ON CONFLICT DO NOTHING on the (feed_id, guid) unique index is the whole dedup mechanism: a feed
// that re-lists its last fifty entries every poll costs one INSERT with no read traffic, and a
// concurrent poll cannot create a duplicate.
//
// The count comes from the statement itself (GORM's RowsAffected), not from a timestamp window
// afterwards: two polls in the same second would otherwise both count the same rows.
func (s *Service) storeEntriesTx(tx *gorm.DB, feedID string, items []feed.Item, now time.Time) (int64, error) {
	if len(items) == 0 {
		return 0, nil
	}

	// A row's own site is the subscription's; anything else is the article's publisher. Computing
	// it here rather than at render time is what makes the per-host icon cache useful: the value
	// is written once and read on every list request.
	var feedRow models.Feed
	if err := tx.First(&feedRow, "id = ?", feedID).Error; err != nil {
		return 0, fmt.Errorf("load feed %s: %w", feedID, err)
	}
	feedHost := icon.SourceHost(feedRow.SiteURL)

	rows := make([]models.Entry, 0, len(items))
	for _, item := range items {
		published := item.Published
		if published.IsZero() {
			// A feed without dates still needs a sort key; now is the least wrong choice.
			published = now
		}
		key := dedupKey(item, published)

		// Only a host that differs from the feed's is recorded. Storing the feed's own host on
		// every row would make the "comes from elsewhere" test depend on a string comparison that
		// the site URL's shape can break, and it would fill the column for every ordinary feed.
		sourceHost := icon.SourceHost(item.URL)
		if sourceHost == feedHost {
			sourceHost = ""
		}

		rows = append(rows, models.Entry{
			ID:         nextEntryID(),
			FeedID:     feedID,
			GUID:       key,
			URL:        item.URL,
			Title:      item.Title,
			Content:    item.Content,
			SourceHost: sourceHost,
			// The list view renders `description` as Markdown, so HTML here would appear as literal
			// tags. Reduce it to text on the way in; `content` keeps its markup, which the reading
			// pane renders as HTML.
			Description: feedtext.ToText(item.Description),
			Author:      item.Author,
			Media:       defaultJSON(item.Media),
			Categories:  defaultJSON(item.Categories),
			Language:    item.Language,
			PublishedAt: published.UTC(),
			InsertedAt:  now,
		})
	}

	res := tx.Clauses(clause.OnConflict{DoNothing: true}).CreateInBatches(rows, 100)
	if res.Error != nil {
		return 0, res.Error
	}
	return res.RowsAffected, nil
}

// recordFailure stores the error and schedules the next attempt.
func (s *Service) recordFailure(feedRow *models.Feed, err error, now time.Time) {
	failCount := feedRow.FailCount + 1
	next := now.Add(backoffDelay(failCount))
	s.db.Model(&models.Feed{}).Where("id = ?", feedRow.ID).Updates(map[string]any{
		"last_fetched_at": now,
		"error_at":        now,
		"error_message":   truncate(err.Error(), 500),
		"fail_count":      failCount,
		"next_retry_at":   next,
	})
}

// DueFeeds returns the feeds whose schedule has come round.
//
// Backoff is applied here rather than in the scheduler so a failed feed is skipped even when a
// manual refresh sweeps everything.
//
// A feed nobody subscribes to is not due. Deleting a member leaves its subscriptions gone but the
// feed row and its articles stay, because another member may still follow it — and a feed with no
// subscriber at all has nobody to read the result. Without this filter those rows would be polled
// forever, one request per interval, for nobody.
//
// EXISTS rather than JOIN: a feed followed by three members is three rows in subscriptions, and a
// join would hand the same feed to the worker pool three times.
func (s *Service) DueFeeds(limit int) ([]models.Feed, error) {
	now := time.Now().UTC()
	var rows []models.Feed
	err := s.db.
		Where("next_retry_at IS NULL OR next_retry_at <= ?", now).
		Where("EXISTS (SELECT 1 FROM subscriptions WHERE subscriptions.feed_id = feeds.id)").
		Order("COALESCE(last_fetched_at, '1970-01-01') ASC").
		Limit(limit).
		Find(&rows).Error
	return rows, err
}

// ------------------------------------------------------------------ scheduler

// Scheduler polls feeds on an interval in a bounded worker pool.
type Scheduler struct {
	db       *gorm.DB
	service  *Service
	interval time.Duration
	workers  int

	// mu guards the in-flight set. Without it two ticks that overlap would poll the same feed
	// twice and double the traffic to a site that is already slow.
	mu       sync.Mutex
	inFlight map[string]bool

	stop chan struct{}
	once sync.Once
}

// NewScheduler builds a scheduler.
func NewScheduler(db *gorm.DB, service *Service, interval time.Duration, workers int) *Scheduler {
	if workers < 1 {
		workers = 4
	}
	return &Scheduler{
		db:       db,
		service:  service,
		interval: interval,
		workers:  workers,
		inFlight: map[string]bool{},
		stop:     make(chan struct{}),
	}
}

// Start runs the poll loop until Stop is called.
//
// The first tick is deliberately delayed by a few seconds: a container restart should not fire
// every feed at once before the process has finished opening its database.
func (s *Scheduler) Start() {
	go func() {
		timer := time.NewTimer(10 * time.Second)
		defer timer.Stop()
		select {
		case <-s.stop:
			return
		case <-timer.C:
		}
		// A database restored from a backup, or upgraded from a version that had no icon probing,
		// has rows that were never looked at. Clear that backlog before the normal schedule
		// starts, so the sidebar fills in without the reader doing anything.
		s.backfillIcons()
		s.tick()
		// A short tick that only looks for due feeds keeps memory flat; the poll interval itself
		// is per feed, stored on the row.
		ticker := time.NewTicker(time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-s.stop:
				return
			case <-ticker.C:
				s.tick()
			}
		}
	}()
	log.Printf("scheduler: polling every %s with %d workers", s.interval, s.workers)
}

// Stop ends the loop. It is safe to call more than once.
func (s *Scheduler) Stop() {
	s.once.Do(func() { close(s.stop) })
}

// backfillIcons probes feeds that have never been looked at.
//
// Runs once, before the first poll: a database restored from a backup, or upgraded from a version
// that had no icon probing, has rows that were never looked at, and the sidebar should fill in
// without the reader doing anything.
//
// Probed in place rather than queued, so each batch settles its rows and re-querying terminates.
// Bounded by the poll worker count and each probe has its own deadline, so thousands of feeds
// drain without thousands of simultaneous requests. The attempted set makes one pass per feed the
// guarantee, independent of whether the verdict write succeeded.
func (s *Scheduler) backfillIcons() {
	if s.service.icons == nil {
		return
	}

	attempted := map[string]bool{}
	total := 0
	for {
		feeds, err := s.service.IconBacklog(s.workers * 2)
		if err != nil {
			log.Printf("scheduler: could not list feeds for icon backfill: %v", err)
			return
		}
		pending := feeds[:0]
		for _, f := range feeds {
			if !attempted[f.ID] {
				pending = append(pending, f)
			}
		}
		feeds = pending
		if len(feeds) == 0 {
			break
		}
		for _, f := range feeds {
			attempted[f.ID] = true
		}

		jobs := make(chan models.Feed)
		var wg sync.WaitGroup
		for i := 0; i < s.workers; i++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				for row := range jobs {
					ctx, cancel := context.WithTimeout(context.Background(), iconProbeTimeout)
					s.service.probeIconIfDue(ctx, &row, time.Now().UTC())
					cancel()
				}
			}()
		}
		for _, f := range feeds {
			jobs <- f
			total++
		}
		close(jobs)
		wg.Wait()
	}

	if total > 0 {
		log.Printf("scheduler: icon backfill probed %d feeds", total)
	}

	// The per-site cache has the same cold-start problem: a database that predates it has entries
	// with a host but no icon, and every row would fall back to the subscription's mark until the
	// next poll. Queued rather than probed here because the queue is the only place that bounds
	// how many hosts are looked up at once.
	s.backfillSourceIcons()
}

// backfillSourceIcons queues the publishing hosts that have no icon yet.
//
// Bounded by the queue's own drain: one host at a time, so a database with two hundred sites does
// not turn a restart into two hundred simultaneous requests. A host that fails is recorded as
// failed and retried on the icon backoff, exactly like a feed's own icon.
func (s *Scheduler) backfillSourceIcons() {
	if s.service.icons == nil {
		return
	}

	var hosts []string
	err := s.service.db.Table("entries").
		Select("DISTINCT entries.source_host").
		Joins("LEFT JOIN source_icons ON source_icons.host = entries.source_host").
		Where("entries.source_host != ''").
		Where("source_icons.host IS NULL OR source_icons.status <> ?", models.IconStatusOK).
		Pluck("entries.source_host", &hosts).Error
	if err != nil {
		log.Printf("scheduler: could not list hosts for icon backfill: %v", err)
		return
	}
	if len(hosts) == 0 {
		return
	}
	for _, host := range hosts {
		s.service.queueSourceProbe(host)
	}
	log.Printf("scheduler: icon backfill queued %d publishing hosts", len(hosts))
}

// tick polls every due feed, worker-pool style.
func (s *Scheduler) tick() {
	feeds, err := s.service.DueFeeds(s.workers * 8)
	if err != nil {
		log.Printf("scheduler: could not list feeds: %v", err)
		return
	}
	if len(feeds) == 0 {
		return
	}

	now := time.Now().UTC()
	s.mu.Lock()
	due := make([]models.Feed, 0, len(feeds))
	for _, f := range feeds {
		if s.inFlight[f.ID] {
			continue
		}
		// The row carries its own interval; default feeds are handled by DueFeeds falling back to
		// the global interval when the column is zero.
		if f.LastFetchedAt != nil && now.Before(f.LastFetchedAt.Add(s.interval)) {
			continue
		}
		s.inFlight[f.ID] = true
		due = append(due, f)
	}
	s.mu.Unlock()

	if len(due) == 0 {
		return
	}
	s.runPool(due)
}

// RefreshNow polls the given feeds regardless of when they are next due.
//
// A reader who presses "refresh" expects the feeds to be fetched, not to be told they are not due
// yet. It shares the worker pool and the in-flight set with tick, so a manual refresh and a
// scheduled one can never poll the same feed at the same time.
//
// The work is queued and this returns immediately: an account with 200 feeds takes minutes, and no
// HTTP handler should hold a request open for that.
func (s *Scheduler) RefreshNow(feeds []models.Feed) int {
	if len(feeds) == 0 {
		return 0
	}

	s.mu.Lock()
	pending := make([]models.Feed, 0, len(feeds))
	for _, f := range feeds {
		if s.inFlight[f.ID] {
			continue
		}
		s.inFlight[f.ID] = true
		pending = append(pending, f)
	}
	s.mu.Unlock()

	if len(pending) == 0 {
		return 0
	}
	go s.runPool(pending)
	return len(pending)
}

// runPool polls every feed in the slice across the configured worker count and waits for them.
func (s *Scheduler) runPool(feeds []models.Feed) {
	jobs := make(chan models.Feed)
	var wg sync.WaitGroup
	for i := 0; i < s.workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for row := range jobs {
				s.pollOne(row)
			}
		}()
	}
	for _, f := range feeds {
		jobs <- f
	}
	close(jobs)
	wg.Wait()
}

// pollOne fetches one feed and clears its in-flight mark.
func (s *Scheduler) pollOne(row models.Feed) {
	defer func() {
		s.mu.Lock()
		delete(s.inFlight, row.ID)
		s.mu.Unlock()
	}()
	// One slow host must not delay the rest, so each poll gets its own deadline.
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	if _, err := s.service.Poll(ctx, &row); err != nil {
		log.Printf("scheduler: %s: %v", row.URL, err)
	}
}

// ------------------------------------------------------------------ icons

// IconProbeResult is what one icon attempt decided.
type IconProbeResult struct {
	URL    string
	Source icon.Source
	// Missing is true when the site answered but declared no usable icon. The caller records that
	// so the site is left alone for IconRetryDays instead of being asked on every poll.
	Missing bool
}

// ProbeIcon looks up a site's icon.
//
// Returns ErrUnreachable when the failure is worth retrying; a nil error with an empty URL means
// the site genuinely has none.
func (s *Service) ProbeIcon(ctx context.Context, feedRow *models.Feed) (IconProbeResult, error) {
	if s.icons == nil {
		return IconProbeResult{Missing: true}, nil
	}

	siteURL := strings.TrimSpace(feedRow.SiteURL)
	if siteURL == "" {
		// Nothing to look at. Treat as missing so the row is not re-queued forever.
		return IconProbeResult{Missing: true}, nil
	}

	// A site URL on the configured RSSHub instance is that instance's address, not the
	// publisher's. Probing it would store the instance's own icon, which is wrong for every feed
	// that happens to share it.
	if s.iconRSSHub != "" && strings.HasPrefix(strings.ToLower(siteURL), strings.ToLower(s.iconRSSHub)) {
		return IconProbeResult{Missing: true}, nil
	}

	// A subscription's icon belongs to whoever publishes the feed. When the declared site is not
	// that publisher's page — it is the feed document itself, a relay's landing page, or an
	// aggregator's route — the address worth probing is the feed's own origin, which is where the
	// feed is served from and therefore the site the reader is actually following.
	//
	// Probing the declared address in those cases either returns the feed bytes (no icon at all)
	// or a relay's anti-bot page, and the row ends up blank or wrong. Falling back to the feed's
	// origin gives the aggregator's own mark, which is at least true.
	siteURL = s.iconTarget(feedRow.URL, siteURL)

	result, err := s.icons.Resolve(ctx, siteURL)
	if err != nil {
		return IconProbeResult{}, err
	}
	if result.URL == "" {
		return IconProbeResult{Missing: true}, nil
	}
	return IconProbeResult{URL: result.URL, Source: result.Source}, nil
}

// iconTarget returns the address to probe for a subscription's icon.
//
// Three shapes have a site URL that is not the publisher's page, and all of them resolve to the
// feed's own origin:
//
//	feed https://www.blogsclub.org/feed.xml?sort=time, site https://www.blogsclub.org/feed.xml
//	     the channel <link> is the feed document; probing it returns the feed bytes
//	feed https://plink.anyfeeder.com/weixin/x, site http://weixin.sogou.com/weixin?...
//	     a relay's route with the upstream search page declared as the site
//	feed https://rss.example.com/coolapk/tuwen, site https://rss.example.com
//	     an aggregator route whose origin is the aggregator, not a publisher
//
// Anything else is the publisher's own page and is probed unchanged, because a site may declare
// its icon only on the page the feed names.
func (s *Service) iconTarget(feedURL, siteURL string) string {
	if isEndpointNotSite(feedURL, siteURL) || isRelayHost(siteURL) {
		if origin := originOf(feedURL); origin != "" {
			return origin
		}
	}
	return siteURL
}

// originOf returns scheme://host/ for a feed address, or "" when there is no usable host.
func originOf(rawURL string) string {
	parsed, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || parsed.Host == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		return ""
	}
	return parsed.Scheme + "://" + parsed.Host + "/"
}

// isEndpointNotSite reports whether a site URL is really the feed's own endpoint.
//
// A feed served from /feed.xml on the publisher's own host leaves site_url pointing at that host,
// and probing it finds the publisher's icon — correct. A feed served from /coolapk/tuwen on an
// aggregator leaves site_url pointing at the aggregator, and probing it finds the aggregator's
// icon — wrong, and indistinguishable from the good case without looking at the feed URL.
//
// The third case is a feed whose channel <link> is the feed document itself, which is what
// BlogsClub publishes: site_url and feed URL then agree exactly, and probing that address returns
// the feed bytes rather than a page. Comparing the two paths catches it without guessing at hosts.
func isEndpointNotSite(feedURL, siteURL string) bool {
	feed, err := url.Parse(feedURL)
	if err != nil || feed.Host == "" || (feed.Scheme != "http" && feed.Scheme != "https") {
		// A rsshub:// feed is caught by the instance check above; its host is a route marker,
		// not a server, so the comparison here would be meaningless.
		return false
	}
	site, err := url.Parse(siteURL)
	if err != nil || site.Host == "" {
		return false
	}
	if !strings.EqualFold(feed.Host, site.Host) {
		// Different hosts: the site URL is a real second host, so it is the publisher's.
		return false
	}
	if samePath(feed.Path, site.Path) {
		// The declared site is the feed document. Whatever an icon probe found there describes
		// the feed file, not the publisher.
		return true
	}
	return !looksLikeFeedDocument(feed.Path)
}

// samePath compares two URL paths, ignoring a trailing slash and the empty path.
func samePath(a, b string) bool {
	a = strings.TrimSuffix(strings.ToLower(strings.TrimSpace(a)), "/")
	b = strings.TrimSuffix(strings.ToLower(strings.TrimSpace(b)), "/")
	if a == "" || b == "" {
		return false
	}
	return a == b
}

// relayHosts are services that republish someone else's content behind their own address.
//
// A subscription through one of them has a site URL that belongs to the relay, so any icon found
// there describes the relay. They are listed rather than inferred because the tell is a brand,
// not a URL shape: a relay route and a real site page look identical.
var relayHosts = []string{
	"anyfeeder.com",
	"wechat2rss.xlab.app",
	"weixin.sogou.com",
	"rssforever.com",
	"rsshub.app",
	"rsshub.rssforever.com",
	"feeddd.org",
	"werss.app",
}

// isRelayHost reports whether a site URL belongs to a content relay.
func isRelayHost(siteURL string) bool {
	parsed, err := url.Parse(siteURL)
	if err != nil || parsed.Hostname() == "" {
		return false
	}
	host := strings.ToLower(parsed.Hostname())
	for _, relay := range relayHosts {
		if host == relay || strings.HasSuffix(host, "."+relay) {
			return true
		}
	}
	return false
}

// looksLikeFeedDocument reports whether a path names a feed rather than a page.
//
// A bare root counts as a site: plenty of feeds are served from "/" and the site is the same
// thing there.
func looksLikeFeedDocument(path string) bool {
	path = strings.ToLower(strings.TrimSuffix(path, "/"))
	if path == "" {
		return true
	}
	last := path
	if idx := strings.LastIndexByte(path, '/'); idx >= 0 {
		last = path[idx+1:]
	}
	switch last {
	case "feed", "feeds", "rss", "atom", "index", "feed.xml", "feeds.xml", "rss.xml",
		"atom.xml", "index.xml", "feed.json", "rss.json", "index.atom", "feed.rss":
		return true
	}
	return strings.HasSuffix(last, ".xml") || strings.HasSuffix(last, ".rss") ||
		strings.HasSuffix(last, ".atom") || strings.HasSuffix(last, ".json")
}

// recordIcon writes the outcome of one probe.
//
// The verdict drives the next decision: "missing" is left alone for IconRetryDays, "failed" is
// retried on the normal backoff, and five consecutive failures downgrade to "missing" so a host
// that is permanently gone stops costing a request per poll.
func (s *Service) recordIcon(feedRow *models.Feed, outcome IconProbeResult, err error, now time.Time) {
	updates := map[string]any{"icon_checked_at": now}

	switch {
	case err != nil:
		fails := feedRow.IconFailCount + 1
		updates["icon_fail_count"] = fails
		if fails >= maxIconFailures {
			updates["icon_status"] = models.IconStatusMissing
			updates["icon_fail_count"] = 0
		} else {
			updates["icon_status"] = models.IconStatusFailed
		}
		log.Printf("icon: %s: %v", feedRow.URL, err)

	case outcome.Missing:
		updates["icon_status"] = models.IconStatusMissing
		updates["icon_fail_count"] = 0
		log.Printf("icon: %s: none declared", feedRow.URL)

	default:
		updates["icon_status"] = models.IconStatusOK
		updates["icon_fail_count"] = 0
		updates["image"] = outcome.URL
		log.Printf("icon: %s: %s from %s", feedRow.URL, outcome.Source, outcome.URL)
	}

	if e := s.db.Model(&models.Feed{}).Where("id = ?", feedRow.ID).Updates(updates).Error; e != nil {
		log.Printf("icon: %s: could not record the outcome: %v", feedRow.URL, e)
	}
}

// maxIconFailures is when a repeatedly failing probe is downgraded to "missing".
const maxIconFailures = 5

// IconBacklog returns feeds whose icon was never probed, oldest fetch first.
//
// Only the "never looked" case is here: "missing" rows are re-checked by the poll once their
// retry window has passed, which keeps the startup scan small on a long-running instance.
func (s *Service) IconBacklog(limit int) ([]models.Feed, error) {
	if s.icons == nil || limit < 1 {
		return nil, nil
	}
	var rows []models.Feed
	err := s.db.
		Where("image = '' AND icon_status = ''").
		Order("COALESCE(last_fetched_at, '1970-01-01') ASC").
		Limit(limit).
		Find(&rows).Error
	return rows, err
}

// iconDue reports whether a feed should be probed.
//
// The rule is the same wherever it is asked from: only feeds without an icon are candidates, and
// only when the last verdict is old enough or was a failure.
func (s *Service) iconDue(feedRow *models.Feed, now time.Time) bool {
	if s.icons == nil {
		return false
	}
	// A declared icon is authoritative: the publisher said what it wants shown.
	if strings.TrimSpace(feedRow.Image) != "" {
		return false
	}

	switch feedRow.IconStatus {
	case models.IconStatusOK:
		return false
	case models.IconStatusFailed:
		// Retried on the same schedule as a failed poll, counted separately.
		return feedRow.IconCheckedAt == nil ||
			!now.Before(feedRow.IconCheckedAt.Add(backoffDelay(feedRow.IconFailCount)))
	case models.IconStatusMissing:
		return feedRow.IconCheckedAt == nil ||
			!now.Before(feedRow.IconCheckedAt.Add(s.iconRetry))
	default:
		// Never probed.
		return true
	}
}

// probeIconIfDue runs a probe when the row calls for one and records the result.
func (s *Service) probeIconIfDue(ctx context.Context, feedRow *models.Feed, now time.Time) {
	if !s.iconDue(feedRow, now) {
		return
	}
	outcome, err := s.ProbeIcon(ctx, feedRow)
	s.recordIcon(feedRow, outcome, err, now)
}

// ------------------------------------------------------------------ helpers

func defaultJSON(raw string) string {
	if strings.TrimSpace(raw) == "" {
		return "[]"
	}
	return raw
}

// truncate cuts a message to at most n bytes without splitting a character, and marks the cut.
//
// The ellipsis is the difference from the store version: this one ends up in a user-facing error
// string, where a silent cut reads as a truncated but complete sentence.
func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	cut := n
	for cut > 0 && !utf8.RuneStart(s[cut]) {
		cut--
	}
	return s[:cut] + "…"
}
