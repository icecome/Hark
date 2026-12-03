package feedtext

import (
	"strings"
	"testing"
)

// The HN case: CDATA-wrapped paragraphs with links, which the renderer was showing as literal tags.
const hnDescription = `
<p>Article URL: <a href="https://commandcode.ai/moat">https://commandcode.ai/moat</a></p>
<p>Comments URL: <a href="https://news.ycombinator.com/item?id=50652184">https://news.ycombinator.com/item?id=50652184</a></p>
<p>Points: 42</p>
<p># Comments: 17</p>
`

func TestToTextStripsTags(t *testing.T) {
	got := ToText(hnDescription)

	if got == "" {
		t.Fatal("empty result")
	}
	// No tag survives.
	for _, bad := range []string{"<p>", "</p>", "<a ", "</a>"} {
		if contains(got, bad) {
			t.Errorf("tag %q survived: %q", bad, got)
		}
	}
	// The text between tags survives.
	for _, want := range []string{"Article URL", "commandcode.ai/moat", "Points: 42", "# Comments: 17"} {
		if !contains(got, want) {
			t.Errorf("missing %q in %q", want, got)
		}
	}
}

func TestToTextDecodesEntities(t *testing.T) {
	got := ToText("AT&amp;T &lt;3 &#39;quotes&#39; &quot;here&quot;")
	want := `AT&T <3 'quotes' "here"`
	if got != want {
		t.Errorf("got %q, want %q", got, want)
	}
}

// Escaped markup in the source must stay as characters, not be re-stripped as a tag.
func TestToTextKeepsEscapedMarkup(t *testing.T) {
	got := ToText("Use &lt;div&gt; for blocks")
	if got != "Use <div> for blocks" {
		t.Errorf("got %q", got)
	}
}

func TestToTextBlockBreaks(t *testing.T) {
	got := ToText("<p>one</p><p>two</p><p>three</p>")
	// Paragraphs must be separated rather than run together; a closing and an opening tag meeting
	// produce two breaks, which the blank-line pass keeps as one separator.
	if strings.Count(got, newline) < 2 {
		t.Errorf("paragraphs ran together: %q", got)
	}
	if !strings.Contains(got, "one") || !strings.Contains(got, "three") {
		t.Errorf("content lost: %q", got)
	}
}

// A feed that already ships clean text must come back unchanged apart from trimming.
func TestToTextLeavesPlainTextAlone(t *testing.T) {
	const plain = "A summary with no markup at all."
	if got := ToText(plain); got != plain {
		t.Errorf("got %q, want %q", got, plain)
	}
}

func TestToTextDropsScriptAndStyle(t *testing.T) {
	got := ToText(`<p>keep</p><script>alert("drop")</script><style>.x{}</style>`)
	if contains(got, "alert") || contains(got, ".x{}") {
		t.Errorf("script or style leaked: %q", got)
	}
	if !contains(got, "keep") {
		t.Errorf("content lost: %q", got)
	}
}

func TestIsHTML(t *testing.T) {
	if !IsHTML("<p>x</p>") {
		t.Error("markup should be detected")
	}
	if !IsHTML("escaped &lt;b&gt;") {
		t.Error("escaped markup should be detected")
	}
	if IsHTML("plain text") {
		t.Error("plain text misdetected as markup")
	}
}

func contains(haystack, needle string) bool {
	return len(needle) == 0 || indexOf(haystack, needle) >= 0
}

func indexOf(haystack, needle string) int {
	for i := 0; i+len(needle) <= len(haystack); i++ {
		if haystack[i:i+len(needle)] == needle {
			return i
		}
	}
	return -1
}

// newline keeps the separator assertions readable; embedding a raw line break in a string
// literal is what broke this file twice.
const newline = "\n"
