package handlers

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/hark/hark/internal/auth"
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
		AccountKey: "admin", Role: models.RoleAdmin,
	}
	member = &models.User{
		ID: "u-member", Email: "member@example.com", PasswordHash: "x",
		AccountKey: "member", Role: models.RoleUser,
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
		{"password", http.MethodPatch, "/api/v1/members/:id", "/api/v1/members/u-admin", `{"password":"Passw0rd!"}`, handler.Update},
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
		AccountKey: "admin2", Role: models.RoleAdmin,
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
		AccountKey: "admin3", Role: models.RoleAdmin,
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
	if got := byID[admin.ID].SessionCount; got == nil || *got != 0 {
		t.Fatalf("admin sessionCount = %v, want 0", got)
	}
	if got := byID[member.ID].SessionCount; got == nil || *got != 1 {
		t.Fatalf("member sessionCount = %v, want 1", got)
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

// TestUpdateEditsProfile pins the three fields the edit form sends besides role and state.
func TestUpdateEditsProfile(t *testing.T) {
	st := newHandlerDB(t)
	admin, member := memberFixture(t, st)
	handler := NewMembers(st)

	if err := st.CreateSession(member.ID, "hash-member", "ua", "192.0.2.1", time.Hour); err != nil {
		t.Fatalf("create session: %v", err)
	}

	rec := memberCall(t, admin, http.MethodPatch, "/api/v1/members/:id",
		"/api/v1/members/"+member.ID,
		`{"name":"Renamed","email":"renamed@example.com","password":"NewPass123!"}`,
		handler.Update)
	if rec.Code != http.StatusOK {
		t.Fatalf("update: status %d (%s)", rec.Code, rec.Body.String())
	}

	var payload struct {
		Member MemberView `json:"member"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if payload.Member.Name != "Renamed" {
		t.Fatalf("name = %q", payload.Member.Name)
	}
	if payload.Member.Email != "renamed@example.com" {
		t.Fatalf("email = %q", payload.Member.Email)
	}
	// The account id is minted once and never changes: editing the profile must leave it alone.
	if payload.Member.AccountID != "member" {
		t.Fatalf("accountId = %q, want member", payload.Member.AccountID)
	}

	// The new password is the one that works, and the old sessions are gone.
	updated, err := st.UserByID(member.ID)
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if err := auth.CheckPassword(updated.PasswordHash, "NewPass123!"); err != nil {
		t.Fatalf("the new password does not verify: %v", err)
	}
	var sessions int64
	if err := st.DB().Model(&models.Session{}).Where("user_id = ?", member.ID).Count(&sessions).Error; err != nil {
		t.Fatalf("count sessions: %v", err)
	}
	if sessions != 0 {
		t.Fatalf("sessions after a password change = %d, want 0", sessions)
	}
}

// TestUpdateRefusesDuplicateEmail keeps the unique column from surfacing as a 500.
func TestUpdateRefusesDuplicateEmail(t *testing.T) {
	st := newHandlerDB(t)
	admin, member := memberFixture(t, st)
	handler := NewMembers(st)

	// A third account, so the address is a real duplicate rather than the first-boot placeholder,
	// which is refused earlier and for a different reason.
	other := &models.User{
		ID: "u-other", Email: "other@example.com", PasswordHash: "x",
		AccountKey: "other", Role: models.RoleUser,
	}
	if err := st.DB().Create(other).Error; err != nil {
		t.Fatalf("create other: %v", err)
	}

	rec := memberCall(t, admin, http.MethodPatch, "/api/v1/members/:id",
		"/api/v1/members/"+member.ID, `{"email":"other@example.com"}`, handler.Update)
	if rec.Code != http.StatusConflict {
		t.Fatalf("duplicate email: status %d, want 409 (%s)", rec.Code, rec.Body.String())
	}
}

// TestSelfPasswordChangeNeedsCurrentPassword pins the credential check on the administrator's own
// account.
//
// Without it a stolen session is a permanent takeover: the thief already holds the cookie, so
// setting a new password from it costs nothing and locks the real owner out of their own instance.
func TestSelfPasswordChangeNeedsCurrentPassword(t *testing.T) {
	st := newHandlerDB(t)
	admin, _ := memberFixture(t, st)
	handler := NewMembers(st)

	// The fixture's stored hash is a placeholder that no password matches, so give the account a
	// real one first.
	hash, err := auth.HashPassword("OwnerPass123!")
	if err != nil {
		t.Fatalf("hash: %v", err)
	}
	admin.PasswordHash = hash
	if err := st.SaveUser(admin); err != nil {
		t.Fatalf("save: %v", err)
	}

	rec := memberCall(t, admin, http.MethodPatch, "/api/v1/members/:id",
		"/api/v1/members/"+admin.ID, `{"password":"Hijacked999!"}`, handler.Update)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("self password change without the current one: status %d, want 401 (%s)", rec.Code, rec.Body.String())
	}

	rec = memberCall(t, admin, http.MethodPatch, "/api/v1/members/:id",
		"/api/v1/members/"+admin.ID, `{"currentPassword":"OwnerPass123!","password":"Hijacked999!"}`, handler.Update)
	if rec.Code != http.StatusOK {
		t.Fatalf("self password change with the current one: status %d (%s)", rec.Code, rec.Body.String())
	}
	updated, err := st.UserByID(admin.ID)
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if err := auth.CheckPassword(updated.PasswordHash, "Hijacked999!"); err != nil {
		t.Fatalf("the new password does not verify: %v", err)
	}
}

// TestSelfPasswordChangeKeepsTheRequestingLogin pins the half of the session rule the reader
// notices: the page they saved from stays signed in, every other login goes.
func TestSelfPasswordChangeKeepsTheRequestingLogin(t *testing.T) {
	st := newHandlerDB(t)
	admin, _ := memberFixture(t, st)
	handler := NewMembers(st)

	hash, err := auth.HashPassword("OwnerPass123!")
	if err != nil {
		t.Fatalf("hash: %v", err)
	}
	admin.PasswordHash = hash
	if err := st.SaveUser(admin); err != nil {
		t.Fatalf("save: %v", err)
	}
	// The cookie the handler compares against is the token hash, so the row that must survive is
	// the one keyed by the hash of the token this request carries.
	const token = "phone-token"
	for _, h := range []string{auth.HashToken(token), "hash-laptop"} {
		if err := st.CreateSession(admin.ID, h, "ua", "192.0.2.1", time.Hour); err != nil {
			t.Fatalf("create session: %v", err)
		}
	}

	rec := memberCallWithCookie(t, admin, "hark_session", token,
		http.MethodPatch, "/api/v1/members/:id", "/api/v1/members/"+admin.ID,
		`{"currentPassword":"OwnerPass123!","password":"Hijacked999!"}`, handler.Update)
	if rec.Code != http.StatusOK {
		t.Fatalf("self password change: status %d (%s)", rec.Code, rec.Body.String())
	}
	rows, err := st.ListSessions(admin.ID)
	if err != nil {
		t.Fatalf("list sessions: %v", err)
	}
	if len(rows) != 1 {
		t.Fatalf("sessions after a self password change = %d, want 1", len(rows))
	}
	if rows[0].TokenHash != auth.HashToken(token) {
		t.Fatalf("the surviving session is not the one that made the request")
	}
}

// TestSelfEditsWithoutPasswordKeepSessions pins the other direction: changing only the name must
// not sign anybody out.
func TestSelfEditsWithoutPasswordKeepSessions(t *testing.T) {
	st := newHandlerDB(t)
	admin, _ := memberFixture(t, st)
	handler := NewMembers(st)

	if err := st.CreateSession(admin.ID, "hash-phone", "ua", "192.0.2.1", time.Hour); err != nil {
		t.Fatalf("create session: %v", err)
	}

	rec := memberCall(t, admin, http.MethodPatch, "/api/v1/members/:id",
		"/api/v1/members/"+admin.ID, `{"name":"Renamed Owner"}`, handler.Update)
	if rec.Code != http.StatusOK {
		t.Fatalf("rename: status %d (%s)", rec.Code, rec.Body.String())
	}
	rows, err := st.ListSessions(admin.ID)
	if err != nil {
		t.Fatalf("list sessions: %v", err)
	}
	if len(rows) != 1 {
		t.Fatalf("sessions after a rename = %d, want 1", len(rows))
	}
}

// TestCreateDerivesTheNameFromTheAddress pins what a blank name means.
//
// The form's name field says "leave blank to use the address prefix". Deriving it at creation keeps
// the name put when the address later changes, which deriving it on read would not.
func TestCreateDerivesTheNameFromTheAddress(t *testing.T) {
	st := newHandlerDB(t)
	admin, _ := memberFixture(t, st)
	handler := NewMembers(st)

	rec := memberCall(t, admin, http.MethodPost, "/api/v1/members", "/api/v1/members",
		`{"email":"carol.smith@example.com","password":"CarolPass123!"}`, handler.Create)
	if rec.Code != http.StatusOK {
		t.Fatalf("create: status %d (%s)", rec.Code, rec.Body.String())
	}
	var payload struct {
		Member MemberView `json:"member"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if payload.Member.Name != "carol.smith" {
		t.Fatalf("name = %q, want carol.smith", payload.Member.Name)
	}
	// The account id is minted, not derived from the address: a reader must not be able to guess it.
	if !regexp.MustCompile(`^[0-9a-z]{16}$`).MatchString(payload.Member.AccountID) {
		t.Fatalf("accountId = %q, want 16 lower-case base36 characters", payload.Member.AccountID)
	}
}

// TestAccountIDSurvivesAnAddressChange pins the reason the id exists.
func TestAccountIDSurvivesAnAddressChange(t *testing.T) {
	st := newHandlerDB(t)
	admin, member := memberFixture(t, st)
	handler := NewMembers(st)

	before := member.AccountKey
	rec := memberCall(t, admin, http.MethodPatch, "/api/v1/members/:id",
		"/api/v1/members/"+member.ID, `{"email":"moved@example.com"}`, handler.Update)
	if rec.Code != http.StatusOK {
		t.Fatalf("update: status %d (%s)", rec.Code, rec.Body.String())
	}

	after, err := st.UserByID(member.ID)
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if after.AccountKey != before {
		t.Fatalf("accountId changed from %q to %q", before, after.AccountKey)
	}
}

// TestProfileFieldsAreBounded pins the limits SQLite does not enforce.
func TestProfileFieldsAreBounded(t *testing.T) {
	st := newHandlerDB(t)
	admin, member := memberFixture(t, st)
	handler := NewMembers(st)

	long := strings.Repeat("a", 200)
	cases := []struct {
		name string
		body string
	}{
		{"name too long", `{"name":"` + strings.Repeat("b", 300) + `"}`},
		{"email too long", `{"email":"` + strings.Repeat("c", 260) + `@example.com"}`},
		{"email without an at sign", `{"email":"` + long + `"}`},
	}
	for _, tc := range cases {
		rec := memberCall(t, admin, http.MethodPatch, "/api/v1/members/:id",
			"/api/v1/members/"+member.ID, tc.body, handler.Update)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("%s: status %d, want 400 (%s)", tc.name, rec.Code, rec.Body.String())
		}
	}
}

// memberCallWithCookie is memberCall with a session cookie attached.
func memberCallWithCookie(
	t *testing.T,
	user *models.User,
	cookieName, cookieValue, method, route, target, body string,
	handler gin.HandlerFunc,
) *httptest.ResponseRecorder {
	t.Helper()
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set("hark.user", user)
		c.Next()
	})
	r.Handle(method, route, handler)

	req := httptest.NewRequest(method, target, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.AddCookie(&http.Cookie{Name: cookieName, Value: cookieValue})
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	return rec
}
