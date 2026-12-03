package fetch

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strconv"
	"os"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"

	"github.com/riven/riven/internal/feed"
	"github.com/riven/riven/internal/models"
)

const testRSS = `<?xml version="1.0"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>Test Feed</title>
    <link>https://test.example.com/</link>
    <item>
      <title>One</title>
      <link>https://test.example.com/1</link>
      <guid>one</guid>
      <content:encoded><![CDATA[<p>First</p>]]></content:encoded>
      <pubDate>Mon, 24 Nov 2025 10:00:00 +0000</pubDate>
    </item>
    <item>
      <title>Two</title>
      <link>https://test.example.com/2</link>
      <guid>two</guid>
      <content:encoded><![CDATA[<p>Second</p>]]></content:encoded>
      <pubDate>Mon, 24 Nov 2025 11:00:00 +0000</pubDate>
    </item>
  </channel>
</rss>`

// newTestDB gives each test its own file so a failure cannot leak state into the next one.
func newTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	dir := t.TempDir()
	db, err := gorm.Open(sqlite.Open(dir+"/test.db?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	if err := db.AutoMigrate(models.AllModels()...); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	// Close the handle before the temp directory is removed. On Windows an open SQLite file
	// cannot be unlinked, and t.TempDir's cleanup fails the test for the wrong reason.
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("handle: %v", err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	return db
}

func TestSubscribeCreatesFeedAndEntries(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/rss+xml")
		_, _ = w.Write([]byte(testRSS))
	}))
	defer server.Close()

	db := newTestDB(t)
	svc := NewService(db, NewFetcher(10*time.Second, ""), 2*time.Hour)

	row, err := svc.Subscribe(context.Background(), server.URL)
	if err != nil {
		t.Fatalf("subscribe: %v", err)
	}
	if row.Title != "Test Feed" {
		t.Errorf("title = %q", row.Title)
	}

	var count int64
	db.Model(&models.Entry{}).Where("feed_id = ?", row.ID).Count(&count)
	if count != 2 {
		t.Errorf("entries = %d, want 2", count)
	}
}

// Polling the same document again must add nothing: the whole scheduler depends on this.
func TestPollIsIdempotent(t *testing.T) {
	var hits int
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		_, _ = w.Write([]byte(testRSS))
	}))
	defer server.Close()

	db := newTestDB(t)
	svc := NewService(db, NewFetcher(10*time.Second, ""), 2*time.Hour)

	row, err := svc.Subscribe(context.Background(), server.URL)
	if err != nil {
		t.Fatalf("subscribe: %v", err)
	}

	for i := 0; i < 3; i++ {
		if _, err := svc.Poll(context.Background(), row); err != nil {
			t.Fatalf("poll %d: %v", i, err)
		}
	}

	var count int64
	db.Model(&models.Entry{}).Where("feed_id = ?", row.ID).Count(&count)
	if count != 2 {
		t.Errorf("entries after 4 fetches = %d, want 2 (dedup failed)", count)
	}
}

// The conditional request is what makes a poll of an unchanged feed cost one round trip.
func TestPollSendsConditionalHeaders(t *testing.T) {
	const etag = `"v1"`
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("If-None-Match") == etag {
			w.WriteHeader(http.StatusNotModified)
			return
		}
		w.Header().Set("ETag", etag)
		_, _ = w.Write([]byte(testRSS))
	}))
	defer server.Close()

	db := newTestDB(t)
	svc := NewService(db, NewFetcher(10*time.Second, ""), 2*time.Hour)

	row, err := svc.Subscribe(context.Background(), server.URL)
	if err != nil {
		t.Fatalf("subscribe: %v", err)
	}
	if row.ETag != etag {
		t.Fatalf("etag stored = %q, want %q", row.ETag, etag)
	}

	added, err := svc.Poll(context.Background(), row)
	if err != nil {
		t.Fatalf("poll: %v", err)
	}
	if added != 0 {
		t.Errorf("a 304 should add nothing, got %d", added)
	}

	// A 304 still counts as a successful poll, so the error state stays clear.
	var refreshed models.Feed
	db.First(&refreshed, "id = ?", row.ID)
	if refreshed.FailCount != 0 {
		t.Errorf("fail count = %d after a 304", refreshed.FailCount)
	}
}

// A dead host must produce a recorded error and a growing retry delay, not a tight loop.
func TestPollRecordsFailureAndBacksOff(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer server.Close()

	db := newTestDB(t)
	svc := NewService(db, NewFetcher(5*time.Second, ""), 2*time.Hour)

	// Insert the row directly: Subscribe refuses a URL that does not answer.
	row := &models.Feed{ID: newID(), URL: server.URL, Title: "Broken"}
	if err := db.Create(row).Error; err != nil {
		t.Fatalf("create: %v", err)
	}

	before := time.Now()
	if _, err := svc.Poll(context.Background(), row); err == nil {
		t.Fatal("expected an error for HTTP 500")
	}

	var after models.Feed
	db.First(&after, "id = ?", row.ID)
	if after.FailCount != 1 {
		t.Errorf("fail count = %d, want 1", after.FailCount)
	}
	if after.ErrorMessage == "" {
		t.Error("the error message should be stored for the admin view")
	}
	if after.NextRetryAt == nil || after.NextRetryAt.Before(before.Add(4*time.Minute)) {
		t.Errorf("next retry = %v, expected at least the first backoff step", after.NextRetryAt)
	}
}

func TestBackoffGrowsAndCaps(t *testing.T) {
	if got := backoffDelay(0); got != 0 {
		t.Errorf("no failures should mean no delay, got %v", got)
	}
	previous := time.Duration(0)
	for i := 1; i <= len(backoffSteps); i++ {
		got := backoffDelay(i)
		if got <= previous {
			t.Errorf("step %d (%v) should exceed step %d (%v)", i, got, i-1, previous)
		}
		previous = got
	}
	// Beyond the last step the delay stays put rather than growing without bound.
	if backoffDelay(99) != backoffDelay(len(backoffSteps)) {
		t.Errorf("backoff should cap, got %v", backoffDelay(99))
	}
}

func TestSubscribeRejectsHTMLPage(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		_, _ = w.Write([]byte("<!doctype html><html><body>Not a feed</body></html>"))
	}))
	defer server.Close()

	db := newTestDB(t)
	svc := NewService(db, NewFetcher(5*time.Second, ""), 2*time.Hour)

	_, err := svc.Subscribe(context.Background(), server.URL)
	if err == nil {
		t.Fatal("subscribing to an HTML page should fail")
	}
}

func TestResolveRSSHubURL(t *testing.T) {
	f := NewFetcher(5*time.Second, "http://localhost:1200")

	got, err := f.ResolveURL("rsshub://twitter/user/foo")
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if got != "http://localhost:1200/twitter/user/foo" {
		t.Errorf("resolved = %q", got)
	}

	if _, err := f.ResolveURL("ftp://example.com/feed"); err == nil {
		t.Error("only http and https should be accepted")
	}

	// Without a configured instance the marker scheme cannot be expanded.
	bare := NewFetcher(5*time.Second, "")
	if _, err := bare.ResolveURL("rsshub://twitter/user/foo"); err == nil {
		t.Error("an rsshub:// subscription without an instance should fail")
	}
}

// Two users following the same site share one feed row, which is what keeps polling cheap.
func TestSubscribeReusesExistingFeed(t *testing.T) {
	var hits int
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		_, _ = w.Write([]byte(testRSS))
	}))
	defer server.Close()

	db := newTestDB(t)
	svc := NewService(db, NewFetcher(10*time.Second, ""), 2*time.Hour)

	first, err := svc.Subscribe(context.Background(), server.URL)
	if err != nil {
		t.Fatalf("first subscribe: %v", err)
	}
	second, err := svc.Subscribe(context.Background(), server.URL)
	if err != nil {
		t.Fatalf("second subscribe: %v", err)
	}
	if first.ID != second.ID {
		t.Errorf("the same URL should reuse the feed row: %s vs %s", first.ID, second.ID)
	}
	if hits != 1 {
		t.Errorf("the feed was fetched %d times, want 1", hits)
	}
}

// The same GUID in two feeds must stay two rows: one site often exposes both a full feed and a
// category feed, and collapsing them would lose the per-feed unread counts. Dedup is scoped by the
// (feed_id, guid) unique index rather than by a computed id, so this asserts the index does the
// work rather than the id generator.
func TestSameGUIDInTwoFeedsStaysTwoEntries(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(testRSS))
	}))
	defer server.Close()

	db := newTestDB(t)

	feedA := &models.Feed{ID: newID(), URL: server.URL + "/a", Title: "A"}
	feedB := &models.Feed{ID: newID(), URL: server.URL + "/b", Title: "B"}
	if err := db.Create(feedA).Error; err != nil {
		t.Fatalf("create feed a: %v", err)
	}
	if err := db.Create(feedB).Error; err != nil {
		t.Fatalf("create feed b: %v", err)
	}

	svc := NewService(db, NewFetcher(10*time.Second, ""), 2*time.Hour)
	items := []feed.Item{{GUID: "shared-guid", URL: "https://x/1", Title: "One"}}

	now := time.Now().UTC()
	if err := svc.storeEntries(feedA.ID, items, now); err != nil {
		t.Fatalf("store for a: %v", err)
	}
	if err := svc.storeEntries(feedB.ID, items, now); err != nil {
		t.Fatalf("store for b: %v", err)
	}

	var count int64
	db.Model(&models.Entry{}).Where("guid = ?", "shared-guid").Count(&count)
	if count != 2 {
		t.Errorf("the same guid in two feeds produced %d rows, want 2", count)
	}

	// And inserting the same pair again must add nothing.
	if err := svc.storeEntries(feedA.ID, items, now); err != nil {
		t.Fatalf("re-store: %v", err)
	}
	db.Model(&models.Entry{}).Where("guid = ?", "shared-guid").Count(&count)
	if count != 2 {
		t.Errorf("a repeat insert produced %d rows, want 2", count)
	}
}

// Ids are the wire format the renderer validates: 13 to 19 decimal digits, with a timestamp in the
// high bits that lands between 2024 and 2050. A hex id fails that check and the entry it belongs to
// is reported as missing.
func TestGeneratedIDsLookLikeBizIDs(t *testing.T) {
	epoch := int64(1712546615000)
	worstYear := 0
	bestYear := 9999

	for i := 0; i < 200; i++ {
		id := newID()

		if len(id) < 13 || len(id) > 19 {
			t.Fatalf("id %q has length %d, want 13..19", id, len(id))
		}
		for _, c := range id {
			if c < '0' || c > '9' {
				t.Fatalf("id %q contains a non-digit", id)
			}
		}

		n, err := strconv.ParseUint(id, 10, 64)
		if err != nil {
			t.Fatalf("id %q does not fit in 64 bits: %v", id, err)
		}
		ms := int64(n>>(63-41)) + epoch
		year := time.UnixMilli(ms).UTC().Year()
		if year < 2024 || year > 2050 {
			t.Fatalf("id %q decodes to year %d, outside 2024..2050", id, year)
		}
		if year < bestYear {
			bestYear = year
		}
		if year > worstYear {
			worstYear = year
		}
	}

	// Ids must also be unique: a duplicate primary key would silently drop an entry.
	seen := map[string]bool{}
	for i := 0; i < 1000; i++ {
		id := newID()
		if seen[id] {
			t.Fatalf("duplicate id %q", id)
		}
		seen[id] = true
	}
}

func TestMain(m *testing.M) {
	os.Exit(m.Run())
}
