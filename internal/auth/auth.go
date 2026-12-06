// Package auth holds the credential primitives: password hashing, one-time tokens and sessions.
//
// Everything is stored as a SHA-256 hash. A one-time token prints once (to the log or into an
// email) and is never recoverable from the database, so a leaked database does not hand over
// living credentials.
package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base32"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"

	"golang.org/x/crypto/bcrypt"
)

// ErrInvalidToken covers expired, used and unknown tokens alike: the caller only needs to know the
// attempt failed.
var ErrInvalidToken = errors.New("token is invalid or expired")

// ErrBadPassword is returned when the stored hash does not match.
var ErrBadPassword = errors.New("password does not match")

// ErrAccountNotEnrolled is returned when the account has no password at all.
//
// It is deliberately not ErrBadPassword. An account created without a password has never had one,
// so no password can be "incorrect", and answering "incorrect" sends its holder to reset a
// credential that does not exist. Callers that only care whether the attempt failed still treat
// any non-nil error the same way; the ones that can say something useful check for this.
var ErrAccountNotEnrolled = errors.New("account has no password")

// bcryptCost is 12: about 250ms on a modern core, high enough to make offline guessing expensive
// without a visible login delay beyond the first request.
const bcryptCost = 12

// dummyHash is a real bcrypt hash of a string nobody knows, used to spend the same time on an
// unknown address as on a known one.
//
// Without it the two answers differ by two orders of magnitude — the address that does not exist
// returns in about a millisecond, the one that does takes the full cost of bcrypt — and that gap
// is a working account enumerator even though both answers are the same 401.
var dummyHash = []byte("$2a$12$FpCoOiUmsWBYGDm201NYvuQtGSJxG65JPeHflBRppNGdAuev1XXYm")

// BurnPasswordCost performs one bcrypt comparison against a fixed hash.
//
// Call it on the path where there is no stored hash to compare against, so the time spent answering
// "no such account" matches the time spent answering "wrong password". The result is discarded.
func BurnPasswordCost(plain string) {
	_ = bcrypt.CompareHashAndPassword(dummyHash, []byte(plain))
}

// tokenEncoding is Crockford-free base32 without padding. The token is read off a log line and
// pasted into a form, so the alphabet avoids characters that are easy to confuse when retyped.
var tokenEncoding = base32.StdEncoding.WithPadding(base32.NoPadding)

// ValidatePassword reports whether a plaintext password is acceptable.
//
// Split out from HashPassword so a caller can reject a bad password before spending 250 ms of CPU
// on it — and, on the enrolment path, before spending the one-time token.
func ValidatePassword(plain string) error {
	if len(plain) < 8 {
		return fmt.Errorf("password must be at least 8 characters")
	}
	if len(plain) > 200 {
		return fmt.Errorf("password must be at most 200 characters")
	}
	return nil
}

// HashPassword returns a bcrypt hash.
func HashPassword(plain string) (string, error) {
	if err := ValidatePassword(plain); err != nil {
		return "", err
	}
	digest, err := bcrypt.GenerateFromPassword([]byte(plain), bcryptCost)
	if err != nil {
		return "", fmt.Errorf("hash password: %w", err)
	}
	return string(digest), nil
}

// CheckPassword compares a plaintext password with a stored hash.
//
// An empty hash means the account has no password yet — the account created on first boot, or one
// an administrator created to be handed over by token. The comparison fails rather than accepting
// anything, and it fails with ErrAccountNotEnrolled so the caller can tell "never had a password"
// apart from "wrong password" instead of reporting both as a credential mismatch.
func CheckPassword(storedHash, plain string) error {
	if storedHash == "" {
		return ErrAccountNotEnrolled
	}
	if err := bcrypt.CompareHashAndPassword([]byte(storedHash), []byte(plain)); err != nil {
		if errors.Is(err, bcrypt.ErrMismatchedHashAndPassword) {
			return ErrBadPassword
		}
		return fmt.Errorf("compare password: %w", err)
	}
	return nil
}

// accountKeyAlphabet is what an account id is made of: digits and lower-case letters. No vowels
// are removed and no case folding is involved — the value is read off a screen and typed back, and
// an alphabet with one case has nothing to get wrong.
const accountKeyAlphabet = "0123456789abcdefghijklmnopqrstuvwxyz"

// accountKeyLen is 16 characters of that alphabet, about 82 bits.
const accountKeyLen = 16

// NewAccountKey mints the opaque identifier an account carries for its whole life.
//
// 16 base36 characters, about 82 bits: wide enough that a collision is not something to plan
// around, short enough to read out or paste into a support message. It is deliberately not a UUID:
// there is no registry to interop with, and the dashed hex form is longer to say and easier to
// mistype.
//
// This is not a credential. Nothing authenticates with it and nothing looks an account up by it; it
// exists so an account keeps a stable name when its display name changes.
func NewAccountKey() (string, error) {
	out := make([]byte, 0, accountKeyLen)
	buf := make([]byte, 32)
	for len(out) < accountKeyLen {
		if _, err := rand.Read(buf); err != nil {
			return "", fmt.Errorf("read random: %w", err)
		}
		for _, b := range buf {
			// 252 is 36*7, so bytes below it are uniform over the alphabet. The top four are
			// dropped rather than taken modulo, which would make the first few letters likelier.
			if b >= 252 {
				continue
			}
			out = append(out, accountKeyAlphabet[b%36])
			if len(out) == accountKeyLen {
				break
			}
		}
	}
	return string(out), nil
}

// NewToken mints a one-time token and returns it together with the hash to store.
//
// 20 random bytes become 32 base32 characters, grouped in fours for legibility; the caller shows
// the plaintext once and keeps only the hash.
func NewToken() (plain string, hash string, err error) {
	raw := make([]byte, 20)
	if _, err := rand.Read(raw); err != nil {
		return "", "", fmt.Errorf("read random: %w", err)
	}
	encoded := tokenEncoding.EncodeToString(raw)

	var grouped strings.Builder
	for i, r := range encoded {
		if i > 0 && i%4 == 0 {
			grouped.WriteByte('-')
		}
		grouped.WriteRune(r)
	}
	plain = grouped.String()
	return plain, HashToken(plain), nil
}

// HashToken normalises and hashes a token so `abcd efgh` and `ABCD-EFGH` match the same row.
func HashToken(plain string) string {
	normalised := strings.ToUpper(strings.NewReplacer("-", "", " ", "").Replace(plain))
	sum := sha256.Sum256([]byte(normalised))
	return hex.EncodeToString(sum[:])
}

// SessionTTL reports how long a new session lasts.
func SessionTTL(days int) time.Duration {
	return time.Duration(days) * 24 * time.Hour
}

// NewSessionToken mints the opaque value stored in the cookie.
func NewSessionToken() (plain string, hash string, err error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", "", fmt.Errorf("read random: %w", err)
	}
	plain = hex.EncodeToString(raw)
	return plain, HashToken(plain), nil
}
