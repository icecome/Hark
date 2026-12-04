package handlers

import (
	"strings"
	"testing"
	"time"
)

// The importer is the migration path for every user arriving from another reader, so its
// behaviours are pinned here: nesting, encoding, duplicate outlines and the empty-file errors.

func TestParseOPMLKeepsTheFolderPath(t *testing.T) {
	doc := `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><body>
  <outline text="Articles">
    <outline text="博客">
      <outline text="BlogFinder" type="rss" xmlUrl="https://bf.example.com/feed.xml"/>
    </outline>
    <outline text="直挂" type="rss" xmlUrl="https://a.example.com/feed.xml"/>
  </outline>
  <outline text="SocialMedia">
    <outline text="微博" type="rss" xmlUrl="https://b.example.com/feed.xml"/>
  </outline>
</body></opml>`

	out, err := parseOPML(doc)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	want := map[string]string{
		"https://bf.example.com/feed.xml": "Articles/博客",
		"https://a.example.com/feed.xml":  "Articles",
		"https://b.example.com/feed.xml":  "SocialMedia",
	}
	if len(out) != len(want) {
		t.Fatalf("got %d outlines, want %d", len(out), len(want))
	}
	for _, o := range out {
		if got := want[o.XMLURL]; got != o.Category {
			t.Errorf("%s: category %q, want %q", o.XMLURL, o.Category, got)
		}
	}
}

func TestParseOPMLReadsFoloViews(t *testing.T) {
	// The shape a Folo export actually has: view tabs at the top level, folders below them, and
	// feeds either one level down (inside a folder) or directly under the tab.
	doc := `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Folo</title></head><body>
  <outline text="Articles">
    <outline text="博客">
      <outline text="BlogFinder" type="rss" xmlUrl="https://bf.example.com/feed.xml"/>
    </outline>
  </outline>
  <outline text="SocialMedia">
    <outline text="微博" type="rss" xmlUrl="https://b.example.com/feed.xml"/>
  </outline>
  <outline text="Pictures">
    <outline text="壁纸" type="rss" xmlUrl="https://p.example.com/feed.xml"/>
  </outline>
  <outline text="Videos">
    <outline text="B站" type="rss" xmlUrl="https://v.example.com/feed.xml"/>
  </outline>
</body></opml>`

	out, err := parseOPML(doc)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}

	type want struct {
		category string
		view     int
	}
	wants := map[string]want{
		"https://bf.example.com/feed.xml": {category: "博客", view: 0},
		"https://b.example.com/feed.xml":  {category: "", view: 1},
		"https://p.example.com/feed.xml":  {category: "", view: 2},
		"https://v.example.com/feed.xml":  {category: "", view: 3},
	}
	if len(out) != len(wants) {
		t.Fatalf("got %d outlines, want %d", len(out), len(wants))
	}
	for _, o := range out {
		w, ok := wants[o.XMLURL]
		if !ok {
			t.Errorf("%s: unexpected outline", o.XMLURL)
			continue
		}
		if o.Category != w.category {
			t.Errorf("%s: category %q, want %q", o.XMLURL, o.Category, w.category)
		}
		if o.View == nil {
			t.Errorf("%s: view is nil, want %d", o.XMLURL, w.view)
			continue
		}
		if *o.View != w.view {
			t.Errorf("%s: view %d, want %d", o.XMLURL, *o.View, w.view)
		}
	}
}

func TestParseOPMLKeepsOrdinaryFilesFreeOfViews(t *testing.T) {
	// A file from another reader can hold a folder called "Articles". Reading that as a view tab
	// would move the reader's feeds to a tab they never chose, so the marker is the head title.
	doc := `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>My subscriptions</title></head><body>
  <outline text="Articles">
    <outline text="BlogFinder" type="rss" xmlUrl="https://bf.example.com/feed.xml"/>
  </outline>
</body></opml>`

	out, err := parseOPML(doc)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if len(out) != 1 {
		t.Fatalf("got %d outlines, want 1", len(out))
	}
	if out[0].Category != "Articles" {
		t.Errorf("category = %q, want Articles", out[0].Category)
	}
	if out[0].View != nil {
		t.Errorf("view = %d, want nil for a non-Folo file", *out[0].View)
	}
}

func TestParseOPMLFoloUnknownTabIsAFolder(t *testing.T) {
	// There is no audio tab in this instance, so "Audios" stays a folder rather than being dropped
	// or silently filed under view 0 with the name removed.
	doc := `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Folo</title></head><body>
  <outline text="Audios">
    <outline text="播客" type="rss" xmlUrl="https://a.example.com/feed.xml"/>
  </outline>
</body></opml>`

	out, err := parseOPML(doc)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if out[0].Category != "Audios" {
		t.Errorf("category = %q, want Audios", out[0].Category)
	}
	if out[0].View != nil {
		t.Errorf("view = %d, want nil", *out[0].View)
	}
}

func TestParseOPMLDropsDuplicateURLs(t *testing.T) {
	doc := `<opml version="2.0"><body>
  <outline text="one" type="rss" xmlUrl="https://dup.example.com/feed.xml"/>
  <outline text="two" type="rss" xmlUrl="https://dup.example.com/feed.xml"/>
</body></opml>`

	out, err := parseOPML(doc)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if len(out) != 1 {
		t.Fatalf("got %d outlines, want 1", len(out))
	}
}

func TestParseOPMLReportsOutlinesWithoutAFeed(t *testing.T) {
	doc := `<opml version="2.0"><body>
  <outline text="空的文件夹"/>
  <outline text="real" type="rss" xmlUrl="https://x.example.com/feed.xml"/>
</body></opml>`

	out, err := parseOPML(doc)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	var skipped []string
	for _, o := range out {
		if o.XMLURL == "" {
			skipped = append(skipped, o.Text)
		}
	}
	if len(skipped) != 1 || skipped[0] != "空的文件夹" {
		t.Fatalf("skipped = %v, want [空的文件夹]", skipped)
	}
}

func TestParseOPMLAcceptsGBK(t *testing.T) {
	// The GBK bytes for 博客, spelled as a byte slice so this source file stays UTF-8 and the test
	// exercises the decoder rather than the editor.
	gbk := string([]byte{0xb2, 0xa9, 0xbf, 0xcd})
	doc := `<?xml version="1.0" encoding="GBK"?>` +
		`<opml version="2.0"><body>` +
		`<outline text="` + gbk + `">` +
		`<outline text="src" type="rss" xmlUrl="https://gbk.example.com/feed.xml"/>` +
		`</outline></body></opml>`

	out, err := parseOPML(doc)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if len(out) != 1 {
		t.Fatalf("got %d outlines, want 1", len(out))
	}
	if out[0].Category != "博客" {
		t.Fatalf("category = %q, want 博客", out[0].Category)
	}
}

func TestParseOPMLTrustsUTF8BytesOverAStaleDeclaration(t *testing.T) {
	// What a browser sends after decoding the file itself: UTF-8 characters under a GBK header.
	doc := `<?xml version="1.0" encoding="GBK"?>
<opml version="2.0"><body>
  <outline text="阅读">
    <outline text="单读" type="rss" xmlUrl="https://d.example.com/feed.xml"/>
  </outline>
</body></opml>`

	out, err := parseOPML(doc)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if out[0].Category != "阅读" || out[0].Text != "单读" {
		t.Fatalf("got category %q title %q, want 阅读 / 单读", out[0].Category, out[0].Text)
	}
}

func TestParseOPMLRejectsAnUnknownCharset(t *testing.T) {
	doc := `<?xml version="1.0" encoding="KOI8-R"?><opml version="2.0"><body></body></opml>`
	if _, err := parseOPML(doc); err == nil {
		t.Fatal("expected an error for an unsupported charset")
	} else if !strings.Contains(err.Error(), "unsupported charset") {
		t.Fatalf("error = %v, want it to name the charset", err)
	}
}

func TestParseOPMLErrors(t *testing.T) {
	cases := map[string]string{
		"empty":         "   ",
		"not xml":       "hello",
		"no feeds":      `<?xml version="1.0"?><opml version="2.0"><body><outline text="only"/></body></opml>`,
		"wrong root":    `<?xml version="1.0"?><rss></rss>`,
		"broken markup": `<opml version="2.0"><body><outline text="x"`,
	}
	for name, doc := range cases {
		if _, err := parseOPML(doc); err == nil {
			t.Errorf("%s: expected an error", name)
		}
	}
}

func TestSplitAndJoinCategoryRoundTrip(t *testing.T) {
	for _, path := range [][]string{
		{"Articles", "博客"},
		{"Articles"},
		{"A", "B", "C"},
	} {
		joined := joinCategory(path)
		got := splitCategory(joined)
		if strings.Join(got, "/") != strings.Join(path, "/") {
			t.Errorf("%v -> %q -> %v", path, joined, got)
		}
	}
	if got := joinCategory(nil); got != "" {
		t.Errorf("empty path = %q, want empty", got)
	}
	if got := splitCategory(""); got != nil {
		t.Errorf("empty category = %v, want nil", got)
	}
}

func TestJoinCategoryCapsAnOverLongPath(t *testing.T) {
	long := strings.Repeat("很长的分类名", 20)
	joined := joinCategory([]string{"Outer", long})
	if len(joined) > maxCategoryLength {
		t.Fatalf("length %d exceeds %d", len(joined), maxCategoryLength)
	}
}

func TestEntryCursorRoundTrip(t *testing.T) {
	ts := time.Date(2026, 12, 3, 15, 30, 8, 0, time.UTC)
	raw := formatEntryCursor(ts, "403838207745323071")

	gotTS, gotID, ok := parseEntryCursor(raw)
	if !ok {
		t.Fatalf("cursor %q did not parse", raw)
	}
	if !gotTS.Equal(ts) || gotID != "403838207745323071" {
		t.Fatalf("got %v / %q", gotTS, gotID)
	}
}

func TestEntryCursorAcceptsABareTimestamp(t *testing.T) {
	// Clients built against the earlier contract send only the timestamp. Dropping the request
	// would break them mid-scroll, so the tie-blind form is still honoured.
	ts, id, ok := parseEntryCursor("2026-12-03T15:30:08Z")
	if !ok || !ts.Equal(time.Date(2026, 12, 3, 15, 30, 8, 0, time.UTC)) || id != "" {
		t.Fatalf("got %v / %q / %v", ts, id, ok)
	}
}

func TestEntryCursorRejectsGarbage(t *testing.T) {
	for _, raw := range []string{"", "  ", "not-a-date", "not-a-date|id"} {
		if _, _, ok := parseEntryCursor(raw); ok {
			t.Errorf("%q should not parse", raw)
		}
	}
}

func TestRedactFeedURLBlanksCredentials(t *testing.T) {
	cases := map[string]string{
		"https://rsshub.example.com/weibo/user/1?key=SECRET": "https://rsshub.example.com/weibo/user/1?key=REDACTED",
		"https://x.example.com/feed.xml?token=abc":           "https://x.example.com/feed.xml?token=REDACTED",
		"https://x.example.com/feed.xml?sort=latest":         "https://x.example.com/feed.xml?sort=latest",
		"https://x.example.com/feed.xml":                     "https://x.example.com/feed.xml",
	}
	for in, want := range cases {
		if got := redactFeedURL(in); got != want {
			t.Errorf("redactFeedURL(%q) = %q, want %q", in, got, want)
		}
	}
}
