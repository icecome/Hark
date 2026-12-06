package auth

import (
	"regexp"
	"testing"
)

// TestNewAccountKeyShape pins the alphabet the account id is allowed to use.
//
// The value is shown in the account pane and read back by hand, so a change of case or an
// unexpected character is a visible defect rather than an internal detail. The rejection sampling
// in NewAccountKey also has a loop that must terminate, and this is what notices if it stops.
func TestNewAccountKeyShape(t *testing.T) {
	re := regexp.MustCompile(`^[0-9a-z]{16}$`)
	seen := map[string]bool{}
	for i := 0; i < 2000; i++ {
		k, err := NewAccountKey()
		if err != nil {
			t.Fatalf("mint: %v", err)
		}
		if !re.MatchString(k) {
			t.Fatalf("key %q does not match the shape", k)
		}
		if seen[k] {
			t.Fatalf("duplicate key %q after %d draws", k, i)
		}
		seen[k] = true
	}
}
