// Package feedtext normalises the HTML that feeds put in their text fields.
//
// A feed's `description` is HTML in practice — CDATA-wrapped paragraphs, links, entities — even
// though the format calls it text. The renderer treats `description` as Markdown, so passing HTML
// through verbatim shows the raw tags as literal text ("<p>Article URL: <a href=...>"). Feeds that
// ship their whole article in `content:encoded` are the same shape and want the opposite handling:
// there the tags are meant to be rendered, not escaped.
package feedtext

import (
	"html"
	"regexp"
	"strings"
)

// elementBlock matches an element together with its content.
//
// Go's regexp has no backreferences, so each element is written out rather than sharing a capture
// group. Only elements whose content is never visible text belong here.
var elementBlock = regexp.MustCompile(
	`(?is)<script(?:\s[^>]*)?>.*?</script>` +
		`|<style(?:\s[^>]*)?>.*?</style>` +
		`|<noscript(?:\s[^>]*)?>.*?</noscript>` +
		`|<iframe(?:\s[^>]*)?>.*?</iframe>` +
		`|<object(?:\s[^>]*)?>.*?</object>` +
		`|<embed(?:\s[^>]*)?>.*?</embed>`,
)

// anyTag matches one element, opening or closing, with optional attributes.
var anyTag = regexp.MustCompile(`(?s)<[^>]+>`)

// commentPattern strips HTML comments.
var commentPattern = regexp.MustCompile(`(?s)<!--.*?-->`)

// spaceRun collapses runs of spaces and tabs. Newlines are left alone here: they are the paragraph
// breaks the block pass inserted, and squashing them is what turned "one two three" out of a
// three-paragraph body.
var spaceRun = regexp.MustCompile(`[\t ]{2,}`)

// linePadding drops spaces around newlines, and blankLineRun caps consecutive blank lines at one.
var linePadding = regexp.MustCompile(`[ \t]*\n[ \t]*`)
var blankLineRun = regexp.MustCompile(`\n{3,}`)

// pipelineTag caches the per-element break patterns; building them once per call would show up in
// a profile when a feed has hundreds of entries.
var breakPatterns = func() []*regexp.Regexp {
	tags := []string{
		"p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6",
		"section", "article", "blockquote", "pre", "table", "hr", "dd", "dt",
	}
	out := make([]*regexp.Regexp, 0, len(tags))
	for _, tag := range tags {
		// <br>, <br/>, <br /> and <br class="x"> all end a line.
		out = append(out, regexp.MustCompile(`(?i)<\s*/?\s*`+tag+`(?:\s[^>]*)?/?>`))
	}
	return out
}()

// ToText turns an HTML fragment into plain text suitable for a Markdown renderer.
//
// The result keeps paragraph breaks (as newlines) and link text (as bare text) but no markup, so
// the renderer escapes nothing and shows no tags. Inline tags such as <b> and <a> simply
// disappear, which loses emphasis — acceptable for a summary line, and the reading pane has the
// full article.
func ToText(raw string) string {
	if raw == "" {
		return ""
	}

	// Already-clean text is the common case for a well-behaved feed; skip the work.
	if !strings.ContainsAny(raw, "<&") {
		return strings.TrimSpace(raw)
	}

	out := raw

	// Elements whose content is never text, before anything else so their bodies cannot leak.
	out = elementBlock.ReplaceAllString(out, " ")
	out = commentPattern.ReplaceAllString(out, " ")

	// Block boundaries become line breaks before the tags themselves are removed.
	for _, re := range breakPatterns {
		out = re.ReplaceAllString(out, "\n")
	}

	// Everything else is inline: remove the tag, keep the text between tags.
	out = anyTag.ReplaceAllString(out, "")

	// Entities are decoded last. Decoding before stripping would turn "&lt;p&gt;" into a tag that
	// the stripper then removes, losing text the publisher escaped on purpose.
	out = html.UnescapeString(out)

	out = spaceRun.ReplaceAllString(out, " ")
	out = linePadding.ReplaceAllString(out, "\n")
	out = blankLineRun.ReplaceAllString(out, "\n\n")

	return strings.TrimSpace(out)
}

// IsHTML reports whether a string looks like it contains markup.
//
// Used to decide whether a feed's `content` needs to stay as HTML (the reading pane renders it) or
// whether it is plain text that should be escaped instead.
func IsHTML(raw string) bool {
	return anyTag.MatchString(raw) || strings.Contains(raw, "&lt;")
}
