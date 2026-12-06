package handlers

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"

	"github.com/hark/hark/internal/models"
	"github.com/hark/hark/internal/netguard"
	"github.com/hark/hark/internal/readability"
	"github.com/hark/hark/internal/store"
)

// Entries are shared across accounts: one fetch serves every subscriber. That makes the ownership
// check the only thing standing between two readers, so it is pinned here rather than left to the
// end-to-end script.

func newHandlerDB(t *testing.T) *store.Store {
	t.Helper()
	dir := t.TempDir()
	db, err := gorm.Open(sqlite.Open(dir+"/test.db?_pragma=journal_mode(WAL)"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	if err := db.AutoMigrate(models.AllModels()...); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("handle: %v", err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	return store.New(db)
}

// fixture creates two accounts, a private feed owned by the first, and one entry in it.
func fixture(t *testing.T, st *store.Store) (owner, other *models.User, entry *models.Entry) {
	t.Helper()
	db := st.DB()

	owner = &models.User{ID: "u-owner", Email: "owner@example.com", PasswordHash: "x", AccountKey: "owner", Role: models.RoleUser}
	other = &models.User{ID: "u-other", Email: "other@example.com", PasswordHash: "x", AccountKey: "other", Role: models.RoleUser}
	for _, u := range []*models.User{owner, other} {
		if err := db.Create(u).Error; err != nil {
			t.Fatalf("create user: %v", err)
		}
	}

	feed := &models.Feed{ID: "f-1", URL: "https://example.com/feed.xml", Title: "Example"}
	if err := db.Create(feed).Error; err != nil {
		t.Fatalf("create feed: %v", err)
	}
	sub := &models.Subscription{ID: "s-1", UserID: owner.ID, FeedID: feed.ID, IsPrivate: true}
	if err := db.Create(sub).Error; err != nil {
		t.Fatalf("create subscription: %v", err)
	}

	entry = &models.Entry{
		ID:          "e-1",
		FeedID:      feed.ID,
		GUID:        "guid-1",
		Title:       "Shared entry",
		Content:     "TOP SECRET BODY",
		PublishedAt: time.Now().UTC(),
	}
	if err := db.Create(entry).Error; err != nil {
		t.Fatalf("create entry: %v", err)
	}
	return owner, other, entry
}

// call runs one handler with the account parked in the context, which is what the session
// middleware does in production.
func call(t *testing.T, user *models.User, method, target string, handler gin.HandlerFunc) *httptest.ResponseRecorder {
	t.Helper()
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(func(c *gin.Context) {
		if user != nil {
			c.Set("hark.user", user)
		}
		c.Next()
	})
	path := target
	if i := strings.IndexByte(path, 0x3f); i >= 0 {
		path = path[:i]
	}
	r.Handle(method, path, handler)

	req := httptest.NewRequest(method, target, nil)
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	return rec
}

func TestEntryGetHidesAnotherAccountsEntry(t *testing.T) {
	st := newHandlerDB(t)
	owner, other, entry := fixture(t, st)
	article := NewArticle(st, readability.NewGuardedExtractor(time.Second, netguard.AllowAll()))

	rec := call(t, owner, http.MethodGet, "/entries?id="+entry.ID, article.EntryGet)
	if rec.Code != http.StatusOK {
		t.Fatalf("owner: status %d, want 200", rec.Code)
	}
	if body := rec.Body.String(); !strings.Contains(body, "TOP SECRET BODY") {
		t.Fatalf("owner body did not include the entry: %s", body)
	}

	// The compatibility endpoint answers null rather than 404; what matters is that it answers
	// nothing about the entry.
	rec = call(t, other, http.MethodGet, "/entries?id="+entry.ID, article.EntryGet)
	if body := rec.Body.String(); strings.Contains(body, "TOP SECRET BODY") || strings.Contains(body, entry.Title) {
		t.Fatalf("another account read the entry: %s", body)
	}
}

func TestAPIServerEntryIsScoped(t *testing.T) {
	st := newHandlerDB(t)
	_, other, entry := fixture(t, st)
	api := NewAPIServer(st.DB(), nil)

	rec := call(t, other, http.MethodGet, "/api/v1/entries/"+entry.ID, api.Entry)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status %d, want 404", rec.Code)
	}
	if strings.Contains(rec.Body.String(), "TOP SECRET BODY") {
		t.Fatal("the v1 detail endpoint leaked another account's entry")
	}
}

func TestFeedPreviewIsScoped(t *testing.T) {
	st := newHandlerDB(t)
	_, other, _ := fixture(t, st)
	sub := NewSubscription(st, nil)

	rec := call(t, other, http.MethodGet, "/feeds?id=f-1", sub.Feed)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status %d, want 404", rec.Code)
	}
}
