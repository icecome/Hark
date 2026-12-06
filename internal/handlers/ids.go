package handlers

import (
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/hark/hark/internal/auth"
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

// deriveName turns an address into the display name a new account starts with.
//
// Only used when the creator leaves the name blank: the address's local part is what the reader
// would have typed anyway, and an account with no name renders as its full address everywhere the
// name is shown. Deriving it once at creation — rather than on every read — means the name stays
// put when the address changes, which is what a person expects of a name they did not edit.
func deriveName(email string) string {
	local := email
	if at := strings.IndexByte(email, '@'); at > 0 {
		local = email[:at]
	}
	cleaned := strings.Map(func(r rune) rune {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9', r == '.', r == '_', r == '-':
			return r
		case r >= 'A' && r <= 'Z':
			return r
		default:
			return -1
		}
	}, local)
	cleaned = strings.Trim(cleaned, "._-")
	if cleaned == "" {
		cleaned = "user"
	}
	if len(cleaned) > maxNameLen {
		cleaned = cleaned[:maxNameLen]
	}
	return cleaned
}

// newAccountKey mints an identifier no other account is using.
//
// The column is unique, and the value is random, so a collision is astronomically unlikely — but
// "unlikely" is not "impossible", and the failure mode is a constraint error surfacing as an
// opaque 500 on account creation. Three attempts at 80 bits is a formality, not a strategy.
func newAccountKey(st *store.Store) (string, error) {
	for attempt := 0; attempt < 3; attempt++ {
		key, err := auth.NewAccountKey()
		if err != nil {
			return "", err
		}
		taken, err := st.AccountKeyTaken(key)
		if err != nil {
			return "", err
		}
		if !taken {
			return key, nil
		}
	}
	return "", fmt.Errorf("no free account key")
}

// Account field limits. They mirror the column widths in models.User; SQLite does not enforce a
// `size:` tag, so without these a 300-character name is stored and read back as if it were valid.
const (
	maxNameLen  = 120
	maxEmailLen = 255
)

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
