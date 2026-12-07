package handlers

import (
	"strings"

	"golang.org/x/net/html"
)

// inlinePictureAttrs are the attributes that carry a picture address inside a tag.
//
// `src` and `poster` are the obvious two. `srcset` and the two lazy-loading attributes matter just
// as much: a source that ships `data-src` leaves `src` empty, and one that ships `srcset` lets the
// browser pick the rendition, so a rewrite that missed them left the very 403 this function exists
// to remove — on the pictures a reader actually sees.
var inlinePictureAttrs = map[string]bool{
	"src":           true,
	"poster":        true,
	"srcset":        true,
	"data-src":      true,
	"data-original": true,
}

// proxyInlineImages rewrites the picture addresses inside an article body that only this server can
// fetch. Every other byte of the body is left exactly as it was: the reader sanitises this HTML
// itself, and an article about HTML must survive with its own markup intact.
//
// This is the body-text counterpart of proxyImageURL. Without it a Weibo post opens with its text
// correct and every picture failed: the browser sends this reader's Referer to the CDN, the CDN
// answers 403, and EntryImage reports the failure as an empty plate.
//
// The walk is a tokenizer over the whole body, not a search for the next `>`. Three reproductions
// fixed that choice:
//
//	`<img alt="a > b">`   cutting at the first `>` left a half tag, which the tokenizer parsed back
//	                      to the same bytes, so the picture was silently never rewritten.
//	`<script>if (a<b)`    raw text is not markup. A tag parser turned `<b && c` into an attribute
//	                      and rewrote the body.
//	`<IMG SRC=x>`         serialising a token re-spells every attribute, so untouched tags changed
//	                      too, and one body ended up half original, half normalised.
//
// The tokenizer therefore supplies the boundaries only. Only the bytes of an attribute value are
// ever replaced.
func proxyInlineImages(body string) string {
	if body == "" || !strings.Contains(body, "<") {
		return body
	}
	var out strings.Builder
	out.Grow(len(body))
	changed := false
	z := html.NewTokenizer(strings.NewReader(body))
	for {
		switch z.Next() {
		case html.ErrorToken:
			// End of input. Everything the tokenizer did not claim — a truncated last tag, trailing
			// text — was already written back verbatim by the default arm below.
			if !changed {
				// Not one address needed the proxy. The caller keeps the original string rather
				// than an identical rebuild of it.
				return body
			}
			return out.String()
		case html.StartTagToken, html.SelfClosingTagToken:
			raw := string(z.Raw())
			patched, touched := rewriteTagBytes(raw, z.Token())
			out.WriteString(patched)
			changed = changed || touched
		default:
			out.Write(z.Raw())
		}
	}
}

// rewriteTagBytes replaces the proxied value of each picture attribute inside one tag's raw bytes.
//
// The token already carries the parsed values, and `Token.String()` would hand back a normalised
// tag instead of the original one. What the token cannot say is where in the raw bytes each value
// sits, so the offset is recovered by matching the original spelling after the attribute name.
// Rendering a token is deterministic, which is what makes that match safe.
func rewriteTagBytes(raw string, token html.Token) (string, bool) {
	switch token.Data {
	case "img", "video", "source", "image":
	default:
		return raw, false
	}
	var out strings.Builder
	out.Grow(len(raw))
	cursor := 0
	changed := false
	for _, attr := range token.Attr {
		if !inlinePictureAttrs[attr.Key] {
			continue
		}
		next := rewriteAttrValue(attr.Key, attr.Val)
		if next == attr.Val {
			continue
		}
		from, to, ok := locateAttrValue(raw, cursor, attr.Key, attr.Val)
		if !ok {
			continue
		}
		out.WriteString(raw[cursor:from])
		out.WriteString(next)
		cursor = to
		changed = true
	}
	if !changed {
		return raw, false
	}
	out.WriteString(raw[cursor:])
	return out.String(), true
}

// locateAttrValue finds where one attribute value starts and ends in a tag's raw bytes.
//
// The search starts after the attribute name and skips the separator, so it reads either spelling:
// double-quoted, single-quoted, or bare. A value that cannot be located leaves the tag untouched,
// which is the safe direction — an unrewritten picture is a broken picture, not a corrupted body.
func locateAttrValue(raw string, from int, name, value string) (start, end int, ok bool) {
	lowered := strings.ToLower(raw)
	needle := strings.ToLower(name)
	for at := from; at < len(lowered); {
		found := strings.Index(lowered[at:], needle)
		if found < 0 {
			return 0, 0, false
		}
		attr := at + found
		// The name has to be a whole name: matching a prefix would read `data-src` as `src` and
		// rewrite the wrong bytes.
		if attr > 0 && !isAttrSeparator(lowered[attr-1]) {
			at = attr + len(needle)
			continue
		}
		after := attr + len(needle)
		after = skipSpaces(raw, after)
		if after >= len(raw) || raw[after] != '=' {
			at = attr + len(needle)
			continue
		}
		after = skipSpaces(raw, after+1)
		if after >= len(raw) {
			return 0, 0, false
		}
		if quote := raw[after]; quote == '"' || quote == '\'' {
			closeAt := strings.IndexByte(raw[after+1:], quote)
			if closeAt < 0 {
				return 0, 0, false
			}
			return after + 1, after + 1 + closeAt, true
		}
		// A bare value ends at whitespace or at the tag's close.
		stop := after
		for stop < len(raw) && raw[stop] != ' ' && raw[stop] != '\t' && raw[stop] != '\n' &&
			raw[stop] != '\r' && raw[stop] != '>' && raw[stop] != '/' {
			stop++
		}
		return after, stop, true
	}
	return 0, 0, false
}

// skipSpaces advances past the ASCII whitespace HTML allows around an attribute's separator.
func skipSpaces(s string, at int) int {
	for at < len(s) {
		switch s[at] {
		case ' ', '\t', '\n', '\r':
			at++
		default:
			return at
		}
	}
	return at
}

// isAttrSeparator reports whether a byte can precede an attribute name inside a tag.
func isAttrSeparator(b byte) bool {
	return b == ' ' || b == '\t' || b == '\n' || b == '\r' || b == '"' || b == '\'' || b == '/'
}

// rewriteAttrValue returns the proxied spelling of one attribute value.
//
// `srcset` is a comma-separated list of "address descriptor" pairs, so each address is proxied on
// its own and the descriptors are kept. Every other attribute holds one address.
func rewriteAttrValue(name, value string) string {
	if name != "srcset" {
		return proxyInlineURL(value)
	}
	parts := strings.Split(value, ",")
	for i, part := range parts {
		trimmed := strings.TrimSpace(part)
		if trimmed == "" {
			continue
		}
		address, descriptor, hasDescriptor := strings.Cut(trimmed, " ")
		original := strings.TrimSpace(address)
		proxied := proxyInlineURL(original)
		if proxied == original {
			continue
		}
		if hasDescriptor {
			parts[i] = proxied + " " + strings.TrimSpace(descriptor)
		} else {
			parts[i] = proxied
		}
	}
	return strings.Join(parts, ", ")
}
