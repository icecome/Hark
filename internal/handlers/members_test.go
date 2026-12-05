package handlers

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/hark/hark/internal/models"
	"github.com/hark/hark/internal/store"
)

// The member surface is where an instance can be broken beyond repair: every guard here protects a
// state that cannot be argued back afterwards. These tests pin the guards, not the happy paths.

// memberFixture builds an instance with one administrator who can sign in and one member.
func memberFixture(t *testing.T, st *store.Store) (admin, member *models.User) {
	t.Helper()

	admin = &models.User{
		ID: "u-admin", Email: "admin@example.com", PasswordHash: "x",
		Handle: "admin", Role: models.RoleAdmin,
	}
	member = &models.User{
		ID: "u-member", Email: "member@example.com", PasswordHash: "x",
		Handle: "member", Role: models.RoleUser,
	}
	for _, u := range []*models.User{admin, member} {
		if err := st.DB().Create(u).Error; err != nil {
			t.Fatalf("create user: %v", err)
		}
	}
	return admin, member
}

// memberCall runs one member handler with the account parked in the context.
//
// Separate from the `call` helper in ownership_test.go because these endpoints take a body and a
// path parameter, and because the JSON they return is what the assertions read.
func memberCall(
	t *testing.T,
	user *models.User,
	method, route, target, body string,
	handler gin.HandlerFunc,
) *httptest.ResponseRecorder {
	t.Helper()
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(func(c *gin.Context) {
		if user != nil {
			c.Set("hark.user", user)
		}
		c.Next()
	})
	r.Handle(method, route, handler)

	var req *http.Request
	if body == "" {
		req = httptest.NewRequest(method, target, nil)
	} else {
		req = httptest.NewRequest(method, target, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	return rec
}

// TestMembersRejectNonAdministrators pins the boundary the frontend hides but the server owns.
func TestMembersRejectNonAdministrators(t *testing.T) {
	st := newHandlerDB(t)
	_, member := memberFixture(t, st)
	handler := NewMembers(st)

	cases := []struct {
		name    string
		method  string
		route   string
		target  string
		body    string
		handler gin.HandlerFunc
	}{
		{"list", http.MethodGet, "/api/v1/members", "/api/v1/members", "", handler.List},
		{"create", http.MethodPost, "/api/v1/members", "/api/v1/members", `{"email":"x@example.com","password":"Passw0rd!"}`, handler.Create},
		{"update", http.MethodPatch, "/api/v1/members/:id", "/api/v1/members/u-admin", `{"role":"user"}`, handler.Update},
		{"delete", http.MethodDelete, "/api/v1/members/:id", "/api/v1/members/u-admin", "", handler.Delete},
		{"password", http.MethodPost, "/api/v1/members/:id/password", "/api/v1/members/u-admin/password", `{"password":"Passw0rd!"}`, handler.ResetPassword},
	}
	for _, tc := range cases {
		rec := memberCall(t, member, tc.method, tc.route, tc.target, tc.body, tc.handler)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("%s: a member got %d, want 403", tc.name, rec.Code)
		}
	}
}

// TestMembersKeepOneAdministrator covers invariant 1 on all three paths that can remove one.
func TestMembersKeepOneAdministrator(t *testing.T) {
	st := newHandlerDB(t)
	admin, member := memberFixture(t, st)
	handler := NewMembers(st)

	// A second administrator exists only for this test to remove; with two, demoting one is legal.
	second := &models.User{
		ID: "u-admin2", Email: "admin2@example.com", PasswordHash: "x",
		Handle: "admin2", Role: models.RoleAdmin,
	}
	if err := st.DB().Create(second).Error; err != nil {
		t.Fatalf("create second admin: %v", err)
	}

	// With two administrators, demoting one is allowed.
	rec := memberCall(t, admin, http.MethodPatch, "/api/v1/members/:id",
		"/api/v1/members/u-admin2", `{"role":"user"}`, handler.Update)
	if rec.Code != http.StatusOK {
		t.Fatalf("demoting with a spare administrator: status %d, want 200 (%s)", rec.Code, rec.Body.String())
	}

	// Now the caller is the only one left, and every path that would remove them is refused.
	rec = memberCall(t, admin, http.MethodPatch, "/api/v1/members/:id",
		"/api/v1/members/u-admin", `{"role":"user"}`, handler.Update)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("self-demotion: status %d, want 400", rec.Code)
	}

	// A different administrator demoting the last one is refused by the same guard, so the check
	// has to run before the "not yourself" check rather than instead of it.
	promoted := &models.User{
		ID: "u-admin3", Email: "admin3@example.com", PasswordHash: "x",
		Handle: "admin3", Role: models.RoleAdmin,
	}
	if err := st.DB().Create(promoted).Error; err != nil {
		t.Fatalf("create third admin: %v", err)
	}
	// Disable the spare, so admin is again the only one who can sign in.
	if err := st.DB().Model(&models.User{}).Where("id = ?", promoted.ID).
		Update("disabled", true).Error; err != nil {
		t.Fatalf("disable spare: %v", err)
	}
	rec = memberCall(t, promoted, http.MethodDelete, "/api/v1/members/:id",
		"/api/v1/members/u-admin", "", handler.Delete)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("deleting the last usable administrator: status %d, want 400", rec.Code)
	}

	_ = member
}

// TestMembersRefuseSelfDestruction covers invariant 2.
func TestMembersRefuseSelfDestruction(t *testing.T) {
	st := newHandlerDB(t)
	admin, _ := memberFixture(t, st)
	handler := NewMembers(st)

	rec := memberCall(t, admin, http.MethodPatch, "/api/v1/members/:id",
		"/api/v1/members/u-admin", `{"disabled":true}`, handler.Update)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("self-disable: status %d, want 400", rec.Code)
	}

	rec = memberCall(t, admin, http.MethodDelete, "/api/v1/members/:id",
		"/api/v1/members/u-admin", "", handler.Delete)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("self-delete: status %d, want 400", rec.Code)
	}
}

// TestMembersDeleteKeepsFeeds covers invariant 4: deleting an account drops its own rows and leaves
// the shared feed alone, even when that leaves the feed with no subscriber.
func TestMembersDeleteKeepsFeeds(t *testing.T) {
	st := newHandlerDB(t)
	admin, member := memberFixture(t, st)
	handler := NewMembers(st)

	feed := &models.Feed{ID: "f-keep", URL: "https://example.com/feed.xml", Title: "Kept"}
	if err := st.DB().Create(feed).Error; err != nil {
		t.Fatalf("create feed: %v", err)
	}
	sub := &models.Subscription{ID: "s-keep", UserID: member.ID, FeedID: feed.ID}
	if err := st.DB().Create(sub).Error; err != nil {
		t.Fatalf("create subscription: %v", err)
	}
	entry := &models.Entry{
		ID: "e-keep", FeedID: feed.ID, GUID: "g-keep",
		Title: "Article", PublishedAt: time.Now().UTC(),
	}
	if err := st.DB().Create(entry).Error; err != nil {
		t.Fatalf("create entry: %v", err)
	}

	rec := memberCall(t, admin, http.MethodDelete, "/api/v1/members/:id",
		"/api/v1/members/"+member.ID, "", handler.Delete)
	if rec.Code != http.StatusOK {
		t.Fatalf("delete: status %d (%s)", rec.Code, rec.Body.String())
	}

	var payload struct {
		RemovedSubscriptions int64 `json:"removedSubscriptions"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if payload.RemovedSubscriptions != 1 {
		t.Fatalf("removedSubscriptions = %d, want 1", payload.RemovedSubscriptions)
	}

	if _, err := st.UserByID(member.ID); err == nil {
		t.Fatal("the account row survived the delete")
	}
	var subs int64
	if err := st.DB().Model(&models.Subscription{}).Where("user_id = ?", member.ID).Count(&subs).Error; err != nil {
		t.Fatalf("count subscriptions: %v", err)
	}
	if subs != 0 {
		t.Fatalf("%d subscriptions survived the delete", subs)
	}
	// The feed and its articles are shared; they must outlive the last subscription that pointed
	// at them, or another member following the same site would lose its history.
	var feeds int64
	if err := st.DB().Model(&models.Feed{}).Where("id = ?", feed.ID).Count(&feeds).Error; err != nil {
		t.Fatalf("count feeds: %v", err)
	}
	if feeds != 1 {
		t.Fatalf("the feed row was deleted; it is shared and must stay")
	}
	var entries int64
	if err := st.DB().Model(&models.Entry{}).Where("id = ?", entry.ID).Count(&entries).Error; err != nil {
		t.Fatalf("count entries: %v", err)
	}
	if entries != 1 {
		t.Fatalf("the article was deleted; it is shared and must stay")
	}
}

// TestDisableDropsSessions pins what "disabled" means: the account is out on the next request, not
// in thirty days when its cookie expires.
func TestDisableDropsSessions(t *testing.T) {
	st := newHandlerDB(t)
	admin, member := memberFixture(t, st)
	handler := NewMembers(st)

	if err := st.CreateSession(member.ID, "hash-member", "ua", "192.0.2.1", time.Hour); err != nil {
		t.Fatalf("create session: %v", err)
	}
	var before int64
	if err := st.DB().Model(&models.Session{}).Where("user_id = ?", member.ID).Count(&before).Error; err != nil {
		t.Fatalf("count sessions: %v", err)
	}
	if before != 1 {
		t.Fatalf("sessions before disable = %d, want 1", before)
	}

	rec := memberCall(t, admin, http.MethodPatch, "/api/v1/members/:id",
		"/api/v1/members/"+member.ID, `{"disabled":true}`, handler.Update)
	if rec.Code != http.StatusOK {
		t.Fatalf("disable: status %d (%s)", rec.Code, rec.Body.String())
	}

	var after int64
	if err := st.DB().Model(&models.Session{}).Where("user_id = ?", member.ID).Count(&after).Error; err != nil {
		t.Fatalf("count sessions: %v", err)
	}
	if after != 0 {
		t.Fatalf("sessions after disable = %d, want 0", after)
	}
}

// TestMembersListReportsSessions pins the two numbers the list carries beyond identity: who the
// caller is, and whether anything is still signed in.
func TestMembersListReportsSessions(t *testing.T) {
	st := newHandlerDB(t)
	admin, member := memberFixture(t, st)
	handler := NewMembers(st)

	if err := st.CreateSession(member.ID, "hash-member", "ua", "192.0.2.1", time.Hour); err != nil {
		t.Fatalf("create session: %v", err)
	}

	rec := memberCall(t, admin, http.MethodGet, "/api/v1/members", "/api/v1/members", "", handler.List)
	if rec.Code != http.StatusOK {
		t.Fatalf("list: status %d", rec.Code)
	}

	var payload struct {
		Items []MemberView `json:"items"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode: %v", err)
	}

	byID := map[string]MemberView{}
	for _, item := range payload.Items {
		byID[item.ID] = item
	}
	if !byID[admin.ID].IsSelf {
		t.Fatal("the caller was not marked as self")
	}
	if byID[admin.ID].SessionCount != 0 {
		t.Fatalf("admin sessionCount = %d, want 0", byID[admin.ID].SessionCount)
	}
	if byID[member.ID].SessionCount != 1 {
		t.Fatalf("member sessionCount = %d, want 1", byID[member.ID].SessionCount)
	}
}

// TestRevokeIsScopedToTheCaller pins the one condition that keeps a session id from being a key to
// somebody else's login.
func TestRevokeIsScopedToTheCaller(t *testing.T) {
	st := newHandlerDB(t)
	admin, member := memberFixture(t, st)
	handler := NewSessions(st)

	if err := st.CreateSession(member.ID, "hash-member", "ua", "192.0.2.1", time.Hour); err != nil {
		t.Fatalf("create session: %v", err)
	}
	var row models.Session
	if err := st.DB().Where("user_id = ?", member.ID).First(&row).Error; err != nil {
		t.Fatalf("load session: %v", err)
	}
	if row.ID == "" {
		t.Fatal("CreateSession did not assign an id; the security pane needs one to name the row")
	}

	rec := memberCall(t, admin, http.MethodDelete, "/api/v1/sessions/:id",
		"/api/v1/sessions/"+row.ID, "", handler.Revoke)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("another account revoked a login: status %d, want 404", rec.Code)
	}

	rec = memberCall(t, member, http.MethodDelete, "/api/v1/sessions/:id",
		"/api/v1/sessions/"+row.ID, "", handler.Revoke)
	if rec.Code != http.StatusOK {
		t.Fatalf("owner revoking own login: status %d (%s)", rec.Code, rec.Body.String())
	}
}

// TestCreateRequiresPassword pins the shape of account creation on a self-hosted instance: an
// administrator types the password, and the account can sign in immediately. An account without one
// would be a row nobody can use, waiting on an invitation flow this product does not have.
func TestCreateRequiresPassword(t *testing.T) {
	st := newHandlerDB(t)
	admin, _ := memberFixture(t, st)
	handler := NewMembers(st)

	rec := memberCall(t, admin, http.MethodPost, "/api/v1/members", "/api/v1/members",
		`{"email":"nopass@example.com"}`, handler.Create)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("creating without a password: status %d, want 400 (%s)", rec.Code, rec.Body.String())
	}

	var count int64
	if err := st.DB().Model(&models.User{}).Where("email = ?", "nopass@example.com").Count(&count).Error; err != nil {
		t.Fatalf("count: %v", err)
	}
	if count != 0 {
		t.Fatal("the account was created without a password")
	}

	// With a password it is created and can be used right away.
	rec = memberCall(t, admin, http.MethodPost, "/api/v1/members", "/api/v1/members",
		`{"email":"boss@example.com","password":"Passw0rd!","role":"admin"}`, handler.Create)
	if rec.Code != http.StatusOK {
		t.Fatalf("creating with a password: status %d (%s)", rec.Code, rec.Body.String())
	}

	var created models.User
	if err := st.DB().Where("email = ?", "boss@example.com").First(&created).Error; err != nil {
		t.Fatalf("load created: %v", err)
	}
	if created.PasswordHash == "" {
		t.Fatal("the created account has no password hash")
	}
	if created.Role != models.RoleAdmin {
		t.Fatalf("role = %q, want admin", created.Role)
	}
}
