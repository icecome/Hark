// Package feed parses RSS, Atom and JSON Feed into one shape.
//
// Written against encoding/xml and encoding/json rather than a feed library: the three formats
// come down to about twenty fields, and a library would drag in its own time handling, its own
// HTML policy and its own idea of what a GUID is. The struct tags below are the whole contract.
package feed

import (
	"bytes"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"strings"
	"time"

	"golang.org/x/net/html"
)

// ErrUnsupported is returned when the body is recognisable HTML or an unknown format.
var ErrUnsupported = errors.New("not a recognised feed format")

// Feed is the normalised result of parsing one document.
type Feed struct {
	Title       string
	SiteURL     string
	Description string
	Image       string
	Language    string
	// EntryURL and FeedURL let a fetched page be recognised as a feed rather than an article.
	FeedURL string
	Items   []Item
}

// Item is one entry, normalised across the three formats.
type Item struct {
	// GUID is the feed's own stable identifier. When the feed omits one the caller falls back to
	// the URL, then to a hash of the content.
	GUID        string
	URL         string
	Title       string
	Content     string
	Description string
	Author      string
	Published   time.Time
	// Media and Categories are JSON arrays, kept as raw strings so the caller can store them
	// without a second conversion.
	Media      string
	Categories string
	Language   string
}

// Parse sniffs the document and dispatches.
//
// Sniffing rather than trusting Content-Type: a lot of feeds are served as text/html, and some
// serve JSON Feed as text/xml. The first non-whitespace byte is the reliable signal.
func Parse(body []byte) (*Feed, error) {
	trimmed := bytes.TrimLeft(body, " \t\r\n\ufeff")
	if len(trimmed) == 0 {
		return nil, fmt.Errorf("%w: empty body", ErrUnsupported)
	}

	switch trimmed[0] {
	case '{':
		return parseJSONFeed(trimmed)
	case '<':
		return parseXML(trimmed)
	default:
		return nil, fmt.Errorf("%w: body starts with %q", ErrUnsupported, string(trimmed[:1]))
	}
}

// xmlProbe reads just enough of the document to tell RSS from Atom.
type xmlProbe struct {
	XMLName xml.Name
}

func parseXML(body []byte) (*Feed, error) {
	// Decide before parsing. A well-formed XHTML page parses cleanly and would otherwise be
	// reported as "unknown root element", which tells the user nothing.
	head := bytes.ToLower(body[:min(len(body), 2048)])
	if bytes.Contains(head, []byte("<html")) || bytes.Contains(head, []byte("<!doctype html")) {
		return nil, fmt.Errorf("%w: this is an HTML page, not a feed — look for a link or feed URL", ErrUnsupported)
	}

	var probe xmlProbe
	if err := xml.Unmarshal(body, &probe); err != nil {
		return nil, fmt.Errorf("parse xml: %w", err)
	}

	switch strings.ToLower(probe.XMLName.Local) {
	case "rss":
		return parseRSS(body)
	case "feed":
		return parseAtom(body)
	case "rdf":
		return parseRSS(body) // RSS 1.0 is RDF with an rss-ish channel
	default:
		return nil, fmt.Errorf("%w: root element <%s>", ErrUnsupported, probe.XMLName.Local)
	}
}

// ------------------------------------------------------------------ RSS 2.0 / 0.9x

type rssDocument struct {
	XMLName xml.Name   `xml:"rss"`
	Channel rssChannel `xml:"channel"`
}

type rssChannel struct {
	Title string `xml:"title"`
	// Links collects every <link> in the channel. encoding/xml matches on the local name only, so
	// an <atom:link rel="self"> would otherwise land in a plain string field and, when it appears
	// later in the channel — the order Jekyll and Halo emit — replace the publisher's site URL
	// with the feed document's own address. Keeping the whole element lets the namespace decide.
	Links       []channelLink `xml:"link"`
	Description string        `xml:"description"`
	Language    string        `xml:"language"`
	// Images collects <image> and <itunes:image>. Podcast feeds usually ship only the latter,
	// which is where the cover art lives.
	Images []channelImage `xml:"image"`
	Items  []rssItem      `xml:"item"`
}

// channelLink is a channel-level <link>, with its namespace kept for the self-link check.
type channelLink struct {
	XMLName xml.Name
	Href    string `xml:"href,attr"`
	Rel     string `xml:"rel,attr"`
	Text    string `xml:",chardata"`
}

// channelImage is a channel-level image declaration: RSS <image><url> or <itunes:image href>.
type channelImage struct {
	XMLName xml.Name
	URL     string `xml:"url"`
	Href    string `xml:"href,attr"`
}

type rssImage struct {
	URL string `xml:"url"`
}

// channelSiteURL picks the publisher's site link out of a channel's links.
//
// Atom's self link points at the feed document, not the site, and it appears in RSS channels to
// advertise feed readers' subscribe targets. Taking the first link that is not a self link keeps
// site_url pointing at the site.
func channelSiteURL(links []channelLink) string {
	for _, l := range links {
		if l.XMLName.Space == "http://www.w3.org/2005/Atom" && strings.EqualFold(l.Rel, "self") {
			continue
		}
		if text := strings.TrimSpace(l.Text); text != "" {
			return text
		}
		if href := strings.TrimSpace(l.Href); href != "" && l.XMLName.Space != "http://www.w3.org/2005/Atom" {
			return href
		}
	}
	return ""
}

// channelImageURL returns the channel's image: RSS <image><url> first, then <itunes:image href>.
//
// A podcast feed usually declares only the iTunes form, and it is the cover art rather than the
// platform's favicon, so it is a better answer than what icon probing would find on the site.
func channelImageURL(images []channelImage) string {
	for _, img := range images {
		if url := strings.TrimSpace(img.URL); url != "" {
			return url
		}
	}
	for _, img := range images {
		if href := strings.TrimSpace(img.Href); href != "" {
			return href
		}
	}
	return ""
}

type rssItem struct {
	Title       string `xml:"title"`
	Link        string `xml:"link"`
	Description string `xml:"description"`
	// content:encoded carries the full article; encoding/xml matches on the local name.
	Content    string     `xml:"encoded"`
	Author     string     `xml:"author"`
	Creator    string     `xml:"creator"`
	PubDate    string     `xml:"pubDate"`
	Published  string     `xml:"published"`
	Updated    string     `xml:"updated"`
	GUID       rssGUID    `xml:"guid"`
	ID         string     `xml:"id"`
	Categories []string   `xml:"category"`
	Enclosures []rssEnc   `xml:"enclosure"`
	Media      []rssMedia `xml:"content"`
	Group      rssGroup   `xml:"group"`
}

type rssGUID struct {
	Value string `xml:",chardata"`
}

type rssEnc struct {
	URL  string `xml:"url,attr"`
	Type string `xml:"type,attr"`
}

type rssMedia struct {
	URL    string `xml:"url,attr"`
	Type   string `xml:"type,attr"`
	Medium string `xml:"medium,attr"`
}

type rssGroup struct {
	Contents []rssMedia `xml:"content"`
}

func parseRSS(body []byte) (*Feed, error) {
	var doc rssDocument
	if err := xml.Unmarshal(body, &doc); err != nil {
		return nil, fmt.Errorf("parse rss: %w", err)
	}

	ch := doc.Channel
	items := ch.Items
	if len(items) == 0 {
		// RSS 1.0 keeps items beside the channel; the document root carries them.
		var rdf struct {
			Items []rssItem `xml:"item"`
		}
		if err := xml.Unmarshal(body, &rdf); err == nil {
			items = rdf.Items
		}
	}

	out := &Feed{
		Title:       strings.TrimSpace(ch.Title),
		SiteURL:     channelSiteURL(ch.Links),
		Description: ch.Description,
		// A podcast declares its cover in itunes:image; feeds that also ship <image> have one,
		// so this is the difference between a cover and the platform's favicon.
		Image:    channelImageURL(ch.Images),
		Language: strings.TrimSpace(ch.Language),
	}

	for _, it := range items {
		guid := strings.TrimSpace(it.GUID.Value)
		link := strings.TrimSpace(it.Link)
		if guid == "" {
			guid = strings.TrimSpace(it.ID)
		}

		// content:encoded when present, otherwise description. A feed that ships only a summary is
		// common; the reading pane handles that with Readability later rather than here.
		content := it.Content
		if strings.TrimSpace(content) == "" {
			content = it.Description
		}

		author := firstNonEmpty(it.Creator, it.Author)
		if author == "" {
			// RSS author is often "email (Name)"; keep the name.
			if start := strings.Index(it.Author, "("); start >= 0 {
				if end := strings.Index(it.Author, ")"); end > start {
					author = it.Author[start+1 : end]
				}
			}
		}

		media := mergeMedia(collectMedia(it.Enclosures, it.Media, it.Group.Contents), collectBodyImages(content, bodyImageLimit))

		out.Items = append(out.Items, Item{
			GUID:        guid,
			URL:         link,
			Title:       strings.TrimSpace(it.Title),
			Content:     content,
			Description: it.Description,
			Author:      strings.TrimSpace(author),
			Published:   parseTime(firstNonEmpty(it.PubDate, it.Published, it.Updated)),
			Media:       media,
			Categories:  jsonArray(it.Categories),
			Language:    out.Language,
		})
	}
	return out, nil
}

// ------------------------------------------------------------------ Atom

type atomDocument struct {
	XMLName  xml.Name    `xml:"feed"`
	Title    string      `xml:"title"`
	Subtitle string      `xml:"subtitle"`
	Icon     string      `xml:"icon"`
	Logo     string      `xml:"logo"`
	Links    []atomLink  `xml:"link"`
	Lang     string      `xml:"lang,attr"`
	Entries  []atomEntry `xml:"entry"`
}

type atomLink struct {
	Href string `xml:"href,attr"`
	Rel  string `xml:"rel,attr"`
	Type string `xml:"type,attr"`
}

type atomEntry struct {
	Title     string     `xml:"title"`
	Links     []atomLink `xml:"link"`
	Summary   string     `xml:"summary"`
	Content   atomText   `xml:"content"`
	ID        string     `xml:"id"`
	Published string     `xml:"published"`
	Updated   string     `xml:"updated"`
	Authors   []atomName `xml:"author"`
	Category  []atomCat  `xml:"category"`
	Media     rssGroup   `xml:"group"`
}

type atomText struct {
	Type  string `xml:"type,attr"`
	Value string `xml:",chardata"`
}

type atomName struct {
	Name string `xml:"name"`
	URI  string `xml:"uri"`
}

type atomCat struct {
	Term string `xml:"term,attr"`
}

func parseAtom(body []byte) (*Feed, error) {
	var doc atomDocument
	if err := xml.Unmarshal(body, &doc); err != nil {
		return nil, fmt.Errorf("parse atom: %w", err)
	}

	out := &Feed{
		Title:       strings.TrimSpace(doc.Title),
		Description: doc.Subtitle,
		Image:       firstNonEmpty(doc.Logo, doc.Icon),
		Language:    strings.TrimSpace(doc.Lang),
	}
	// Atom's site link is rel="alternate" without type="application/atom+xml".
	for _, l := range doc.Links {
		if l.Rel == "alternate" || l.Rel == "" {
			if !strings.Contains(l.Type, "atom") {
				out.SiteURL = l.Href
				break
			}
		}
	}

	for _, e := range doc.Entries {
		entryURL := ""
		for _, l := range e.Links {
			if l.Rel == "alternate" || l.Rel == "" {
				entryURL = l.Href
				break
			}
		}

		content := strings.TrimSpace(e.Content.Value)
		if content == "" {
			content = e.Summary
		}

		author := ""
		if len(e.Authors) > 0 {
			author = strings.TrimSpace(e.Authors[0].Name)
		}

		cats := make([]string, 0, len(e.Category))
		for _, c := range e.Category {
			if c.Term != "" {
				cats = append(cats, c.Term)
			}
		}

		out.Items = append(out.Items, Item{
			GUID:        strings.TrimSpace(e.ID),
			URL:         entryURL,
			Title:       strings.TrimSpace(e.Title),
			Content:     content,
			Description: e.Summary,
			Author:      author,
			Published:   parseTime(firstNonEmpty(e.Published, e.Updated)),
			Media:       mergeMedia(collectMedia(nil, e.Media.Contents, nil), collectBodyImages(content, bodyImageLimit)),
			Categories:  jsonArray(cats),
			Language:    out.Language,
		})
	}
	return out, nil
}

// ------------------------------------------------------------------ JSON Feed

type jsonFeedDoc struct {
	Version     string       `json:"version"`
	Title       string       `json:"title"`
	HomePageURL string       `json:"home_page_url"`
	FeedURL     string       `json:"feed_url"`
	Description string       `json:"description"`
	Icon        string       `json:"icon"`
	Favicon     string       `json:"favicon"`
	Language    string       `json:"language"`
	Items       []jsonItem   `json:"items"`
	Authors     []jsonAuthor `json:"authors"`
	Author      *jsonAuthor  `json:"author"`
}

type jsonAuthor struct {
	Name string `json:"name"`
	URL  string `json:"url"`
}

type jsonItem struct {
	ID            string       `json:"id"`
	URL           string       `json:"url"`
	Title         string       `json:"title"`
	ContentHTML   string       `json:"content_html"`
	ContentText   string       `json:"content_text"`
	Summary       string       `json:"summary"`
	DatePublished string       `json:"date_published"`
	DateModified  string       `json:"date_modified"`
	Authors       []jsonAuthor `json:"authors"`
	Author        *jsonAuthor  `json:"author"`
	Tags          []string     `json:"tags"`
	Image         string       `json:"image"`
	Attachments   []struct {
		URL      string `json:"url"`
		MimeType string `json:"mime_type"`
	} `json:"attachments"`
}

func parseJSONFeed(body []byte) (*Feed, error) {
	var doc jsonFeedDoc
	if err := json.Unmarshal(body, &doc); err != nil {
		return nil, fmt.Errorf("parse json feed: %w", err)
	}
	if doc.Version == "" || !strings.Contains(doc.Version, "jsonfeed.org") {
		return nil, fmt.Errorf("%w: JSON body is not a JSON Feed (version %q)", ErrUnsupported, doc.Version)
	}

	out := &Feed{
		Title:       doc.Title,
		SiteURL:     doc.HomePageURL,
		FeedURL:     doc.FeedURL,
		Description: doc.Description,
		Image:       firstNonEmpty(doc.Icon, doc.Favicon),
		Language:    doc.Language,
	}

	for _, it := range doc.Items {
		content := it.ContentHTML
		if strings.TrimSpace(content) == "" {
			content = it.ContentText
		}

		// summary is optional in JSON Feed and plenty of generators only ship content_*. Falling
		// back to the content keeps the list row from rendering blank for those feeds; the stored
		// content is what the reader shows anyway, so this is the same text one step earlier.
		description := it.Summary
		if strings.TrimSpace(description) == "" {
			description = it.ContentText
		}
		if strings.TrimSpace(description) == "" {
			description = it.ContentHTML
		}

		author := ""
		switch {
		case len(it.Authors) > 0:
			author = it.Authors[0].Name
		case it.Author != nil:
			author = it.Author.Name
		case len(doc.Authors) > 0:
			author = doc.Authors[0].Name
		case doc.Author != nil:
			author = doc.Author.Name
		}

		media := []mediaItem{}
		if it.Image != "" {
			media = append(media, mediaItem{URL: it.Image})
		}
		for _, a := range it.Attachments {
			media = append(media, mediaItem{URL: a.URL, Type: a.MimeType})
		}

		out.Items = append(out.Items, Item{
			GUID:        it.ID,
			URL:         it.URL,
			Title:       it.Title,
			Content:     content,
			Description: description,
			Author:      author,
			Published:   parseTime(firstNonEmpty(it.DatePublished, it.DateModified)),
			Media:       mergeMedia(marshalMedia(media), collectBodyImages(content, bodyImageLimit)),
			Categories:  jsonArray(it.Tags),
			Language:    out.Language,
		})
	}
	return out, nil
}

// ------------------------------------------------------------------ helpers

type mediaItem struct {
	URL  string `json:"url"`
	Type string `json:"type,omitempty"`
}

// bodyImageLimit caps how many pictures one article contributes from its own body.
//
// Nine is the social timeline's grid maximum, so a tenth would be a picture nothing draws. The cap
// also bounds the work: a long Weibo thread can carry dozens of <img> tags, and every one of them
// costs a tokenizer step at ingest time instead of on every list request.
const bodyImageLimit = 9

// collectBodyImages reads the pictures out of an article's own HTML.
//
// Feeds state their attachments in three ways and this is the fourth: a great many publishers
// put the pictures inline in `content:encoded` and name them nowhere else. Weibo and Bilibili
// posts are the case that forced it — their enclosure lists are empty while the body holds a full
// <img src="…sinaimg.cn/…">, so every list request re-tokenised the same HTML to find the
// thumbnail. Reading it once at ingest puts the picture where the other attachments already live.
//
// Decorative glyphs are skipped for the reason the handler's lead-image scan skips them: a Weibo
// inline card and a Bilibili emote are punctuation inside a sentence, not pictures of the article.
// The rules match that scan deliberately — two different definitions of "a picture of this post"
// in one codebase would drift the moment either is tuned.
func collectBodyImages(content string, limit int) []string {
	if limit <= 0 || !strings.Contains(strings.ToLower(content), "<img") {
		return nil
	}

	out := make([]string, 0, limit)
	seen := make(map[string]bool, limit)

	z := html.NewTokenizer(strings.NewReader(content))
	for len(out) < limit {
		if z.Next() == html.ErrorToken {
			break
		}
		name, hasAttr := z.TagName()
		if string(name) != "img" || !hasAttr {
			continue
		}
		var src, dataSrc, alt, width string
		for {
			key, val, more := z.TagAttr()
			switch string(key) {
			case "src":
				src = strings.TrimSpace(string(val))
			case "data-src":
				// The lazy-loading spelling; a browser reads it the same way once in view.
				dataSrc = strings.TrimSpace(string(val))
			case "alt":
				alt = string(val)
			case "width":
				width = strings.TrimSpace(string(val))
			}
			if !more {
				break
			}
		}
		// A data URI is inlined in the document, not a picture this server can proxy.
		if src == "" {
			src = dataSrc
		}
		if src == "" || strings.HasPrefix(src, "data:") {
			continue
		}
		if isDecorativeGlyph(alt, width) || seen[src] {
			continue
		}
		seen[src] = true
		out = append(out, src)
	}
	return out
}

// isDecorativeGlyph reports the inline marks that sit inside a sentence.
//
// Two shapes: an emote alt (`[妙啊]`) on any host, and Weibo's timeline card, which is a 1rem-wide
// <img> that stands in for a link. Taking either as the article's picture put a 42px blue camera in
// the thumbnail slot of thirty entries and, in the timeline's grid, blew it up to column width.
func isDecorativeGlyph(alt, width string) bool {
	if len(alt) >= 3 && strings.HasPrefix(alt, "[") && strings.HasSuffix(alt, "]") {
		// Eight runes covers every emote the fixtures carry; a caption like "[图片][图片]" is
		// longer and is not matched, so it stays available as a picture.
		if len([]rune(alt[1:len(alt)-1])) <= 8 {
			return true
		}
	}
	// A declared width under 48px is punctuation, never a photograph.
	if width != "" {
		if n := parseLeadingInt(width); n > 0 && n < 48 {
			return true
		}
	}
	return false
}

// parseLeadingInt reads the leading digits of a dimension such as "16" or "16px".
func parseLeadingInt(value string) int {
	n := 0
	for _, r := range value {
		if r < '0' || r > '9' {
			break
		}
		n = n*10 + int(r-'0')
		if n > 1_000_000 {
			return 0
		}
	}
	return n
}

// collectMedia merges the places RSS-family feeds put attachments.
func collectMedia(enclosures []rssEnc, contents []rssMedia, group []rssMedia) string {
	out := make([]mediaItem, 0, len(enclosures)+len(contents)+len(group))
	seen := map[string]bool{}
	add := func(url, typ string) {
		if url == "" || seen[url] {
			return
		}
		seen[url] = true
		out = append(out, mediaItem{URL: url, Type: typ})
	}
	for _, e := range enclosures {
		add(e.URL, e.Type)
	}
	for _, c := range contents {
		add(c.URL, c.Type)
	}
	for _, g := range group {
		add(g.URL, g.Type)
	}
	return marshalMedia(out)
}

// BodyImages exposes the body-picture scan for maintenance commands.
//
// Stored rows carry the media they were ingested with. A row written before the scan existed has
// an empty list even though its body holds the pictures, so the backfill needs the same rules the
// parser now applies - not a second copy of them.
func BodyImages(content string) []string {
	return collectBodyImages(content, bodyImageLimit)
}

// MergeMedia exposes the merge for maintenance commands. `stated` is the JSON already stored.
func MergeMedia(stated string, body []string) string {
	return mergeMedia(stated, body)
}

// mergeMedia appends body pictures to a feed's stated attachments, dropping duplicates.
//
// Order matters: an enclosure or media:content is the feed naming its own lead image, so it stays
// first and the body's pictures follow in document order.
func mergeMedia(stated string, body []string) string {
	var items []mediaItem
	if stated != "" && json.Unmarshal([]byte(stated), &items) != nil {
		items = nil
	}
	seen := make(map[string]bool, len(items)+len(body))
	kept := make([]mediaItem, 0, len(items)+len(body))
	for _, item := range items {
		if item.URL == "" || seen[item.URL] {
			continue
		}
		seen[item.URL] = true
		kept = append(kept, item)
	}
	for _, url := range body {
		if url == "" || seen[url] {
			continue
		}
		seen[url] = true
		kept = append(kept, mediaItem{URL: url, Type: "image"})
	}
	return marshalMedia(kept)
}

func marshalMedia(items []mediaItem) string {
	if len(items) == 0 {
		return "[]"
	}
	raw, err := json.Marshal(items)
	if err != nil {
		return "[]"
	}
	return string(raw)
}

func jsonArray(values []string) string {
	cleaned := make([]string, 0, len(values))
	for _, v := range values {
		if v = strings.TrimSpace(v); v != "" {
			cleaned = append(cleaned, v)
		}
	}
	if len(cleaned) == 0 {
		return "[]"
	}
	raw, err := json.Marshal(cleaned)
	if err != nil {
		return "[]"
	}
	return string(raw)
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

// timeLayouts covers what feeds actually ship. RFC3339 first, then the RFC 822 family that RSS
// inherited from email, then the few ISO variants that omit a zone.
var timeLayouts = []string{
	time.RFC3339Nano,
	time.RFC3339,
	time.RFC1123Z,
	time.RFC1123,
	time.RFC822Z,
	time.RFC822,
	"Mon, 2 Jan 2006 15:04:05 -0700",
	"Mon, 2 Jan 2006 15:04:05 MST",
	"Mon, 02 Jan 2006 15:04:05 -0700",
	"2 Jan 2006 15:04:05 -0700",
	"2 Jan 2006 15:04:05 MST",
	"02 Jan 2006 15:04:05 MST",
	"2006-01-02T15:04:05",
	"2006-01-02 15:04:05",
	"2006-01-02",
}

// parseTime tries every known layout and falls back to zero, which the caller treats as "now" so
// a feed with broken dates still sorts in the right place on first import.
func parseTime(raw string) time.Time {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return time.Time{}
	}
	for _, layout := range timeLayouts {
		if t, err := time.Parse(layout, raw); err == nil {
			return t.UTC()
		}
	}
	return time.Time{}
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}
