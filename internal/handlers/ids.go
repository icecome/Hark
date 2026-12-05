package handlers

import (
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/hark/hark/internal/snowflake"
	"github.com/hark/hark/internal/store"
)

// newID returns an id for a new row.
//
// Snowflake-shaped: the client validates every id with `isBizId`, which accepts only a 13-to-19
// digit decimal string and unpacks a timestamp from its high bits. A hex id fails, and any entity
// carrying it is treated as missing.
//
// Sequential-looking ids are fine here — the timestamp prefix makes them non-enumerable in
// practice, and the admin surface is behind a login anyway.
func newID() string {
	return snowflake.NextID()
}

// deriveHandle turns an address into a handle the client can display.
//
// The handle column is unique. This function only derives the base form; a caller that inserts a
// row must go through uniqueHandle, or two addresses sharing a local part collide on insert and
// the account creation fails with a constraint error.
func deriveHandle(email string) string {
	local := email
	if at := strings.IndexByte(email, '@'); at > 0 {
		local = email[:at]
	}
	cleaned := strings.Map(func(r rune) rune {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9', r == '.', r == '_', r == '-':
			return r
		case r >= 'A' && r <= 'Z':
			return r + ('a' - 'A')
		default:
			return -1
		}
	}, local)
	cleaned = strings.Trim(cleaned, "._-")
	if cleaned == "" {
		cleaned = "user"
	}
	if len(cleaned) > 40 {
		cleaned = cleaned[:40]
	}
	return cleaned
}

// uniqueHandle returns a handle that no other account is using.
//
// Two addresses that differ only after the "@" — icecome@qq.com and icecome@gmail.com — derive the
// same base handle, and the column is unique. The earlier code inserted the base form and let the
// database reject it, which surfaced as "Could not create the account" with no explanation while
// the real cause sat in the server log as a constraint error.
//
// The suffix is a counter, not a random string: a reader sees this handle next to their address,
// so "icecome2" is legible and stable in a way "icecome-a7f3" is not.
func uniqueHandle(st *store.Store, email, exceptUserID string) (string, error) {
	base := deriveHandle(email)
	candidate := base
	for n := 2; n <= 100; n++ {
		taken, err := st.HandleTaken(candidate, exceptUserID)
		if err != nil {
			return "", err
		}
		if !taken {
			return candidate, nil
		}
		// The column is 60 wide and the base is capped at 40, so the suffix always fits.
		candidate = fmt.Sprintf("%s%d", base, n)
	}
	return "", fmt.Errorf("no free handle derived from %q", email)
}

// Account field limits. They mirror the column widths in models.User; SQLite does not enforce a
// `size:` tag, so without these a 300-character name is stored and read back as if it were valid.
const (
	maxNameLen   = 120
	maxHandleLen = 60
	maxEmailLen  = 255
)

// validHandle reports whether a handle is one the client can render next to an address.
//
// The same character set deriveHandle produces, applied to what a person typed: a handle with a
// space or a CJK character is not a display bug, it is a value the sidebar cannot lay out and the
// unique index treats as a different account from the one it looks like.
func validHandle(handle string) bool {
	if handle == "" || len(handle) > maxHandleLen {
		return false
	}
	for _, r := range handle {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9', r == '.', r == '_', r == '-':
		default:
			return false
		}
	}
	return true
}

// validateName reports whether a display name fits the column.
func validateName(name string) error {
	if utf8.RuneCountInString(name) > maxNameLen {
		return fmt.Errorf("the name must be at most %d characters", maxNameLen)
	}
	return nil
}

// validateEmail checks the shape and the width of an address.
func validateEmail(email string) error {
	if !strings.Contains(email, "@") {
		return fmt.Errorf("Enter a valid email address")
	}
	if len(email) > maxEmailLen {
		return fmt.Errorf("the address must be at most %d characters", maxEmailLen)
	}
	return nil
}

// validateHandle returns the error a caller should show when a handle is unusable.
func validateHandle(handle string) error {
	if !validHandle(handle) {
		return fmt.Errorf("the handle may only contain a-z, 0-9, dot, underscore and hyphen, up to %d characters", maxHandleLen)
	}
	return nil
}
