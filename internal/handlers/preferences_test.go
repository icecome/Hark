package handlers

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/hark/hark/internal/models"
	"github.com/hark/hark/internal/store"
)

// The preference payload is one JSON blob per account, so the two things that can go wrong are
// silent: a PATCH that resets the fields it did not send, and a stored value the interface cannot
// render. Both are pinned here rather than left to the end-to-end script, which only ever toggles
// the switches it knows about.

func preferenceFixture(t *testing.T, st *store.Store) *models.User {
	t.Helper()
	user := &models.User{
		ID: "u-prefs", Email: "prefs@example.com", PasswordHash: "x",
		AccountKey: "prefs", Role: models.RoleUser,
	}
	if err := st.DB().Create(user).Error; err != nil {
		t.Fatalf("create user: %v", err)
	}
	return user
}

// patchPreferences runs one PATCH and decodes the answer.
func patchPreferences(t *testing.T, api *APIServer, user *models.User, body string) (*httptest.ResponseRecorder, Preferences) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set("hark.user", user)
		c.Next()
	})
	r.PATCH("/preferences", api.UpdatePreferences)

	req := httptest.NewRequest(http.MethodPatch, "/preferences", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)

	var prefs Preferences
	if rec.Code == http.StatusOK {
		if err := json.Unmarshal(rec.Body.Bytes(), &prefs); err != nil {
			t.Fatalf("decode: %v", err)
		}
	}
	return rec, prefs
}

func TestPreferencesDefaultsAreUnfiltered(t *testing.T) {
	api := NewAPIServer(newHandlerDB(t).DB(), nil)
	got := DefaultPreferences()

	if got.DefaultView != AllViews {
		t.Errorf("defaultView %d, want %d (no filter)", got.DefaultView, AllViews)
	}
	if got.DefaultUnreadOnly {
		t.Error("defaultUnreadOnly is on; a fresh window must show both read states")
	}
	if !got.MarkReadOnOpen {
		t.Error("markReadOnOpen is off; opening an article is the reader's read action")
	}
	if got.PageSize != 30 {
		t.Errorf("pageSize %d, want 30", got.PageSize)
	}
	if got.NewFeedView != 0 {
		t.Errorf("newFeedView %d, want 0", got.NewFeedView)
	}
	_ = api
}

// TestPreferencesPatchKeepsUnsentFields is the regression the pointer fields exist for: toggling one
// switch used to write the zero value into every other one.
func TestPreferencesPatchKeepsUnsentFields(t *testing.T) {
	st := newHandlerDB(t)
	user := preferenceFixture(t, st)
	api := NewAPIServer(st.DB(), nil)

	rec, prefs := patchPreferences(t, api, user, `{"defaultView":2,"defaultUnreadOnly":true,"pageSize":50}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("first patch: status %d, body %s", rec.Code, rec.Body.String())
	}
	if prefs.DefaultView != 2 || !prefs.DefaultUnreadOnly || prefs.PageSize != 50 {
		t.Fatalf("first patch did not land: %+v", prefs)
	}

	rec, prefs = patchPreferences(t, api, user, `{"hidePrivate":true}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("second patch: status %d, body %s", rec.Code, rec.Body.String())
	}
	if prefs.DefaultView != 2 || !prefs.DefaultUnreadOnly || prefs.PageSize != 50 {
		t.Fatalf("a patch of another field reset the window state: %+v", prefs)
	}
	if !prefs.HidePrivate {
		t.Fatal("hidePrivate did not land")
	}
	// The field the first patch never mentioned keeps its default rather than its zero value.
	if !prefs.HideReadFeeds {
		t.Error("hideReadFeeds lost its default true")
	}
	if !prefs.MarkReadOnOpen {
		t.Error("markReadOnOpen lost its default true")
	}
}

// TestPreferencesRejectsUnrenderableValues pins the guard: a stored view the sidebar has no row for
// makes the subscription disappear, and a page size outside the offered set is an unbounded query.
func TestPreferencesRejectsUnrenderableValues(t *testing.T) {
	st := newHandlerDB(t)
	user := preferenceFixture(t, st)
	api := NewAPIServer(st.DB(), nil)

	cases := []struct{ name, body string }{
		{"view above the tab set", `{"defaultView":4}`},
		{"view below the all-views value", `{"defaultView":-2}`},
		{"new feed view above the tab set", `{"newFeedView":5}`},
		{"new feed view of all-views", `{"newFeedView":-1}`},
		{"page size outside the offered set", `{"pageSize":5000}`},
	}
	for _, item := range cases {
		rec, _ := patchPreferences(t, api, user, item.body)
		if rec.Code != http.StatusBadRequest {
			t.Errorf("%s: status %d, want 400", item.name, rec.Code)
		}
	}

	// Nothing was written, so the stored row is still absent and the defaults answer.
	var rows int64
	if err := st.DB().Model(&models.Setting{}).Count(&rows).Error; err != nil {
		t.Fatalf("count: %v", err)
	}
	if rows != 0 {
		t.Errorf("a rejected patch wrote %d row(s)", rows)
	}
}

// TestPreferencesGetFillsMissingKeys covers the upgrade path: a payload written before a field
// existed must decode over the defaults, not over zero values.
func TestPreferencesGetFillsMissingKeys(t *testing.T) {
	st := newHandlerDB(t)
	user := preferenceFixture(t, st)
	api := NewAPIServer(st.DB(), nil)

	row := models.Setting{UserID: user.ID, Tab: preferencesTab, Payload: `{"hidePrivate":true}`}
	if err := st.DB().Create(&row).Error; err != nil {
		t.Fatalf("seed: %v", err)
	}

	rec := call(t, user, http.MethodGet, "/preferences", api.GetPreferences)
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d", rec.Code)
	}
	var prefs Preferences
	if err := json.Unmarshal(rec.Body.Bytes(), &prefs); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if !prefs.HidePrivate {
		t.Error("the stored field was lost")
	}
	if prefs.DefaultView != AllViews || prefs.PageSize != 30 || !prefs.MarkReadOnOpen {
		t.Errorf("missing keys did not fall back to the defaults: %+v", prefs)
	}
}
