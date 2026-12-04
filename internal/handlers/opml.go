package handlers

import (
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/encoding/simplifiedchinese"
)

// opmlDocument is the subset of OPML that every reader writes.
//
// Recursive because categories are nested outlines: a folder holds outlines that hold feeds, and
// some readers nest two or three levels deep.
type opmlDocument struct {
	XMLName xml.Name `xml:"opml"`
	Version string   `xml:"version,attr"`
	Head    opmlHead `xml:"head"`
	Body    opmlBody `xml:"body"`
}

// opmlHead carries the export's own title, which is the one reliable marker of where a file came
// from: Folo writes `<title>Folo</title>` and nothing else in the document says so.
type opmlHead struct {
	Title string `xml:"title"`
}

type opmlBody struct {
	Outlines []opmlOutline `xml:"outline"`
}

type opmlOutline struct {
	Text     string        `xml:"text,attr"`
	Title    string        `xml:"title,attr"`
	Type     string        `xml:"type,attr"`
	XMLURL   string        `xml:"xmlUrl,attr"`
	HTMLURL  string        `xml:"htmlUrl,attr"`
	Outlines []opmlOutline `xml:"outline"`
}

// parsedOutline is a flattened feed entry, with the category path it came from.
type parsedOutline struct {
	Text string
	// XMLURL is empty for an outline that holds no feed; those are reported as skipped rather
	// than dropped silently.
	XMLURL string
	// Category is the full folder path, joined by categorySeparator. The innermost folder alone
	// loses the hierarchy: a file that files 42 feeds under "Articles / 博客" would come back as
	// twelve flat folders called "博客" and lose the fact that they belonged to one group.
	Category string
	// View is the tab the feed was filed under, read from a Folo export's top-level outlines.
	// Nil means the file carried no view at all, which is every ordinary OPML document; the
	// import must not write 0 over a subscription the reader already filed elsewhere.
	View *int
}

// foloExportTitle is the head title a Folo export carries. It is the only marker in the document:
// Folo expresses its view grouping as plain nested outlines, with no attribute of its own.
const foloExportTitle = "folo"

// foloViews maps the top-level outline names of a Folo export to this instance's view numbers.
//
// "Audios" is absent on purpose. There is no audio tab here (see webapp/src/lib/views.ts), so an
// outline with that name is read as an ordinary folder instead of being dropped.
var foloViews = map[string]int{
	"articles":    0,
	"socialmedia": 1,
	"pictures":    2,
	"videos":      3,
}

// isFoloExport reports whether the document came from Folo.
//
// Without this check every Folo file loses its views twice: the view names land in the category
// column as "Articles/博客", and every feed is filed under view 0.
func isFoloExport(doc *opmlDocument) bool {
	return strings.EqualFold(strings.TrimSpace(doc.Head.Title), foloExportTitle)
}

// foloView resolves a top-level outline name to a view number, but only for a Folo export.
//
// A folder a reader happened to call "Articles" in another reader is not a view tab, and reading
// it as one would move that reader's feeds to a tab they never chose.
func foloView(name string, folo bool) (int, bool) {
	if !folo {
		return 0, false
	}
	view, ok := foloViews[strings.ToLower(strings.TrimSpace(name))]
	return view, ok
}

// categorySeparator joins the folder path. A slash reads as a path in every reader's UI and is
// what ExportOPML splits on to rebuild the nesting.
const categorySeparator = "/"

// maxCategoryLength bounds the stored path so a pathological file cannot exceed the column.
// models.Subscription.Category is size:120.
const maxCategoryLength = 120

// parseOPML flattens an OPML document into subscribable feeds.
//
// Deliberately no validation of xmlUrl beyond being present: import is the migration path, and
// rejecting odd-but-workable URLs would lose subscriptions the user still wants.
func parseOPML(content string) ([]parsedOutline, error) {
	content = strings.TrimSpace(content)
	if content == "" {
		return nil, errors.New("the OPML content is empty")
	}

	doc, err := decodeOPML(content)
	if err != nil {
		return nil, err
	}

	folo := isFoloExport(doc)

	var out []parsedOutline
	seen := map[string]bool{}
	var walk func(outlines []opmlOutline, path []string, view *int)
	walk = func(outlines []opmlOutline, path []string, view *int) {
		for _, o := range outlines {
			name := strings.TrimSpace(o.Text)
			if name == "" {
				name = strings.TrimSpace(o.Title)
			}
			if url := strings.TrimSpace(o.XMLURL); url != "" {
				// A file that lists the same URL twice is a file with a mistake in it, not a
				// request for two subscriptions.
				if seen[url] {
					continue
				}
				seen[url] = true
				out = append(out, parsedOutline{
					Text:     name,
					XMLURL:   url,
					Category: joinCategory(path),
					View:     view,
				})
				continue
			}
			if len(o.Outlines) > 0 {
				next := path
				nextView := view
				// A Folo export puts its view tabs at the top level and its folders below them.
				// The view name is a tab, not a folder: it becomes the subscription's view and
				// stays out of the category path, or every feed comes back filed under a folder
				// called "Articles" while all of them claim view 0.
				if value, ok := foloView(name, folo); ok && view == nil && len(path) == 0 {
					nextView = &value
				} else if name != "" {
					next = append(append([]string{}, path...), name)
				}
				walk(o.Outlines, next, nextView)
				continue
			}
			// An outline with neither a feed nor children. Reported so the summary can say so.
			out = append(out, parsedOutline{Text: name})
		}
	}
	walk(doc.Body.Outlines, nil, nil)

	// Outlines without a URL are reported to the client as skipped, but a document where none of
	// them carried a feed is not an import at all — it is the wrong file, and saying so is the
	// only useful answer.
	feeds := 0
	for _, o := range out {
		if o.XMLURL != "" {
			feeds++
		}
	}
	if feeds == 0 {
		return nil, errors.New("the OPML file contains no feeds")
	}
	return out, nil
}

// decodeOPML parses the document, accepting the encodings OPML files actually arrive in.
//
// encoding/xml refuses any declared charset other than UTF-8 unless a CharsetReader is supplied,
// and Chinese Windows readers still export GBK. Without this a perfectly good file is rejected
// with "encoding GBK declared but Decoder.CharsetReader is nil".
//
// The declaration is not trusted blindly. A browser decodes the file itself before posting the
// text, so the server usually receives UTF-8 characters under a stale `encoding="GBK"` header;
// decoding those bytes as GBK again produces mojibake that is stored and shown. When the content
// is already valid UTF-8 and carries non-ASCII characters, it is UTF-8 whatever the header says.
func decodeOPML(content string) (*opmlDocument, error) {
	declared, charset := xmlCharsetDeclaration(content)
	if charset != "" && !isGBKCharset(charset) && !isUTF8Charset(charset) {
		return nil, fmt.Errorf("unsupported charset %q", charset)
	}

	text := content
	if charset != "" && isGBKCharset(charset) && alreadyUTF8(content) {
		// The bytes are UTF-8; the header is stale. Rewrite it rather than convert the bytes.
		text = strings.Replace(content, declared, `encoding="UTF-8"`, 1)
	}

	dec := xml.NewDecoder(strings.NewReader(text))
	dec.CharsetReader = func(charset string, input io.Reader) (io.Reader, error) {
		if isGBKCharset(charset) {
			return simplifiedchinese.GB18030.NewDecoder().Reader(input), nil
		}
		return nil, fmt.Errorf("unsupported charset %q", charset)
	}

	var doc opmlDocument
	if err := dec.Decode(&doc); err != nil {
		return nil, fmt.Errorf("the file is not valid OPML: %w", err)
	}
	return &doc, nil
}

// xmlCharsetDeclaration finds the encoding attribute in the XML prolog.
func xmlCharsetDeclaration(content string) (declaration, charset string) {
	head := content
	if len(head) > 512 {
		head = head[:512]
	}
	match := charsetDeclarationPattern.FindStringSubmatch(head)
	if len(match) < 2 {
		return "", ""
	}
	return match[0], match[1]
}

var charsetDeclarationPattern = regexp.MustCompile(`(?i)encoding\s*=\s*["']([^"']+)["']`)

func isUTF8Charset(charset string) bool {
	switch strings.ToLower(strings.TrimSpace(charset)) {
	case "utf-8", "utf8":
		return true
	}
	return false
}

func isGBKCharset(charset string) bool {
	switch strings.ToLower(strings.TrimSpace(charset)) {
	case "gbk", "gb2312", "gb18030", "cp936":
		return true
	}
	return false
}

// alreadyUTF8 reports whether the text is valid UTF-8 that actually contains multibyte characters.
//
// Pure-ASCII content is valid UTF-8 by definition and says nothing about the intended charset, so
// it is not counted: such a file parses identically either way.
func alreadyUTF8(content string) bool {
	if !utf8.ValidString(content) {
		return false
	}
	for _, r := range content {
		if r > unicode.MaxASCII {
			return true
		}
	}
	return false
}

// joinCategory renders a folder path, capped so it fits the column.
func joinCategory(path []string) string {
	if len(path) == 0 {
		return ""
	}
	joined := strings.Join(path, categorySeparator)
	if len(joined) <= maxCategoryLength {
		return joined
	}
	// Over-long paths keep the innermost folder, which is the part a reader recognises.
	innermost := path[len(path)-1]
	if len(innermost) > maxCategoryLength {
		return innermost[:maxCategoryLength]
	}
	return innermost
}

// splitCategory undoes joinCategory for export, rebuilding the nested outlines.
func splitCategory(category string) []string {
	category = strings.TrimSpace(category)
	if category == "" {
		return nil
	}
	parts := strings.Split(category, categorySeparator)
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if trimmed := strings.TrimSpace(p); trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}
