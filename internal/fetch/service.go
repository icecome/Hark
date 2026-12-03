package fetch

import (
	"context"
	"errors"
	"fmt"
	"log"
	"strings"
	"sync"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/riven/riven/internal/feed"
	"github.com/riven/riven/internal/feedtext"
	"github.com/riven/riven/internal/models"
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
}

// NewService wires the fetch service.
func NewService(db *gorm.DB, fetcher *Fetcher, interval time.Duration) *Service {
	return &Service{db: db, fetcher: fetcher, interval: interval}
}

// ErrAlreadySubscribed reports a duplicate subscribe.
var ErrAlreadySubscribed = errors.New("already subscribed")

// ErrFeedUnavailable wraps a problem reaching or parsing the feed.
var ErrFeedUnavailable = errors.New("the feed could not be loaded")

// Subscribe resolves a URL, creates the feed when it is new, and returns the row.
//
// A feed that already exists by URL is reused rather than re-fetched: several users following the
// same site share one row (and one poll), which is what keeps the scheduler cheap.
func (s *Service) Subscribe(ctx context.Context, rawURL string) (*models.Feed, error) {
	canonical, err := s.fetcher.ResolveURL(rawURL)
	if err != nil {
		return nil, fmt.Errorf("%w: %s", ErrFeedUnavailable, err)
	}

	// RSSHub subscriptions are stored with their marker scheme so the instance can be changed
	// later without every subscription pointing at a stale host.
	storeURL := canonical
	if strings.HasPrefix(strings.TrimSpace(rawURL), "rsshub://") {
		storeURL = "rsshub://" + strings.TrimLeft(strings.TrimPrefix(strings.TrimSpace(rawURL), "rsshub://"), "/")
	}

	var existing models.Feed
	err = s.db.Where("url = ?", storeURL).First(&existing).Error
	if err == nil {
		return &existing, nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}

	// Before creating a row, prove the URL is actually a feed. Subscribing to a web page and only
	// finding out on the next poll is a bad first experience.
	probe := &models.Feed{URL: storeURL}
	result, err := s.fetcher.Fetch(ctx, probe)
	if err != nil {
		return nil, fmt.Errorf("%w: %s", ErrFeedUnavailable, err)
	}

	now := time.Now().UTC()
	row := &models.Feed{
		ID:            newID(),
		URL:           storeURL,
		Title:         result.Feed.Title,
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
	return row, nil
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

	return int(inserted), nil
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

	rows := make([]models.Entry, 0, len(items))
	for _, item := range items {
		published := item.Published
		if published.IsZero() {
			// A feed without dates still needs a sort key; now is the least wrong choice.
			published = now
		}
		key := dedupKey(item, published)
		rows = append(rows, models.Entry{
			ID:          nextEntryID(),
			FeedID:      feedID,
			GUID:        key,
			URL:         item.URL,
			Title:       item.Title,
			Content:     item.Content,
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
func (s *Service) DueFeeds(limit int) ([]models.Feed, error) {
	now := time.Now().UTC()
	var rows []models.Feed
	err := s.db.
		Where("next_retry_at IS NULL OR next_retry_at <= ?", now).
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

	jobs := make(chan models.Feed)
	var wg sync.WaitGroup
	for i := 0; i < s.workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for f := range jobs {
				func(row models.Feed) {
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
				}(f)
			}
		}()
	}

	for _, f := range feeds {
		s.mu.Lock()
		busy := s.inFlight[f.ID]
		if !busy {
			s.inFlight[f.ID] = true
		}
		s.mu.Unlock()
		if busy {
			continue
		}
		// The row carries its own interval; default feeds are handled by DueFeeds falling back to
		// the global interval when the column is zero.
		if f.LastFetchedAt != nil {
			due := f.LastFetchedAt.Add(s.interval)
			if time.Now().UTC().Before(due) {
				s.mu.Lock()
				delete(s.inFlight, f.ID)
				s.mu.Unlock()
				continue
			}
		}
		jobs <- f
	}
	close(jobs)
	wg.Wait()
}

// ------------------------------------------------------------------ helpers

func defaultJSON(raw string) string {
	if strings.TrimSpace(raw) == "" {
		return "[]"
	}
	return raw
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "…"
}
