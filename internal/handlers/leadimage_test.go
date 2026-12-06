package handlers

import "testing"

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

// Glyphs are skipped in the list too, so the array never starts with a decorative icon.
func TestLeadImagesSkipsGlyphs(t *testing.T) {
	body := `<span class="url-icon"><img style="width: 1rem;height: 1rem" src="glyph.png"></span>` +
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
