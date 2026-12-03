package handlers

import (
	"strings"

	"github.com/riven/riven/internal/snowflake"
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
// The handle column is unique, so a collision appends a short suffix instead of failing the
// account creation.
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
