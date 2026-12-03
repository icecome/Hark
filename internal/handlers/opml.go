package handlers

import (
	"encoding/xml"
	"errors"
	"fmt"
	"strings"
)

// opmlDocument is the subset of OPML that every reader writes.
//
// Recursive because categories are nested outlines: a folder holds outlines that hold feeds, and
// some readers nest two or three levels deep.
type opmlDocument struct {
	XMLName xml.Name `xml:"opml"`
	Version string   `xml:"version,attr"`
	Body    opmlBody `xml:"body"`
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
	Text     string
	XMLURL   string
	Category string
}

// parseOPML flattens an OPML document into subscribable feeds.
//
// Category is taken from the innermost folder name. Deliberately no validation of xmlUrl beyond
// being present: import is the migration path, and rejecting odd-but-workable URLs would lose
// subscriptions the user still wants.
func parseOPML(content string) ([]parsedOutline, error) {
	content = strings.TrimSpace(content)
	if content == "" {
		return nil, errors.New("the OPML content is empty")
	}

	var doc opmlDocument
	if err := xml.Unmarshal([]byte(content), &doc); err != nil {
		return nil, fmt.Errorf("the file is not valid OPML: %w", err)
	}

	var out []parsedOutline
	var walk func(outlines []opmlOutline, category string)
	walk = func(outlines []opmlOutline, category string) {
		for _, o := range outlines {
			name := o.Text
			if name == "" {
				name = o.Title
			}
			if o.XMLURL != "" {
				out = append(out, parsedOutline{Text: name, XMLURL: strings.TrimSpace(o.XMLURL), Category: category})
				continue
			}
			// A folder: recurse with its name as the category.
			if len(o.Outlines) > 0 {
				next := category
				if name != "" {
					next = name
				}
				walk(o.Outlines, next)
			}
		}
	}
	walk(doc.Body.Outlines, "")

	if len(out) == 0 {
		return nil, errors.New("the OPML file contains no feeds")
	}
	return out, nil
}
