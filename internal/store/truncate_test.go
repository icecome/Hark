package store

import (
	"testing"
	"unicode/utf8"
)

// TestTruncateKeepsRunesWhole pins the byte limit without the broken characters.
//
// The old implementation was `s[:n]`, which on this input returns 12 bytes plus the first byte of a
// three-byte rune: valid Go, invalid UTF-8, and stored as U+FFFD by the time it reaches a client.
func TestTruncateKeepsRunesWhole(t *testing.T) {
	cases := []struct {
		name string
		in   string
		n    int
		want string
	}{
		{"ascii fits", "Mozilla/5.0", 64, "Mozilla/5.0"},
		{"cuts between runes", "错误信息：无法解析该订阅源", 13, "错误信息"},
		{"cuts inside a rune", "错误信息", 4, "错"},
		{"nothing fits", "错误", 1, ""},
	}
	for _, tc := range cases {
		got := truncate(tc.in, tc.n)
		if got != tc.want {
			t.Fatalf("%s: truncate(%q, %d) = %q, want %q", tc.name, tc.in, tc.n, got, tc.want)
		}
		if !utf8.ValidString(got) {
			t.Fatalf("%s: %q is not valid UTF-8", tc.name, got)
		}
	}
}
