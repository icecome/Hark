package fetch

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"

	"github.com/hark/hark/internal/feed"
	"github.com/hark/hark/internal/icon"
	"github.com/hark/hark/internal/models"
	"github.com/hark/hark/internal/netguard"
)

// testFetcher builds a fetcher that may dial the loopback fixtures in this file.
//
// Production uses NewFetcher, which refuses loopback, private and link-local addresses; the
// address rule itself is exercised in internal/netguard.
func testFetcher(timeout time.Duration, rsshub string) *Fetcher {
	return NewGuardedFetcher(timeout, rsshub, netguard.AllowAll())
}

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
	svc := NewService(db, testFetcher(10*time.Second, ""), 2*time.Hour)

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
	svc := NewService(db, testFetcher(10*time.Second, ""), 2*time.Hour)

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
	svc := NewService(db, testFetcher(10*time.Second, ""), 2*time.Hour)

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
	svc := NewService(db, testFetcher(5*time.Second, ""), 2*time.Hour)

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
	svc := NewService(db, testFetcher(5*time.Second, ""), 2*time.Hour)

	_, err := svc.Subscribe(context.Background(), server.URL)
	if err == nil {
		t.Fatal("subscribing to an HTML page should fail")
	}
}

// An import must not lose a source just because it cannot be reached right now: the row is the only
// place its address can be corrected from, so it is written with the reason recorded instead.
func TestSubscribeKeepOnFailureWritesTheRow(t *testing.T) {
	// A port nothing listens on: the failure is a connection refusal, not a parse error.
	dead := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	deadURL := dead.URL
	dead.Close()

	db := newTestDB(t)
	svc := NewService(db, testFetcher(2*time.Second, ""), 2*time.Hour)

	row, err := svc.SubscribeWithOptions(context.Background(), deadURL, SubscribeOptions{
		KeepOnFailure: true,
		Title:         "Kept Feed",
	})
	if err != nil {
		t.Fatalf("keep on failure should not fail the subscribe: %v", err)
	}
	if row.ID == "" {
		t.Fatal("no feed row was written")
	}
	if row.ErrorMessage == "" {
		t.Error("the reason was not recorded on the row")
	}
	if row.Title != "Kept Feed" {
		t.Errorf("title = %q, want the title from the document", row.Title)
	}
	if row.SiteURL == "" {
		t.Error("site URL is empty, so the sidebar has no label for the row")
	}
	if row.LastSuccessAt != nil {
		t.Error("a source that was never read must not claim a success")
	}
	if row.NextRetryAt == nil {
		t.Error("a kept row needs a retry time or it is polled on every tick")
	}

	var stored models.Feed
	if err := db.First(&stored, "id = ?", row.ID).Error; err != nil {
		t.Fatalf("the row is not in the table: %v", err)
	}
	if stored.ErrorMessage == "" {
		t.Error("the recorded reason did not survive the write")
	}

	// Without the option the same situation still fails, which is what the add-feed dialog relies
	// on. A different address, because the first one now has a row and a subscribe would reuse it.
	strict := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	strictURL := strict.URL
	strict.Close()
	if _, err := svc.Subscribe(context.Background(), strictURL); err == nil {
		t.Error("a strict subscribe to an unreachable address should still fail")
	}
	var leaked int64
	db.Model(&models.Feed{}).Where("url = ?", strictURL).Count(&leaked)
	if leaked != 0 {
		t.Errorf("a strict failure wrote %d rows", leaked)
	}
}

// An address that is not usable at all is still an address the reader can correct, so a keeping
// subscribe writes it too. Only an entry with no address is a parse-level skip, and that decision
// belongs to the OPML reader, not here.
func TestSubscribeKeepOnFailureKeepsAnUnusableAddress(t *testing.T) {
	db := newTestDB(t)
	svc := NewService(db, testFetcher(2*time.Second, ""), 2*time.Hour)

	row, err := svc.SubscribeWithOptions(context.Background(), "ftp://example.com/feed.xml", SubscribeOptions{
		KeepOnFailure: true,
		Title:         "Wrong Scheme",
	})
	if err != nil {
		t.Fatalf("keep on failure: %v", err)
	}
	if row.ErrorMessage == "" {
		t.Error("the reason was not recorded")
	}
	if row.Title != "Wrong Scheme" {
		t.Errorf("title = %q", row.Title)
	}
}

// A kept row is polled like any other, so a source that comes back needs nothing from the reader.
func TestKeptFeedRecoversOnTheNextPoll(t *testing.T) {
	var live bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !live {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		_, _ = w.Write([]byte(testRSS))
	}))
	defer server.Close()

	db := newTestDB(t)
	svc := NewService(db, testFetcher(5*time.Second, ""), 2*time.Hour)

	row, err := svc.SubscribeWithOptions(context.Background(), server.URL, SubscribeOptions{
		KeepOnFailure: true,
	})
	if err != nil {
		t.Fatalf("keep on failure: %v", err)
	}

	live = true
	if _, err := svc.Poll(context.Background(), row); err != nil {
		t.Fatalf("the poll after recovery failed: %v", err)
	}

	var stored models.Feed
	if err := db.First(&stored, "id = ?", row.ID).Error; err != nil {
		t.Fatalf("reload: %v", err)
	}
	if stored.ErrorMessage != "" {
		t.Errorf("the failure was not cleared: %q", stored.ErrorMessage)
	}
	if stored.LastSuccessAt == nil {
		t.Error("the recovered row should record its first success")
	}
	if stored.Title != "Test Feed" {
		t.Errorf("title = %q, want the one from the document", stored.Title)
	}
}

func TestResolveRSSHubURL(t *testing.T) {
	f := testFetcher(5*time.Second, "http://localhost:1200")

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
	bare := testFetcher(5*time.Second, "")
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
	svc := NewService(db, testFetcher(10*time.Second, ""), 2*time.Hour)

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

	svc := NewService(db, testFetcher(10*time.Second, ""), 2*time.Hour)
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

// Ids are the wire format compatibility clients validate: 13 to 19 decimal digits, with a timestamp in the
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

// ---------------------------------------------------------------- icon probing
//
// These drive the probe through the real HTTP stack against httptest sites: the interesting bugs
// live in the interaction between the feed fetch, the row write and the probe's verdict, not in
// any one of them alone.

// iconSite serves a feed with no declared image plus an HTML site that declares one.
func iconSite(t *testing.T) (*httptest.Server, *httptest.Server) {
	t.Helper()

	page := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/favicon.png" {
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write([]byte("PNG"))
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte(`<html><head><link rel="icon" href="/favicon.png"></head><body></body></html>`))
	}))
	t.Cleanup(page.Close)

	feed := `<?xml version="1.0"?><rss version="2.0"><channel>
<title>No Image Feed</title>
<link>` + page.URL + `/</link>
<description>d</description>
<item><title>One</title><link>` + page.URL + `/1</link><guid>one</guid><description>x</description>
<pubDate>Mon, 24 Nov 2025 10:00:00 +0000</pubDate></item>
</channel></rss>`

	feedSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/rss+xml")
		_, _ = w.Write([]byte(feed))
	}))
	t.Cleanup(feedSrv.Close)

	return feedSrv, page
}

// A feed with no declared image gets one from its site, and the verdict is recorded.
func TestPollFillsAMissingIcon(t *testing.T) {
	feedSrv, page := iconSite(t)

	db := newTestDB(t)
	svc := NewService(db, testFetcher(10*time.Second, ""), 2*time.Hour)
	svc.SetIcons(IconOptions{Resolver: icon.NewGuardedResolver(5*time.Second, netguard.AllowAll()), Retry: 30 * 24 * time.Hour})

	row, err := svc.Subscribe(context.Background(), feedSrv.URL)
	if err != nil {
		t.Fatalf("subscribe: %v", err)
	}
	if row.Image != "" {
		t.Fatalf("the test feed should declare no image, got %q", row.Image)
	}

	// Subscribe queues the probe rather than blocking; run it directly so the assertion is not a
	// race against a background goroutine.
	svc.probeIconIfDue(context.Background(), row, time.Now().UTC())

	var got models.Feed
	if err := db.First(&got, "id = ?", row.ID).Error; err != nil {
		t.Fatalf("reload: %v", err)
	}
	if got.Image != page.URL+"/favicon.png" {
		t.Errorf("image = %q, want %q", got.Image, page.URL+"/favicon.png")
	}
	if got.IconStatus != models.IconStatusOK {
		t.Errorf("icon_status = %q, want ok", got.IconStatus)
	}
}

// A site with no icon is recorded as missing, and the retry window keeps it from being re-asked.
func TestIconMissingIsNotRetriedWithinTheWindow(t *testing.T) {
	feedSrv, _ := iconSite(t)

	db := newTestDB(t)
	svc := NewService(db, testFetcher(10*time.Second, ""), 2*time.Hour)
	svc.SetIcons(IconOptions{Resolver: icon.NewGuardedResolver(5*time.Second, netguard.AllowAll()), Retry: 30 * 24 * time.Hour})

	row, err := svc.Subscribe(context.Background(), feedSrv.URL)
	if err != nil {
		t.Fatalf("subscribe: %v", err)
	}

	// Pretend the probe already ran and found nothing.
	checked := time.Now().UTC()
	db.Model(&models.Feed{}).Where("id = ?", row.ID).Updates(map[string]any{
		"icon_status":     models.IconStatusMissing,
		"icon_checked_at": checked,
		"image":           "",
	})

	var reloaded models.Feed
	db.First(&reloaded, "id = ?", row.ID)
	if svc.iconDue(&reloaded, checked.Add(24*time.Hour)) {
		t.Error("a missing verdict inside the retry window should not be re-probed")
	}
	if !svc.iconDue(&reloaded, checked.Add(31*24*time.Hour)) {
		t.Error("a missing verdict past the retry window should be re-probed")
	}
}

// A declared image is authoritative: the probe must not overwrite it.
func TestIconSkipsFeedsWithADeclaredImage(t *testing.T) {
	db := newTestDB(t)
	svc := NewService(db, testFetcher(time.Second, ""), 2*time.Hour)
	svc.SetIcons(IconOptions{Resolver: icon.NewGuardedResolver(time.Second, netguard.AllowAll())})

	row := &models.Feed{ID: "1", URL: "https://x.example/feed", SiteURL: "https://x.example", Image: "https://x.example/logo.png"}
	if svc.iconDue(row, time.Now().UTC()) {
		t.Error("a feed that declares an image should not be probed")
	}
}

// Five consecutive failures downgrade to missing so a dead host stops costing a request per poll.
func TestIconFailuresDowngradeToMissing(t *testing.T) {
	db := newTestDB(t)
	svc := NewService(db, testFetcher(time.Second, ""), 2*time.Hour)
	svc.SetIcons(IconOptions{Resolver: icon.NewGuardedResolver(time.Second, netguard.AllowAll())})

	row := &models.Feed{ID: "1", URL: "https://x.example/feed", SiteURL: "https://x.example"}
	if err := db.Create(row).Error; err != nil {
		t.Fatalf("create: %v", err)
	}

	now := time.Now().UTC()
	for i := 0; i < maxIconFailures; i++ {
		var fresh models.Feed
		db.First(&fresh, "id = ?", row.ID)
		svc.recordIcon(&fresh, IconProbeResult{}, errTest, now)
	}

	var got models.Feed
	db.First(&got, "id = ?", row.ID)
	if got.IconStatus != models.IconStatusMissing {
		t.Errorf("icon_status = %q, want missing after %d failures", got.IconStatus, maxIconFailures)
	}
}

// A site URL on the configured RSSHub instance is that instance's address, not the publisher's.
func TestIconSkipsRSSHubInstanceURLs(t *testing.T) {
	db := newTestDB(t)
	svc := NewService(db, testFetcher(time.Second, "https://rsshub.example.com"), 2*time.Hour)
	svc.SetIcons(IconOptions{
		Resolver: icon.NewGuardedResolver(time.Second, netguard.AllowAll()),
		RSSHub:   "https://rsshub.example.com",
	})

	row := &models.Feed{ID: "1", URL: "rsshub://weibo/user/1", SiteURL: "https://rsshub.example.com/weibo"}
	outcome, err := svc.ProbeIcon(context.Background(), row)
	if err != nil {
		t.Fatalf("probe: %v", err)
	}
	if !outcome.Missing || outcome.URL != "" {
		t.Fatalf("got %+v, want a missing verdict without a request", outcome)
	}
}

// With no resolver configured nothing is probed, which is what the env switch produces.
func TestIconProbingDisabled(t *testing.T) {
	db := newTestDB(t)
	svc := NewService(db, testFetcher(time.Second, ""), 2*time.Hour)

	row := &models.Feed{ID: "1", URL: "https://x.example/feed", SiteURL: "https://x.example"}
	if svc.iconDue(row, time.Now().UTC()) {
		t.Error("probing should be off when no resolver is set")
	}
	outcome, err := svc.ProbeIcon(context.Background(), row)
	if err != nil || !outcome.Missing {
		t.Fatalf("got %+v / %v, want a missing verdict", outcome, err)
	}
}

var errTest = errors.New("test failure")

// A feed served from an aggregator gets the aggregator's icon unless the probe notices that the
// site URL is the feed endpoint itself. This shape was found on a real 34-feed import.
func TestIconSkipsAggregatorEndpoints(t *testing.T) {
	cases := []struct {
		name    string
		feedURL string
		siteURL string
		want    bool
	}{
		{"aggregator route", "https://rsshub.example.com/coolapk/tuwen", "https://rsshub.example.com", true},
		{"aggregator channel", "https://rss.example.com/telegram/channel/x", "https://rss.example.com", true},
		{"publisher feed.xml", "https://blog.example.com/feed.xml", "https://blog.example.com", false},
		{"publisher rss.xml", "https://blog.example.com/rss.xml", "https://blog.example.com", false},
		{"publisher bare feed", "https://blog.example.com/feed", "https://blog.example.com", false},
		{"publisher root feed", "https://blog.example.com/", "https://blog.example.com", false},
		{"different host", "https://feeds.example.net/x", "https://blog.example.com", false},
		{"rsshub scheme", "rsshub://weibo/user/1", "rsshub://weibo", false},
		// The channel <link> is the feed document itself, which is what BlogsClub publishes. The
		// path rule above lets it through because /feed.xml looks like a feed document.
		{"site is the feed document", "https://www.blogsclub.org/feed.xml?sort=time", "https://www.blogsclub.org/feed.xml", true},
		{"site is the feed document, bare", "https://x.example/rss.xml", "https://x.example/rss.xml", true},
	}
	for _, c := range cases {
		if got := isEndpointNotSite(c.feedURL, c.siteURL); got != c.want {
			t.Errorf("%s: isEndpointNotSite(%q, %q) = %v, want %v", c.name, c.feedURL, c.siteURL, got, c.want)
		}
	}
}

func TestLooksLikeFeedDocument(t *testing.T) {
	feeds := []string{"/feed.xml", "/rss.xml", "/feed", "/atom.xml", "/index.xml", "/feed.json", "/", ""}
	for _, p := range feeds {
		if !looksLikeFeedDocument(p) {
			t.Errorf("looksLikeFeedDocument(%q) = false, want true", p)
		}
	}
	pages := []string{"/coolapk/tuwen", "/telegram/channel/x", "/weibo/user/1", "/category/epic-games"}
	for _, p := range pages {
		if looksLikeFeedDocument(p) {
			t.Errorf("looksLikeFeedDocument(%q) = true, want false", p)
		}
	}
}

// A relay's own address says nothing about the publisher, and probing it returns the relay's mark
// as if it were the publisher's. Two real subscriptions hit this: a WeChat bridge whose site URL
// is a Sogou search page, and any route on a public RSSHub host.
func TestIconSkipsRelayHosts(t *testing.T) {
	cases := []struct {
		siteURL string
		want    bool
	}{
		{"http://weixin.sogou.com/weixin?type=1&s_from=input&query=x", true},
		{"https://plink.anyfeeder.com/weixin/x", true},
		{"https://wechat2rss.xlab.app/feed/x.xml", true},
		{"https://rsshub.app/weibo/user/1", true},
		{"https://sub.rsshub.app/weibo/user/1", true},
		{"https://blog.example.com", false},
		{"https://weixin.sogou.com.evil.example/", false},
		{"", false},
	}
	for _, c := range cases {
		if got := isRelayHost(c.siteURL); got != c.want {
			t.Errorf("isRelayHost(%q) = %v, want %v", c.siteURL, got, c.want)
		}
	}
}

// A relay's own page is never the probe target: it says nothing about the publisher, and what it
// answers with is the relay's mark or an anti-bot page. The feed's origin is used instead.
func TestIconProbeDoesNotProbeARelayPage(t *testing.T) {
	db := newTestDB(t)
	svc := NewService(db, testFetcher(time.Second, ""), 2*time.Hour)

	_, page := iconSite(t)
	svc.SetIcons(IconOptions{Resolver: icon.NewGuardedResolver(5*time.Second, netguard.AllowAll()), Retry: 24 * time.Hour})

	// A WeChat bridge whose channel <link> is a Sogou search page. The feed is served by the
	// fixture, so a probe of the origin succeeds and proves the declared page was skipped.
	row := &models.Feed{
		ID:      "1",
		URL:     page.URL + "/feed.xml",
		SiteURL: "http://weixin.sogou.com/weixin?type=1&query=x",
	}
	outcome, err := svc.ProbeIcon(context.Background(), row)
	if err != nil {
		t.Fatalf("probe: %v", err)
	}
	if outcome.URL != page.URL+"/favicon.png" {
		t.Fatalf("icon = %q, want the feed origin's icon %q", outcome.URL, page.URL+"/favicon.png")
	}
}

// ---------------------------------------------------------------- per-site icons

// An aggregator's articles name other sites. Storing that host on the entry is what lets a list
// show one mark per publisher instead of repeating the aggregator down every row.
func TestEntriesRecordThePublishingHost(t *testing.T) {
	db := newTestDB(t)

	feedRow := &models.Feed{
		ID:      newID(),
		URL:     "https://www.boyouquan.com/feed.xml",
		SiteURL: "https://www.boyouquan.com/home?sort=recommended",
		Title:   "Aggregator",
	}
	if err := db.Create(feedRow).Error; err != nil {
		t.Fatalf("create feed: %v", err)
	}

	svc := NewService(db, testFetcher(10*time.Second, ""), 2*time.Hour)
	items := []feed.Item{
		// A wrapped address: the real site is in the query string.
		{GUID: "a", URL: "https://www.boyouquan.com/go?from=feed&link=https%3A%2F%2Fhux.ink%2Fp%2F1", Title: "A"},
		// An address on the aggregator's own host: nothing to record.
		{GUID: "b", URL: "https://www.boyouquan.com/about", Title: "B"},
	}
	if err := svc.storeEntries(feedRow.ID, items, time.Now().UTC()); err != nil {
		t.Fatalf("store: %v", err)
	}

	var rows []models.Entry
	if err := db.Order("guid").Find(&rows).Error; err != nil {
		t.Fatalf("load entries: %v", err)
	}
	if len(rows) != 2 {
		t.Fatalf("got %d rows, want 2", len(rows))
	}
	byGUID := map[string]models.Entry{}
	for _, r := range rows {
		byGUID[r.GUID] = r
	}
	if got := byGUID["a"].SourceHost; got != "hux.ink" {
		t.Errorf("source host = %q, want the wrapped site", got)
	}
	if got := byGUID["b"].SourceHost; got != "" {
		t.Errorf("source host = %q, want empty for the feed's own site", got)
	}
}

// A single-site feed records nothing, which keeps the common case free of extra work and of a
// column that would only ever repeat the subscription.
func TestSingleSiteFeedRecordsNoSourceHost(t *testing.T) {
	db := newTestDB(t)

	feedRow := &models.Feed{ID: newID(), URL: "https://blog.example.com/feed.xml", SiteURL: "https://blog.example.com"}
	if err := db.Create(feedRow).Error; err != nil {
		t.Fatalf("create feed: %v", err)
	}

	svc := NewService(db, testFetcher(10*time.Second, ""), 2*time.Hour)
	items := []feed.Item{{GUID: "a", URL: "https://blog.example.com/posts/1", Title: "One"}}
	if err := svc.storeEntries(feedRow.ID, items, time.Now().UTC()); err != nil {
		t.Fatalf("store: %v", err)
	}

	var row models.Entry
	if err := db.First(&row, "guid = ?", "a").Error; err != nil {
		t.Fatalf("load: %v", err)
	}
	if row.SourceHost != "" {
		t.Errorf("source host = %q, want empty", row.SourceHost)
	}
}

// The per-host cache is filled once and read by every feed that mentions the site.
func TestSourceIconCacheIsSharedAcrossFeeds(t *testing.T) {
	_, page := iconSite(t)

	db := newTestDB(t)
	svc := NewService(db, testFetcher(10*time.Second, ""), 2*time.Hour)
	svc.SetIcons(IconOptions{Resolver: icon.NewGuardedResolver(5*time.Second, netguard.AllowAll()), Retry: 24 * time.Hour})

	// The fixture listens on loopback, so the host recorded for it is 127.0.0.1:port — the same
	// key two different feeds would produce for articles on that site.
	host := strings.TrimPrefix(page.URL, "http://")
	svc.probeSourceIcon(context.Background(), host)

	icons := svc.SourceIcons([]string{host, "unknown.example"})
	got, ok := icons[host]
	if !ok {
		t.Fatalf("no cache row for %s", host)
	}
	if got.Status != models.IconStatusOK || got.Image != page.URL+"/favicon.png" {
		t.Errorf("cache row = %+v, want the fixture icon", got)
	}
	if _, ok := icons["unknown.example"]; ok {
		t.Error("an unknown host should have no row")
	}

	// A second probe of the same host is skipped: the row is already settled.
	before := got.Image
	svc.probeSourceIcon(context.Background(), host)
	again := svc.SourceIcons([]string{host})[host]
	if again.Image != before {
		t.Errorf("a settled host was probed again: %q -> %q", before, again.Image)
	}
}

// A subscription whose declared site is not the publisher's page is probed at the feed's own
// origin instead. Two real shapes: a channel <link> that is the feed document, and a relay's
// landing page. Probing the declared address returns the feed bytes or an anti-bot page, so the
// row ends up blank or wrong; the origin at least answers with the aggregator's own mark.
func TestIconTargetFallsBackToTheFeedOrigin(t *testing.T) {
	svc := &Service{}
	cases := []struct{ name, feed, site, want string }{
		{
			"the site link is the feed document",
			"https://www.blogsclub.org/feed.xml?sort=time",
			"https://www.blogsclub.org/feed.xml",
			"https://www.blogsclub.org/",
		},
		{
			"the site is a relay's search page",
			"https://plink.anyfeeder.com/weixin/dandureading",
			"http://weixin.sogou.com/weixin?type=1&query=x",
			"https://plink.anyfeeder.com/",
		},
		{
			"an aggregator route",
			"https://rss.example.com/coolapk/tuwen",
			"https://rss.example.com",
			"https://rss.example.com/",
		},
		{
			"the publisher's own site is probed unchanged",
			"https://blog.example.com/feed.xml",
			"https://blog.example.com",
			"https://blog.example.com",
		},
	}
	for _, c := range cases {
		if got := svc.iconTarget(c.feed, c.site); got != c.want {
			t.Errorf("%s: iconTarget(%q, %q) = %q, want %q", c.name, c.feed, c.site, got, c.want)
		}
	}
}

// A feed whose declared site is not the publisher's page gets the aggregator's own mark, which is
// at least true, instead of an empty row. This is the BlogsClub shape that used to settle as
// "missing" because the probe fetched the feed document.
func TestIconProbeUsesTheOriginForAnAggregatorFeed(t *testing.T) {
	db := newTestDB(t)
	svc := NewService(db, testFetcher(time.Second, ""), 2*time.Hour)

	// The fixture is reachable; the subscription's feed URL points at it, while its site URL is
	// the feed document itself — the same relationship BlogsClub publishes.
	_, page := iconSite(t)
	feedURL := page.URL + "/feed.xml"
	svc.SetIcons(IconOptions{Resolver: icon.NewGuardedResolver(5*time.Second, netguard.AllowAll())})

	row := &models.Feed{ID: "1", URL: feedURL, SiteURL: feedURL}
	outcome, err := svc.ProbeIcon(context.Background(), row)
	if err != nil {
		t.Fatalf("probe: %v", err)
	}
	if outcome.URL != page.URL+"/favicon.png" {
		t.Fatalf("icon = %q, want the site's icon %q", outcome.URL, page.URL+"/favicon.png")
	}
}
