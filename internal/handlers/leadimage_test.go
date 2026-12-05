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
