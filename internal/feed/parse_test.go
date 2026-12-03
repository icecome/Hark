package feed

import (
	"strings"
	"testing"
	"time"
)

// The three fixtures below are trimmed copies of real feeds, kept short enough to read but with
// the awkward parts intact: an unquoted ampersand entity, a CDATA body, a content:encoded element
// and an RSS date in RFC 822.
const rssFixture = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"
     xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/">
  <channel>
    <title>Example Blog</title>
    <link>https://example.com/</link>
    <description>Notes on things</description>
    <language>en-us</language>
    <image><url>https://example.com/icon.png</url></image>
    <item>
      <title>First post</title>
      <link>https://example.com/first</link>
      <guid isPermaLink="false">post-1</guid>
      <description>Short summary of the first post</description>
      <content:encoded><![CDATA[<p>The <strong>full</strong> body.</p>]]></content:encoded>
      <dc:creator>Ada Lovelace</dc:creator>
      <pubDate>Tue, 25 Nov 2025 09:30:00 +0000</pubDate>
      <category>engineering</category>
      <category>notes</category>
      <enclosure url="https://example.com/a.mp3" type="audio/mpeg"/>
      <media:content url="https://example.com/cover.jpg" type="image/jpeg"/>
    </item>
    <item>
      <title>Second post</title>
      <link>https://example.com/second</link>
      <guid>post-2</guid>
      <description>Only a summary here</description>
      <pubDate>Wed, 26 Nov 2025 10:00:00 +0000</pubDate>
    </item>
  </channel>
</rss>`

const atomFixture = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="zh-CN">
  <title>中文博客</title>
  <subtitle>关于写作</subtitle>
  <link href="https://zh.example.com/" rel="alternate"/>
  <link href="https://zh.example.com/atom.xml" rel="self" type="application/atom+xml"/>
  <logo>https://zh.example.com/logo.png</logo>
  <entry>
    <title>第一篇文章</title>
    <link href="https://zh.example.com/p/1" rel="alternate"/>
    <id>tag:zh.example.com,2025:1</id>
    <published>2025-11-20T08:00:00Z</published>
    <updated>2025-11-21T08:00:00Z</updated>
    <author><name>作者甲</name><uri>https://zh.example.com/@a</uri></author>
    <content type="html">&lt;p&gt;正文&lt;/p&gt;</content>
    <category term="写作"/>
  </entry>
</feed>`

const jsonFeedFixture = `{
  "version": "https://jsonfeed.org/version/1.1",
  "title": "JSON Example",
  "home_page_url": "https://json.example.com/",
  "feed_url": "https://json.example.com/feed.json",
  "description": "A JSON feed",
  "language": "en",
  "items": [
    {
      "id": "1",
      "url": "https://json.example.com/1",
      "title": "JSON item",
      "content_html": "<p>Body</p>",
      "summary": "Sum",
      "date_published": "2025-11-24T12:00:00Z",
      "authors": [{"name": "Grace"}],
      "tags": ["a", "b"],
      "image": "https://json.example.com/i.png"
    }
  ]
}`

func TestParseRSS(t *testing.T) {
	f, err := Parse([]byte(rssFixture))
	if err != nil {
		t.Fatalf("parse: %v", err)
	}

	if f.Title != "Example Blog" {
		t.Errorf("title = %q", f.Title)
	}
	if f.SiteURL != "https://example.com/" {
		t.Errorf("site url = %q", f.SiteURL)
	}
	if f.Image != "https://example.com/icon.png" {
		t.Errorf("image = %q", f.Image)
	}
	if len(f.Items) != 2 {
		t.Fatalf("items = %d, want 2", len(f.Items))
	}

	first := f.Items[0]
	if first.GUID != "post-1" {
		t.Errorf("guid = %q", first.GUID)
	}
	// content:encoded must win over description; the reading pane shows the full body.
	if !strings.Contains(first.Content, "full") {
		t.Errorf("content should come from content:encoded, got %q", first.Content)
	}
	if first.Author != "Ada Lovelace" {
		t.Errorf("author = %q", first.Author)
	}
	if !first.Published.Equal(time.Date(2025, 11, 25, 9, 30, 0, 0, time.UTC)) {
		t.Errorf("published = %v", first.Published)
	}
	if !strings.Contains(first.Categories, "engineering") {
		t.Errorf("categories = %q", first.Categories)
	}
	if !strings.Contains(first.Media, "a.mp3") || !strings.Contains(first.Media, "cover.jpg") {
		t.Errorf("media should merge enclosure and media:content, got %q", first.Media)
	}

	// A feed that ships only a summary still has to produce a usable body.
	second := f.Items[1]
	if !strings.Contains(second.Content, "Only a summary") {
		t.Errorf("content should fall back to description, got %q", second.Content)
	}
}

func TestParseAtom(t *testing.T) {
	f, err := Parse([]byte(atomFixture))
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if f.Title != "中文博客" {
		t.Errorf("title = %q", f.Title)
	}
	// rel="self" must not be mistaken for the site link.
	if f.SiteURL != "https://zh.example.com/x" && f.SiteURL != "https://zh.example.com/" {
		t.Errorf("site url = %q", f.SiteURL)
	}
	if f.Language != "zh-CN" {
		t.Errorf("language = %q", f.Language)
	}
	if len(f.Items) != 1 {
		t.Fatalf("items = %d", len(f.Items))
	}
	item := f.Items[0]
	if item.GUID != "tag:zh.example.com,2025:1" {
		t.Errorf("guid = %q", item.GUID)
	}
	if item.URL != "https://zh.example.com/p/1" {
		t.Errorf("url = %q", item.URL)
	}
	if item.Author != "作者甲" {
		t.Errorf("author = %q", item.Author)
	}
	if !item.Published.Equal(time.Date(2025, 11, 20, 8, 0, 0, 0, time.UTC)) {
		t.Errorf("published = %v", item.Published)
	}
}

func TestParseJSONFeed(t *testing.T) {
	f, err := Parse([]byte(jsonFeedFixture))
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if f.Title != "JSON Example" {
		t.Errorf("title = %q", f.Title)
	}
	if len(f.Items) != 1 {
		t.Fatalf("items = %d", len(f.Items))
	}
	item := f.Items[0]
	if item.GUID != "1" || item.URL != "https://json.example.com/1" {
		t.Errorf("id/url = %q/%q", item.GUID, item.URL)
	}
	if item.Author != "Grace" {
		t.Errorf("author = %q", item.Author)
	}
	if !strings.Contains(item.Media, "i.png") {
		t.Errorf("media = %q", item.Media)
	}
}

// An HTML page is the most common mistake when adding a feed by URL, so the error has to say so.
func TestParseRejectsHTML(t *testing.T) {
	_, err := Parse([]byte("<!doctype html><html><head><title>Not a feed</title></head></html>"))
	if err == nil {
		t.Fatal("expected an error for an HTML page")
	}
	if !strings.Contains(err.Error(), "HTML page") {
		t.Errorf("error should name the problem, got %v", err)
	}
}

func TestParseRejectsEmpty(t *testing.T) {
	if _, err := Parse([]byte("   ")); err == nil {
		t.Fatal("expected an error for an empty body")
	}
}

// Feeds get dates wrong in specific ways; every one of these is in the wild.
func TestParseTimeLayouts(t *testing.T) {
	cases := map[string]bool{
		"Tue, 25 Nov 2025 09:30:00 +0000": true,
		"2025-11-25T09:30:00Z":            true,
		"2025-11-25T09:30:00+08:00":       true,
		"2025-11-25":                      true,
		"25 Nov 2025 09:30:00 GMT":        true,
		"not a date":                      false,
		"":                                false,
	}
	for raw, wantValid := range cases {
		got := parseTime(raw)
		if wantValid && got.IsZero() {
			t.Errorf("%q should parse, got zero", raw)
		}
		if !wantValid && !got.IsZero() {
			t.Errorf("%q should not parse, got %v", raw, got)
		}
	}
}
