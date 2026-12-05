// Package store wraps the queries the handlers need, so handlers stay about HTTP.
package store

import (
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/hark/hark/internal/models"
	"github.com/hark/hark/internal/snowflake"
)

// ErrNotFound is returned when a lookup misses.
var ErrNotFound = errors.New("not found")

// ErrTokenRejected covers expired, used and unknown one-time tokens alike.
//
// It lives here rather than in `auth` so the persistence layer does not import the credential
// package: that edge ran backwards in the layer diagram, and it is why this package could not be
// tested without pulling the whole credential surface in with it.
var ErrTokenRejected = errors.New("token is invalid or expired")

// Store is the persistence layer.
type Store struct {
	db *gorm.DB
}

// New wraps a gorm handle.
func New(db *gorm.DB) *Store {
	return &Store{db: db}
}

// DB exposes the handle for the few places that need a query builder directly.
func (s *Store) DB() *gorm.DB {
	return s.db
}

// ------------------------------------------------------------------ users

// CountUsers reports how many accounts exist. First boot keys off this being zero.
func (s *Store) CountUsers() (int64, error) {
	var n int64
	err := s.db.Model(&models.User{}).Count(&n).Error
	return n, err
}

// UserByEmail looks an account up by address, case-insensitively.
func (s *Store) UserByEmail(email string) (*models.User, error) {
	var user models.User
	err := s.db.Where("LOWER(email) = ?", strings.ToLower(strings.TrimSpace(email))).First(&user).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &user, nil
}

// UserByID looks an account up by id.
func (s *Store) UserByID(id string) (*models.User, error) {
	var user models.User
	err := s.db.First(&user, "id = ?", id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &user, nil
}

// CreateUser inserts an account.
func (s *Store) CreateUser(user *models.User) error {
	return s.db.Create(user).Error
}

// SaveUser writes every column of an account.
func (s *Store) SaveUser(user *models.User) error {
	user.UpdatedAt = time.Now().UTC()
	return s.db.Save(user).Error
}

// ListUsers returns every account, administrators first.
func (s *Store) ListUsers() ([]models.User, error) {
	var users []models.User
	err := s.db.Order("role ASC, created_at ASC").Find(&users).Error
	return users, err
}

// HandleTaken reports whether another account already uses the handle.
//
// The column is unique, so a caller that derives a handle from an address has to check it before
// inserting: two addresses that differ only after the "@" produce the same local part, and the
// insert fails with a constraint error that reads like an unrelated database fault.
func (s *Store) HandleTaken(handle, exceptUserID string) (bool, error) {
	q := s.db.Model(&models.User{}).Where("LOWER(handle) = ?", strings.ToLower(strings.TrimSpace(handle)))
	if exceptUserID != "" {
		q = q.Where("id <> ?", exceptUserID)
	}
	var n int64
	if err := q.Count(&n).Error; err != nil {
		return false, err
	}
	return n > 0, nil
}

// EmailTaken reports whether another account already uses the address.
func (s *Store) EmailTaken(email, exceptUserID string) (bool, error) {
	q := s.db.Model(&models.User{}).Where("LOWER(email) = ?", strings.ToLower(strings.TrimSpace(email)))
	if exceptUserID != "" {
		q = q.Where("id <> ?", exceptUserID)
	}
	var n int64
	if err := q.Count(&n).Error; err != nil {
		return false, err
	}
	return n > 0, nil
}

// ------------------------------------------------------------------ auth tokens

// CreateToken stores a hashed one-time token.
func (s *Store) CreateToken(userID string, purpose models.TokenPurpose, tokenHash string, ttl time.Duration) error {
	now := time.Now().UTC()
	return s.db.Create(&models.AuthToken{
		TokenHash: tokenHash,
		UserID:    userID,
		Purpose:   purpose,
		ExpiresAt: now.Add(ttl),
		CreatedAt: now,
	}).Error
}

// InvalidateTokens drops the unused tokens of one purpose for a user, so a reissued setup token
// does not leave the previous one alive.
func (s *Store) InvalidateTokens(userID string, purpose models.TokenPurpose) error {
	return s.db.Model(&models.AuthToken{}).
		Where("user_id = ? AND purpose = ? AND used_at IS NULL", userID, purpose).
		Delete(&models.AuthToken{}).Error
}

// RedeemEnrolmentToken spends an enrolment token and returns its account.
//
// An enrolment token is not a sign-in credential. It proves "you were handed this out of band" and
// buys exactly one action: setting the address and password the account will use from then on. It
// is spent here, before the caller sees the account, so a second submission finds nothing.
//
// Both flows share it on purpose. The token minted at first boot enrols the placeholder account;
// a token an administrator issues later enrols a new account that was created without a password,
// or re-opens an account whose owner is locked out. Uniform redemption means one rule to reason
// about, and no path where a token can open a session without also setting a password.
func (s *Store) RedeemEnrolmentToken(tokenHash string) (*models.AuthToken, *models.User, error) {
	var tok models.AuthToken
	err := s.db.Where("token_hash = ? AND purpose = ?", tokenHash, models.PurposeSetup).First(&tok).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil, ErrTokenRejected
	}
	if err != nil {
		return nil, nil, err
	}
	now := time.Now().UTC()
	if tok.UsedAt != nil || now.After(tok.ExpiresAt) {
		return nil, nil, ErrTokenRejected
	}

	user, err := s.UserByID(tok.UserID)
	if err != nil || user.Disabled {
		return nil, nil, ErrTokenRejected
	}

	tok.UsedAt = &now
	if err := s.db.Save(&tok).Error; err != nil {
		return nil, nil, err
	}
	return &tok, user, nil
}

// PeekEnrolmentToken resolves a token without spending it.
//
// The enrolment handler has to answer two questions before it writes anything: is this token
// usable, and does the address the caller chose belong to somebody else? Redemption writes UsedAt,
// so asking it first would burn the credential on a request that goes on to fail.
func (s *Store) PeekEnrolmentToken(tokenHash string) (*models.AuthToken, *models.User, error) {
	var tok models.AuthToken
	err := s.db.Where("token_hash = ? AND purpose = ?", tokenHash, models.PurposeSetup).First(&tok).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil, ErrTokenRejected
	}
	if err != nil {
		return nil, nil, err
	}
	if tok.UsedAt != nil || time.Now().UTC().After(tok.ExpiresAt) {
		return nil, nil, ErrTokenRejected
	}
	user, err := s.UserByID(tok.UserID)
	if err != nil || user.Disabled {
		return nil, nil, ErrTokenRejected
	}
	return &tok, user, nil
}

// HasEnrolmentToken reports whether any enrolment token can still be redeemed.
//
// This is a page-level question, not an account-level one: the /setup form is reachable to anyone
// holding a token, and the page only needs to know whether such a token exists at all.
func (s *Store) HasEnrolmentToken() (bool, error) {
	var n int64
	err := s.db.Model(&models.AuthToken{}).
		Where("purpose = ? AND used_at IS NULL AND expires_at > ?", models.PurposeSetup, time.Now().UTC()).
		Count(&n).Error
	return n > 0, err
}

// CountPasswordAccounts reports how many enabled accounts can be signed into with a password.
func (s *Store) CountPasswordAccounts() (int64, error) {
	var n int64
	err := s.db.Model(&models.User{}).
		Where("disabled = ? AND password_hash <> ''", false).
		Count(&n).Error
	return n, err
}

// CountLoginableAdmins reports how many administrators could actually sign in, ignoring one id.
//
// The condition is the same one CountPasswordAccounts uses, plus the role. It is the guard behind
// every operation that could take the last administrator away — demoting, disabling or deleting
// one — and the id parameter is what lets the caller ask "would anybody be left after this?".
// An account with no password cannot sign in, so counting it would let the instance end up with an
// administrator row nobody can use.
func (s *Store) CountLoginableAdmins(excludingID string) (int64, error) {
	q := s.db.Model(&models.User{}).
		Where("role = ? AND disabled = ? AND password_hash <> ''", models.RoleAdmin, false)
	if excludingID != "" {
		q = q.Where("id <> ?", excludingID)
	}
	var n int64
	err := q.Count(&n).Error
	return n, err
}

// TouchLogin records that an account signed in successfully.
//
// A write on the login path is acceptable: signing in already writes a session row. The error is
// returned so the caller can log it, but it must not fail the sign-in — a stale "last seen" is not
// worth refusing a correct password over.
func (s *Store) TouchLogin(userID string) error {
	now := time.Now().UTC()
	return s.db.Model(&models.User{}).Where("id = ?", userID).
		UpdateColumn("last_login_at", now).Error
}

// DeleteUser removes an account and everything that belongs to it, in one transaction.
//
// What it does not touch is the point: feeds, entries and the source-icon cache are shared, and a
// feed this account followed may still have other subscribers. Only the rows keyed by user id go,
// which is exactly the list of tables that carry one.
//
// It returns the number of subscriptions dropped, because the caller shows it and because that
// number is the difference between "I deleted a reader" and "I deleted a reader who had 200 feeds".
func (s *Store) DeleteUser(userID string) (int64, error) {
	var removed int64
	err := s.db.Transaction(func(tx *gorm.DB) error {
		res := tx.Where("user_id = ?", userID).Delete(&models.Subscription{})
		if res.Error != nil {
			return fmt.Errorf("delete subscriptions: %w", res.Error)
		}
		removed = res.RowsAffected

		// Order follows dependency: nothing here is a parent of another, but keeping the
		// child-most tables first makes a partial failure leave the account still addressable.
		//
		// ListFeed is not in this list: it has no user_id, only list_id. A list's feeds go with the
		// list, one step below.
		for _, model := range []any{
			&models.EntryRead{},
			&models.Collection{},
			&models.Setting{},
			&models.Session{},
			&models.AuthToken{},
		} {
			if err := tx.Where("user_id = ?", userID).Delete(model).Error; err != nil {
				return fmt.Errorf("delete %T: %w", model, err)
			}
		}

		if err := tx.Where("list_id IN (SELECT id FROM lists WHERE user_id = ?)", userID).
			Delete(&models.ListFeed{}).Error; err != nil {
			return fmt.Errorf("delete list feeds: %w", err)
		}
		if err := tx.Where("user_id = ?", userID).Delete(&models.List{}).Error; err != nil {
			return fmt.Errorf("delete lists: %w", err)
		}

		if err := tx.Where("id = ?", userID).Delete(&models.User{}).Error; err != nil {
			return fmt.Errorf("delete account: %w", err)
		}
		return nil
	})
	if err != nil {
		return 0, err
	}
	return removed, nil
}

// EnrolmentPending reports whether the instance has never been initialised.
//
// The distinction matters. "A token is outstanding" is not the same as "this instance is not set
// up": an administrator who creates a reader account mints a token on an instance that is already
// running, and sending every signed-out visitor to /setup because of it would be wrong.
//
// The real question is whether anything can sign in at all. Zero password-capable accounts means
// the only way in is enrolment, so the sign-in form is the wrong page and /setup is the right one.
func (s *Store) EnrolmentPending() (bool, error) {
	accounts, err := s.CountPasswordAccounts()
	if err != nil {
		return false, err
	}
	return accounts == 0, nil
}

// ------------------------------------------------------------------ sessions

// CreateSession stores a session row.
//
// The row carries two names. TokenHash is what every request looks up and is derived from the
// cookie, so it never leaves the server. ID is a plain snowflake used by the security pane to name
// one login: revoking a session needs an identifier that is safe to put in a URL, and a hash of the
// credential is not.
func (s *Store) CreateSession(userID, tokenHash, userAgent, ip string, ttl time.Duration) error {
	now := time.Now().UTC()
	return s.db.Create(&models.Session{
		TokenHash: tokenHash,
		ID:        snowflake.NextID(),
		UserID:    userID,
		UserAgent: truncate(userAgent, 255),
		IP:        truncate(ip, 64),
		ExpiresAt: now.Add(ttl),
		CreatedAt: now,
	}).Error
}

// Read-state predicates.
//
// The same NOT EXISTS appears in the sidebar count, the list filter, the scope filter and the
// subscription cleanup. Written out each time it drifted: two copies used the alias e/s and the
// rest used the table name, so a change to the join had to be made in two shapes. These are the
// only two forms; a query that needs a third should add it here rather than paste the SQL again.
const (
	// UnreadEntries reads "this viewer has no read mark for the entry". The query must select from
	// entries without an alias.
	UnreadEntries = "NOT EXISTS (SELECT 1 FROM entry_reads r WHERE r.entry_id = entries.id AND r.user_id = ?)"
	// ReadEntries is its negation.
	ReadEntries = "EXISTS (SELECT 1 FROM entry_reads r WHERE r.entry_id = entries.id AND r.user_id = ?)"
	// UnreadOfSubscription is the joined form: entries aliased e, subscriptions aliased s.
	UnreadOfSubscription = "NOT EXISTS (SELECT 1 FROM entry_reads r WHERE r.entry_id = e.id AND r.user_id = s.user_id)"
)

// SetReadMarks writes or clears read marks for a set of entries, in chunks.
//
// "Mark this whole feed read" can hand this function every id in a source with thousands of
// articles, and SQLite caps the number of bound parameters in one statement: a single IN list fails
// with "too many SQL variables". Re-reading an entry the reader already finished is routine, so
// duplicates are dropped by the database rather than by a pre-check that would race with a
// concurrent mark.
//
// The affected row count is returned rather than the number of ids handed in: an id that was
// already read conflicts and inserts nothing, and reporting the attempt would claim work that did
// not happen.
func (s *Store) SetReadMarks(userID string, entryIDs []string, read bool) (int, error) {
	const chunk = 400
	total := 0
	for start := 0; start < len(entryIDs); start += chunk {
		end := start + chunk
		if end > len(entryIDs) {
			end = len(entryIDs)
		}
		part := entryIDs[start:end]

		err := s.db.Transaction(func(tx *gorm.DB) error {
			if !read {
				res := tx.Where("user_id = ? AND entry_id IN ?", userID, part).
					Delete(&models.EntryRead{})
				total += int(res.RowsAffected)
				return res.Error
			}
			now := time.Now().UTC()
			rows := make([]models.EntryRead, 0, len(part))
			for _, id := range part {
				rows = append(rows, models.EntryRead{UserID: userID, EntryID: id, ReadAt: now})
			}
			res := tx.Clauses(clause.OnConflict{DoNothing: true}).CreateInBatches(rows, chunk)
			total += int(res.RowsAffected)
			return res.Error
		})
		if err != nil {
			return total, err
		}
	}
	return total, nil
}

// SessionCounts reports how many live logins each account holds, keyed by account id.
//
// One grouped query rather than one per row: the account list is small, but a per-row query is the
// shape that stops being small.
func (s *Store) SessionCounts(now time.Time) (map[string]int, error) {
	var rows []struct {
		UserID string `gorm:"column:user_id"`
		N      int    `gorm:"column:n"`
	}
	err := s.db.Model(&models.Session{}).
		Select("user_id, COUNT(*) AS n").
		Where("expires_at > ?", now).
		Group("user_id").
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	out := make(map[string]int, len(rows))
	for _, r := range rows {
		out[r.UserID] = r.N
	}
	return out, nil
}

// ListSessions returns one account's live logins, newest first.
//
// Expired rows are filtered here rather than left to the hourly purge: the list is what a reader
// acts on, and offering to revoke a login that is already dead is noise.
func (s *Store) ListSessions(userID string) ([]models.Session, error) {
	var rows []models.Session
	err := s.db.
		Where("user_id = ? AND expires_at > ?", userID, time.Now().UTC()).
		Order("created_at DESC").
		Find(&rows).Error
	return rows, err
}

// DeleteSessionByID revokes one login, and only if it belongs to the caller.
//
// The user id is part of the WHERE clause on purpose: taking it from the URL alone would let any
// signed-in account sign any other account out.
func (s *Store) DeleteSessionByID(userID, sessionID string) (bool, error) {
	res := s.db.Where("user_id = ? AND id = ?", userID, sessionID).Delete(&models.Session{})
	if res.Error != nil {
		return false, res.Error
	}
	return res.RowsAffected > 0, nil
}

// DeleteOtherSessions revokes every login of an account except the one named by tokenHash.
//
// The current login is kept so the reader stays where they are; everything else goes, which is the
// action behind "sign out the other devices".
func (s *Store) DeleteOtherSessions(userID, keepTokenHash string) (int64, error) {
	res := s.db.Where("user_id = ? AND token_hash <> ?", userID, keepTokenHash).Delete(&models.Session{})
	if res.Error != nil {
		return 0, res.Error
	}
	return res.RowsAffected, nil
}

// SessionUser resolves a cookie token to its account, dropping the row when it has expired.
func (s *Store) SessionUser(tokenHash string) (*models.User, error) {
	var session models.Session
	err := s.db.Where("token_hash = ?", tokenHash).First(&session).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if time.Now().UTC().After(session.ExpiresAt) {
		// Deliberately not deleted here. This runs from the session middleware on *every* request,
		// so deleting would make the first request after expiry the moment the row vanished, which
		// turns a read path into a write. PurgeExpired clears dead rows hourly; resolution only
		// reports "not signed in".
		return nil, ErrNotFound
	}
	user, err := s.UserByID(session.UserID)
	if err != nil {
		return nil, err
	}
	if user.Disabled {
		return nil, ErrNotFound
	}
	return user, nil
}

// DeleteSession logs one cookie out.
func (s *Store) DeleteSession(tokenHash string) error {
	return s.db.Where("token_hash = ?", tokenHash).Delete(&models.Session{}).Error
}

// DeleteUserSessions logs a user out everywhere, used after a password change.
func (s *Store) DeleteUserSessions(userID string) error {
	return s.db.Where("user_id = ?", userID).Delete(&models.Session{}).Error
}

// PurgeExpired removes spent tokens and dead sessions. Called on start-up and hourly.
func (s *Store) PurgeExpired() error {
	now := time.Now().UTC()
	if err := s.db.Where("expires_at < ?", now).Delete(&models.Session{}).Error; err != nil {
		return fmt.Errorf("purge sessions: %w", err)
	}
	if err := s.db.Where("expires_at < ?", now).Delete(&models.AuthToken{}).Error; err != nil {
		return fmt.Errorf("purge tokens: %w", err)
	}
	return nil
}

// truncate cuts a string to at most n bytes without splitting a character.
//
// Slicing by byte is what a length limit asks for, but a multi-byte rune cut in half is stored as
// U+FFFD and shows up as a replacement character wherever the value is displayed — a user agent
// with a Chinese product name is enough to trigger it.
func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	cut := n
	for cut > 0 && !utf8.RuneStart(s[cut]) {
		cut--
	}
	return s[:cut]
}
