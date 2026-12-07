package handlers

import (
	"strings"
	"testing"
)

// TestLeadImagePrefersSrcOverDataSrc pins the defect the regular expression had.
//
// `(?i)<img[^>]+src=["']([^"']+)["']` matches the "src" inside "data-src", so a lazy-loaded image
// — the common shape in modern feeds — resolved to the placeholder rather than the picture.
func TestLeadImagePrefersSrcOverDataSrc(t *testing.T) {
	got := leadImage("", `<img src="real.jpg" data-src="lazy.jpg">`, "")
	if got != "real.jpg" {
		t.Fatalf("leadImage = %q, want real.jpg", got)
	}
}

// TestLeadImageHandlesAngleBracketInAttribute pins the other half: `[^>]+` stops at the ">" inside
// an attribute value and the tag is never matched.
func TestLeadImageHandlesAngleBracketInAttribute(t *testing.T) {
	got := leadImage("", `<img alt="x > y" src="a.jpg">`, "")
	if got != "a.jpg" {
		t.Fatalf("leadImage = %q, want a.jpg", got)
	}
}

// TestLeadImageFallsBackToTheBody pins the order: the summary is read before the stored content.
func TestLeadImageFallsBackToTheBody(t *testing.T) {
	got := leadImage("", "", `<p>intro</p><img src="body.png">`)
	if got != "body.png" {
		t.Fatalf("leadImage = %q, want body.png", got)
	}
}

// TestLeadImagePrefersTheEnclosure keeps the explicit statement ahead of the markup.
func TestLeadImagePrefersTheEnclosure(t *testing.T) {
	got := leadImage(`[{"url":"cover.jpg","type":"image/jpeg"}]`, `<img src="inline.jpg">`, "")
	if got != "cover.jpg" {
		t.Fatalf("leadImage = %q, want cover.jpg", got)
	}
}

// TestLeadImageIgnoresNonImageEnclosures keeps a podcast's audio file out of the thumbnail slot.
func TestLeadImageIgnoresNonImageEnclosures(t *testing.T) {
	got := leadImage(`[{"url":"episode.mp3","type":"audio/mpeg"}]`, `<img src="inline.jpg">`, "")
	if got != "inline.jpg" {
		t.Fatalf("leadImage = %q, want inline.jpg", got)
	}
}

// TestFirstImageSrcStopsAtTheFirstTag keeps the "one thumbnail" decision: a later image is not a
// better candidate, and scanning the rest of a long summary for nothing is the cost this avoids.
func TestFirstImageSrcStopsAtTheFirstTag(t *testing.T) {
	got := firstImageSrc(`<img src="one.png"><img src="two.png">`)
	if got != "one.png" {
		t.Fatalf("firstImageSrc = %q, want one.png", got)
	}
}

// A Weibo inline card icon is punctuation inside a sentence, not a picture of the article.
//
// The shape below is the one that produced a blue camera glyph in the thumbnail slot of thirty
// entries: `<span class="url-icon">` wrapping an `<img style="width:1rem">`. Both attributes are
// tested, because Weibo writes the class in some templates and only the style in others.
func TestLeadImageSkipsWeiboInlineCardGlyph(t *testing.T) {
	body := `<p>正文</p><a href="https://video.weibo.com/show?fid=1"><span class="url-icon">` +
		`<img style="width: 1rem;height: 1rem" src="https://h5.sinaimg.cn/…/timeline_card_small_video_default.png"></span>` +
		`<span class="surl-text">微博视频</span></a><img src="https://tvax4.sinaimg.cn/mw2000/real.jpg">`

	got := leadImage("", "", body)
	if got != "https://tvax4.sinaimg.cn/mw2000/real.jpg" {
		t.Fatalf("leadImage = %q, want the picture after the glyph", got)
	}
}

// The class alone is enough: some of the same icons carry no inline size.
func TestLeadImageSkipsGlyphByClass(t *testing.T) {
	body := `<img class="icon-link" src="https://h5.sinaimg.cn/…/timeline_card_small_super_default.png"><img src="real.jpg">`
	got := leadImage("", "", body)
	if got != "real.jpg" {
		t.Fatalf("leadImage = %q, want real.jpg", got)
	}
}

// A Bilibili emote is written as an image whose alt is the emote's name in brackets.
func TestLeadImageSkipsBilibiliEmote(t *testing.T) {
	body := `<p>今天好累</p><img alt="[灵魂出窍]" src="https://i0.hdslb.com/bfs/emote/abc.png">`
	got := leadImage("", "", body)
	if got != "" {
		t.Fatalf("leadImage = %q, want empty when the only image is an emote", got)
	}
}

// The size test reads a length, not a substring. `width: 10rem` and `max-width: 21rem` contain the
// string "1rem", and the substring version of this test dropped those pictures from the list, the
// picture wall and the timeline — a photo across the column is not an icon in a sentence.
func TestLeadImageKeepsPictureSizedInRem(t *testing.T) {
	for _, style := range []string{
		"width: 10rem;height: auto",
		"max-width: 21rem; height: auto",
		"width: 100%;height: auto",
	} {
		body := "<img src=\"" + "https://tvax1.sinaimg.cn/mw2000/real.jpg" + "\" style=\"" + style + "\">"
		if got := firstImageSrc(body); got != "https://tvax1.sinaimg.cn/mw2000/real.jpg" {
			t.Errorf("style %q: firstImageSrc = %q, want the picture", style, got)
		}
	}
}

// A glyph is a picture pinned to a text-sized box *and* marked as a UI asset: an icon class, an
// icon-sized CDN file name, or an inline card. Size alone is not enough — a real article's figure
// can be 16px wide — but size plus an icon path is Weibo's inline camera, which must go.
func TestLeadImageSkipsTextSizedGlyph(t *testing.T) {
	cases := []struct{ style, src string }{
		{"width: 20px;height: 20px", "https://h5.sinaimg.cn/upload/2015/09/25/3/timeline_card_small_location_default.png"},
		{"width: 16px", "https://example.com/ui/icon_link.png"},
		{"width: 5rem;height: 4rem", "https://example.com/static/icon_video.gif"},
	}
	for _, c := range cases {
		body := "<img style=\"" + c.style + "\" src=\"" + c.src + "\"><img src=\"real.jpg\">"
		if got := firstImageSrc(body); got != "real.jpg" {
			t.Errorf("style %q src %q: firstImageSrc = %q, want real.jpg", c.style, c.src, got)
		}
	}
}

// The class test is occurrence, not substring: `link-icon` and `icon-link-card` are other class
// names, and matching them hid every picture under such a wrapper in the body.
func TestLeadImageGlyphClassIsAWholeName(t *testing.T) {
	body := `<img class="link-icon" src="a.jpg"><img class="icon-link-card" src="b.jpg">`
	got := leadImages("", "", body, 9)
	if len(got) != 2 {
		t.Fatalf("leadImages = %v, want both pictures", got)
	}
}

// A real picture may carry alt text too — 58 of them carry "图片" in the fixtures — so the emote
// test is the bracket plus the path, never the alt alone.
func TestLeadImageKeepsPictureWithAlt(t *testing.T) {
	body := `<img alt="图片" src="https://example.com/photo.jpg">`
	got := leadImage("", "", body)
	if got != "https://example.com/photo.jpg" {
		t.Fatalf("leadImage = %q, want the picture", got)
	}
}

// A video post has no picture of its own but usually states a poster frame, which is one.
func TestLeadImageFallsBackToVideoPoster(t *testing.T) {
	body := `<p>视频</p><video controls poster="https://tvax1.sinaimg.cn/poster.jpg"><source src="a.mp4"></video>`
	got := leadImage("", "", body)
	if got != "https://tvax1.sinaimg.cn/poster.jpg" {
		t.Fatalf("leadImage = %q, want the poster frame", got)
	}
}

// An enclosure still wins over everything: the feed stated it explicitly.
func TestLeadImageEnclosureBeatsPoster(t *testing.T) {
	got := leadImage(`[{"url":"cover.jpg","type":"image/jpeg"}]`, "", `<video poster="poster.jpg"></video>`)
	if got != "cover.jpg" {
		t.Fatalf("leadImage = %q, want cover.jpg", got)
	}
}

// The social timeline needs every picture of a post, not just the first: a Weibo nine-grid card
// that shows one picture throws away eight.
func TestLeadImagesReturnsEveryPictureInOrder(t *testing.T) {
	body := `<img src="a.jpg"><img src="b.jpg"><img src="c.jpg">`
	got := leadImages("", "", body, 9)
	want := []string{"a.jpg", "b.jpg", "c.jpg"}
	if len(got) != len(want) {
		t.Fatalf("leadImages = %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("leadImages[%d] = %q, want %q", i, got[i], want[i])
		}
	}
}

// The same picture appears in both the summary and the body, so duplicates are dropped: a post
// would otherwise draw its first picture twice.
func TestLeadImagesDropsDuplicates(t *testing.T) {
	got := leadImages("", `<img src="a.jpg">`, `<img src="a.jpg"><img src="b.jpg">`, 9)
	if len(got) != 2 || got[0] != "a.jpg" || got[1] != "b.jpg" {
		t.Fatalf("leadImages = %v, want [a.jpg b.jpg]", got)
	}
}

// Nine is the cap: a tenth is an image the grid cannot show, and every one is a URL in the payload.
func TestLeadImagesStopsAtTheLimit(t *testing.T) {
	body := ""
	for _, name := range []string{"a", "b", "c", "d"} {
		body += `<img src="` + name + `.jpg">`
	}
	if got := leadImages("", "", body, 2); len(got) != 2 {
		t.Fatalf("leadImages = %v, want two", got)
	}
}

// A small picture with no icon mark keeps its place: it is a figure, not punctuation.
func TestLeadImageKeepsSmallPictureWithoutIconMark(t *testing.T) {
	body := `<img style="width: 16px;height: 16px" src="https://example.com/figure.png">`
	if got := firstImageSrc(body); got != "https://example.com/figure.png" {
		t.Fatalf("firstImageSrc = %q, want the picture", got)
	}
}

// Glyphs are skipped in the list too, so the array never starts with a decorative icon.
func TestLeadImagesSkipsGlyphs(t *testing.T) {
	body := `<span class="url-icon"><img style="width: 1rem;height: 1rem" src="glyph_icon.png"></span>` +
		`<img src="real.jpg">`
	got := leadImages("", "", body, 9)
	if len(got) != 1 || got[0] != "real.jpg" {
		t.Fatalf("leadImages = %v, want [real.jpg]", got)
	}
}

// The enclosure comes first, and it counts against the limit like any other picture.
func TestLeadImagesPutsTheEnclosureFirst(t *testing.T) {
	got := leadImages(`[{"url":"cover.jpg","type":"image/jpeg"}]`, "", `<img src="body.jpg">`, 9)
	if len(got) != 2 || got[0] != "cover.jpg" || got[1] != "body.jpg" {
		t.Fatalf("leadImages = %v, want [cover.jpg body.jpg]", got)
	}
}

// A Weibo live photo is one object written as a <video> with a poster. The poster is the still the
// post shows, and the clip behind it is what the client plays.
func TestMovingMediaReadsLivePhoto(t *testing.T) {
	body := `<img src="a.jpg"><video controls poster="https://tvax4.sinaimg.cn/mw2000/poster.jpg" ` +
		`src="https://video.weibo.com/media/play?livephoto=https%3A%2F%2Flivephoto.us.sinaimg.cn%2F003iw.mov"></video>`
	media := movingMediaOf(body)
	if media.Poster != "https://tvax4.sinaimg.cn/mw2000/poster.jpg" {
		t.Fatalf("Poster = %q", media.Poster)
	}
	if !media.Live || media.Kind != "livephoto" {
		t.Fatalf("Live = %v, Kind = %q, want a live photo", media.Live, media.Kind)
	}
	if media.Src == "" {
		t.Fatal("Src is empty, want the live photo address")
	}
}

// A plain video file is not a live photo, and the player has to be told the difference.
func TestMovingMediaReadsVideoFile(t *testing.T) {
	media := movingMediaOf(`<video poster="p.jpg" src="https://example.com/a.mp4"></video>`)
	if media.Live || media.Kind != "video" {
		t.Fatalf("Live = %v, Kind = %q, want a plain video", media.Live, media.Kind)
	}
	if media.Poster != "p.jpg" {
		t.Fatalf("Poster = %q", media.Poster)
	}
}

// An article with no moving media reports none, rather than a zero-valued media.
func TestMovingMediaAbsent(t *testing.T) {
	if media := movingMediaOf(`<p>只有文字</p>`); media != (movingMedia{}) {
		t.Fatalf("movingMediaOf = %+v, want zero", media)
	}
}

// The body's pictures go through the proxy when their host refuses a foreign Referer. Without
// this a Weibo post opens with its text correct and every picture failed, one broken box per
// picture, because the reading pane loads them from the browser rather than from this server.
func TestProxyInlineImagesRewritesOnlyHotlinkHosts(t *testing.T) {
	body := `<p>正文</p><img src="https://tvax4.sinaimg.cn/mw2000/a.jpg" width="100">` +
		`<video poster="https://tvax4.sinaimg.cn/mw2000/p.jpg" src="https://video.weibo.com/media/play?livephoto=x"></video>` +
		`<img src="https://example.com/b.jpg">`
	got := proxyInlineImages(body)

	if strings.Contains(got, `src="https://tvax4.sinaimg.cn`) {
		t.Errorf("body still points at the CDN directly: %s", got)
	}
	if !strings.Contains(got, `width="100"`) {
		t.Errorf("other attributes were dropped: %s", got)
	}
	if !strings.Contains(got, `src="https://example.com/b.jpg"`) {
		t.Errorf("a host that does not need the proxy was rewritten: %s", got)
	}
	if !strings.Contains(got, `<p>正文</p>`) {
		t.Errorf("text was changed: %s", got)
	}
}

// A body with no tags, or an empty one, is returned as it is: the rewrite must not reformat text.
func TestProxyInlineImagesLeavesTextAlone(t *testing.T) {
	for _, body := range []string{"", "只有文字", "a < b 的写法"} {
		if got := proxyInlineImages(body); got != body {
			t.Errorf("proxyInlineImages(%q) = %q", body, got)
		}
	}
}

// An attribute value containing ">" must not end the tag early. Cutting at the first ">" left a
// half tag, which the tokenizer then parsed back to the bytes it started from, so the picture was
// silently never rewritten and stayed a broken box in the reading pane.
func TestProxyInlineImagesHandlesAngleBracketInAttribute(t *testing.T) {
	body := `<img alt="a > b" src="https://tvax4.sinaimg.cn/mw2000/x.jpg">`
	got := proxyInlineImages(body)
	if strings.Contains(got, `src="https://tvax4.sinaimg.cn`) {
		t.Errorf("picture was not rewritten: %s", got)
	}
	if !strings.Contains(got, `alt="a > b"`) {
		t.Errorf("the alt text was changed: %s", got)
	}
}

// Raw text is not markup. A body that talks about code carries "<" and ">" inside <script> and
// <pre>, and rewriting those bytes turns the article into nonsense.
func TestProxyInlineImagesLeavesRawTextAlone(t *testing.T) {
	body := `<script>if (a<b && c>d) { run() }</script><img src="https://tvax4.sinaimg.cn/mw2000/x.jpg">`
	got := proxyInlineImages(body)
	if !strings.Contains(got, `<script>if (a<b && c>d) { run() }</script>`) {
		t.Errorf("raw text was rewritten: %s", got)
	}
	if strings.Contains(got, `src="https://tvax4.sinaimg.cn`) {
		t.Errorf("the picture behind the script was not rewritten: %s", got)
	}
}

// A tag that needs no rewrite keeps its original spelling. Serialising a token re-spells every
// attribute, so an untouched `<IMG SRC="example.com/x.jpg">` came back as lowercase with a
// normalised value — an invisible edit to body text this server does not own.
func TestProxyInlineImagesKeepsUntouchedSpelling(t *testing.T) {
	body := `<IMG SRC="https://example.com/plain.jpg" ALT="图片">`
	if got := proxyInlineImages(body); got != body {
		t.Errorf("an untouched tag was re-spelled:\n got %q\nwant %q", got, body)
	}
}

// srcset is a list of addresses with descriptors. Each address is proxied on its own and the
// descriptor is kept, or the browser picks a rendition this server never saw.
func TestProxyInlineImagesRewritesSrcset(t *testing.T) {
	body := `<img srcset="https://tvax4.sinaimg.cn/mw2000/a.jpg 1x, https://example.com/b.jpg 2x">`
	got := proxyInlineImages(body)
	if strings.Contains(got, "tvax4.sinaimg.cn/mw2000/a.jpg") {
		t.Errorf("srcset address was not rewritten: %s", got)
	}
	if !strings.Contains(got, "https://example.com/b.jpg 2x") {
		t.Errorf("a foreign rendition was rewritten or its descriptor lost: %s", got)
	}
}

// A lazy-loaded picture states its address in data-src and leaves src empty.
func TestProxyInlineImagesRewritesLazySource(t *testing.T) {
	for _, attr := range []string{"data-src", "data-original"} {
		body := `<img ` + attr + `="https://hdslb.com/bfs/a.jpg">`
		got := proxyInlineImages(body)
		if strings.Contains(got, `="https://hdslb.com`) {
			t.Errorf("%s was not rewritten: %s", attr, got)
		}
	}
}

// A body with no picture attribute at all comes back as the same string, not a rebuild of it: the
// short circuit is what keeps the function off the hot path for text-only articles.
func TestProxyInlineImagesShortCircuitsWithoutPictures(t *testing.T) {
	body := `<p>只有文字</p><a href="https://example.com">链接</a>`
	if got := proxyInlineImages(body); got != body {
		t.Errorf("body was rebuilt: %q", got)
	}
}

// A lazy-loaded video states its address in data-src, and a video whose address sits in a child
// <source> has no src of its own. Both were reported as "embed" — a kind the client shows in a
// frame — when the truth was a file it could play in place.
func TestMovingMediaReadsLazyAndSourceSpellings(t *testing.T) {
	cases := []struct{ name, body string }{
		{"data-src", `<video data-src="https://example.com/a.mp4" poster="p.jpg"></video>`},
		{"child source", `<video poster="p.jpg"><source src="https://example.com/a.mp4" type="video/mp4"></video>`},
	}
	for _, c := range cases {
		media := movingMediaOf(c.body)
		if media.Kind != "video" || media.Live {
			t.Errorf("%s: Kind = %q, Live = %v, want a plain video file", c.name, media.Kind, media.Live)
		}
		if media.Src == "" {
			t.Errorf("%s: Src is empty, want the file address", c.name)
		}
	}
}

// A <source> that does not belong to the video just seen is a different element and must not supply
// the address; otherwise any sibling source could decide what plays.
func TestMovingMediaIgnoresUnrelatedSource(t *testing.T) {
	body := `<source src="https://example.com/wrong.mp4"><video poster="p.jpg" src="https://example.com/right.mp4"></video>`
	if media := movingMediaOf(body); media.Src != "https://example.com/right.mp4" {
		t.Fatalf("Src = %q, want the video's own address", media.Src)
	}
}

// The detail response must not rewrite the body twice when the assembled copy is the same bytes:
// a full tokenizer pass per request that changes nothing is what made every opened article cost
// twice what it needed to.
func TestItemContentReusesAssembledBody(t *testing.T) {
	raw := `<img src="https://tvax4.sinaimg.cn/mw2000/x.jpg">`
	assembled := proxyInlineImages(raw)
	got := itemContent(raw, APIEntry{Content: assembled})
	if got != assembled {
		t.Fatalf("itemContent = %q, want the assembled copy %q", got, assembled)
	}
	if strings.Count(got, "/api/v1/icon?u=") != 1 {
		t.Fatalf("the address was rewritten more than once: %s", got)
	}
}

// When assemble preferred the extracted full text over an empty body, the raw copy here is a
// different string and still has to be rewritten.
func TestItemContentRewritesWhenBodiesDiffer(t *testing.T) {
	raw := `<img src="https://tvax4.sinaimg.cn/mw2000/x.jpg">`
	got := itemContent(raw, APIEntry{Content: "<p>提取的全文</p>"})
	if !strings.Contains(got, "/api/v1/icon?u=") {
		t.Fatalf("the raw body was not rewritten: %s", got)
	}
}
