package feed

import (
	"encoding/json"
	"strings"
	"testing"
)

func mediaURLs(t *testing.T, raw string) []string {
	t.Helper()
	var items []mediaItem
	if err := json.Unmarshal([]byte(raw), &items); err != nil {
		t.Fatalf("media is not JSON: %v (%q)", err, raw)
	}
	out := make([]string, 0, len(items))
	for _, it := range items {
		out = append(out, it.URL)
	}
	return out
}

// A Weibo post puts its pictures in the body and names them nowhere else. This is the shape that
// forced the extraction: an empty enclosure list beside a full <img src>.
func TestCollectBodyImagesReadsInlinePictures(t *testing.T) {
	body := `<p>松花酿酒，春水煎茶</p>` +
		`<img width="2048" height="2730" style="width: 2048px" src="https://tvax1.sinaimg.cn/mw690/a.jpg">` +
		`<img src="https://tvax1.sinaimg.cn/mw690/b.jpg">` +
		`<img src="https://tvax1.sinaimg.cn/mw690/a.jpg">` // duplicate

	got := collectBodyImages(body, bodyImageLimit)
	want := []string{
		"https://tvax1.sinaimg.cn/mw690/a.jpg",
		"https://tvax1.sinaimg.cn/mw690/b.jpg",
	}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("got %v, want %v", got, want)
		}
	}
}

// An emote and a timeline card are punctuation in a sentence. Taking either put a 42px glyph in the
// thumbnail slot of a real entry.
func TestCollectBodyImagesSkipsDecorativeGlyphs(t *testing.T) {
	body := `<span class="url-icon"><img style="width:1rem" width="16" src="https://h5.sinaimg.cn/card.png"></span>` +
		`<img alt="[妙啊]" src="https://i0.hdslb.com/deadbeef/emote/01.png">` +
		`<img src="https://i0.hdslb.com/deadbeef/photo.jpg">`

	got := collectBodyImages(body, bodyImageLimit)
	if len(got) != 1 || !strings.Contains(got[0], "photo.jpg") {
		t.Fatalf("want only the real picture, got %v", got)
	}
}

// A bracketed caption long enough to be prose is not an emote, so its picture stays available.
func TestCollectBodyImagesKeepsLongBracketedCaptions(t *testing.T) {
	body := `<img alt="[图片][图片][图片]" src="https://example.test/real.jpg">`
	got := collectBodyImages(body, bodyImageLimit)
	if len(got) != 1 {
		t.Fatalf("want the picture, got %v", got)
	}
}

func TestCollectBodyImagesHonoursLimit(t *testing.T) {
	var b strings.Builder
	for i := 0; i < 20; i++ {
		b.WriteString(`<img src="https://example.test/`)
		b.WriteByte(byte('a' + i))
		b.WriteString(`.jpg">`)
	}
	if got := collectBodyImages(b.String(), 3); len(got) != 3 {
		t.Fatalf("limit ignored: got %d", len(got))
	}
}

func TestCollectBodyImagesIgnoresDataURIsAndMissingSources(t *testing.T) {
	body := `<img src="data:image/png;base64,AAAA"><img alt="no source">`
	if got := collectBodyImages(body, bodyImageLimit); len(got) != 0 {
		t.Fatalf("want nothing, got %v", got)
	}
}

// The feed's own attachment is the lead, so it stays first and the body follows.
func TestMergeMediaKeepsStatedAttachmentsFirst(t *testing.T) {
	stated := marshalMedia([]mediaItem{{URL: "https://example.test/enclosure.mp3", Type: "audio/mpeg"}})
	got := mediaURLs(t, mergeMedia(stated, []string{"https://example.test/body.jpg"}))
	if len(got) != 2 || got[0] != "https://example.test/enclosure.mp3" || got[1] != "https://example.test/body.jpg" {
		t.Fatalf("got %v", got)
	}
}

func TestMergeMediaDropsDuplicatesAcrossSources(t *testing.T) {
	stated := marshalMedia([]mediaItem{{URL: "https://example.test/same.jpg"}})
	got := mediaURLs(t, mergeMedia(stated, []string{"https://example.test/same.jpg"}))
	if len(got) != 1 {
		t.Fatalf("duplicate kept: %v", got)
	}
}

func TestMergeMediaWithNothingStatedProducesArray(t *testing.T) {
	// An empty media column must stay a JSON array: the client decodes it as a list, and "null"
	// made compatibility clients treat a picture-less entry as a malformed one.
	got := mergeMedia("", nil)
	if got != "[]" {
		t.Fatalf("got %q, want []", got)
	}
}

// End to end: the RSS fixture states an enclosure, and the body adds a picture.
func TestParseRSSIngestsBodyPictures(t *testing.T) {
	doc := `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title><link>https://e.test/</link>
<item><title>Post</title><link>https://e.test/1</link><guid>1</guid>
<enclosure url="https://e.test/a.mp3" type="audio/mpeg"/>
<content:encoded><![CDATA[<p>hi</p><img src="https://e.test/photo.jpg">]]></content:encoded>
</item></channel></rss>`
	f, err := Parse([]byte(doc))
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	urls := mediaURLs(t, f.Items[0].Media)
	if len(urls) != 2 || urls[0] != "https://e.test/a.mp3" || urls[1] != "https://e.test/photo.jpg" {
		t.Fatalf("media = %v", urls)
	}
}
