// Package feedtext normalises the HTML that feeds put in their text fields.
//
// A feed's `description` is HTML in practice — CDATA-wrapped paragraphs, links, entities — even
// though the format calls it text. Compatibility clients treat `description` as Markdown, so passing HTML
// through verbatim shows the raw tags as literal text ("<p>Article URL: <a href=...>"). Feeds that
// ship their whole article in `content:encoded` are the same shape and want the opposite handling:
// there the tags are meant to be rendered, not escaped.
package feedtext

import (
	"strings"

	"golang.org/x/net/html"
)

// blockTags end a line. Everything not listed is inline: the tag disappears and the text between
// stays. <br> is included because it ends a line without any content of its own.
var blockTags = map[string]bool{
	"address": true, "article": true, "aside": true, "blockquote": true, "br": true,
	"dd": true, "div": true, "dl": true, "dt": true, "fieldset": true, "figcaption": true,
	"figure": true, "footer": true, "form": true, "h1": true, "h2": true, "h3": true,
	"h4": true, "h5": true, "h6": true, "header": true, "hr": true, "li": true,
	"main": true, "nav": true, "ol": true, "p": true, "pre": true, "section": true,
	"table": true, "tbody": true, "td": true, "tfoot": true, "th": true, "thead": true,
	"tr": true, "ul": true,
}

// hiddenTags carry no visible text. Their content is skipped entirely, including nested markup.
var hiddenTags = map[string]bool{
	"script": true, "style": true, "noscript": true, "iframe": true,
	"object": true, "embed": true, "template": true, "svg": true,
}

// ToText turns an HTML fragment into plain text suitable for a Markdown renderer.
//
// The result keeps paragraph breaks (as newlines) and link text (as bare text) but no markup, so
// compatibility clients escape nothing and show tags literally. Inline tags such as <b> and <a> simply
// disappear, which loses emphasis — acceptable for a summary line, and the reading pane has the
// full article.
//
// The tokenizer, not a regular expression: a `>` inside an attribute value (`<a title="a > b">`)
// ends a regex match in the wrong place, and the tail of the tag then shows up as text. The
// standard tokenizer handles quoting, comments and raw-text elements the way a browser does.
func ToText(raw string) string {
	if raw == "" {
		return ""
	}

	// Already-clean text is the common case for a well-behaved feed; skip the work.
	if !strings.ContainsAny(raw, "<&") {
		return strings.TrimSpace(raw)
	}

	var out strings.Builder
	out.Grow(len(raw))

	// skip counts nesting inside a hidden element: a <script> that contains "<script>" in a string
	// literal must not end the skip early.
	skip := 0
	lastWasBreak := true // leading whitespace is trimmed, so the first line starts clean

	writeBreak := func() {
		if lastWasBreak {
			return
		}
		out.WriteByte('\n')
		lastWasBreak = true
	}

	z := html.NewTokenizer(strings.NewReader(raw))
	for {
		tt := z.Next()
		if tt == html.ErrorToken {
			break
		}

		switch tt {
		case html.TextToken:
			if skip > 0 {
				continue
			}
			text := string(z.Text())
			// Collapse runs of spaces and tabs; newlines are handled by the block pass below.
			text = collapseSpaces(text)
			if text == "" {
				continue
			}
			if lastWasBreak {
				text = strings.TrimLeft(text, " \n")
				if text == "" {
					continue
				}
			}
			out.WriteString(text)
			lastWasBreak = false

		case html.StartTagToken, html.SelfClosingTagToken:
			name, _ := z.TagName()
			tag := string(name)
			if hiddenTags[tag] {
				if tt == html.StartTagToken {
					skip++
				}
				continue
			}
			if skip > 0 {
				continue
			}
			if blockTags[tag] {
				writeBreak()
			}

		case html.EndTagToken:
			name, _ := z.TagName()
			tag := string(name)
			if hiddenTags[tag] {
				if skip > 0 {
					skip--
				}
				continue
			}
			if skip > 0 {
				continue
			}
			if blockTags[tag] {
				writeBreak()
			}
		}
	}

	// Cap blank runs at one empty line and trim the ends.
	lines := strings.Split(out.String(), "\n")
	kept := make([]string, 0, len(lines))
	for _, line := range lines {
		line = strings.TrimRight(line, " ")
		if line == "" {
			if len(kept) == 0 || kept[len(kept)-1] == "" {
				continue
			}
		}
		kept = append(kept, line)
	}
	for len(kept) > 0 && kept[len(kept)-1] == "" {
		kept = kept[:len(kept)-1]
	}
	return strings.Join(kept, "\n")
}

// collapseSpaces folds runs of spaces and tabs into one space. Newlines inside a text node become
// spaces too: HTML treats them as whitespace, and the paragraph structure comes from block tags.
func collapseSpaces(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	space := false
	for _, r := range s {
		switch r {
		case ' ', '\t', '\n', '\r':
			space = true
		default:
			if space && b.Len() > 0 {
				b.WriteByte(' ')
			}
			space = false
			b.WriteRune(r)
		}
	}
	if space && b.Len() > 0 {
		b.WriteByte(' ')
	}
	return b.String()
}
