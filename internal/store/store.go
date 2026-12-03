// Package store wraps the queries the handlers need, so handlers stay about HTTP.
package store

import (
	"errors"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"

	"github.com/riven/riven/internal/auth"
	"github.com/riven/riven/internal/models"
	"github.com/riven/riven/internal/snowflake"
)

// ErrNotFound is returned when a lookup misses.
var ErrNotFound = errors.New("not found")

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
func (s *Store) CreateToken(userID string, purpose models.TokenPurpose, payload, tokenHash string, ttl time.Duration) error {
	now := time.Now().UTC()
	return s.db.Create(&models.AuthToken{
		TokenHash: tokenHash,
		UserID:    userID,
		Purpose:   purpose,
		Payload:   payload,
		ExpiresAt: now.Add(ttl),
		CreatedAt: now,
	}).Error
}

// ConsumeToken marks a token used and returns it, or ErrNotFound when it is unknown, expired or
// already spent. Callers cannot tell those apart on purpose.
func (s *Store) ConsumeToken(tokenHash string, purpose models.TokenPurpose) (*models.AuthToken, error) {
	var tok models.AuthToken
	err := s.db.Where("token_hash = ? AND purpose = ?", tokenHash, purpose).First(&tok).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, auth.ErrInvalidToken
	}
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	if tok.UsedAt != nil || now.After(tok.ExpiresAt) {
		return nil, auth.ErrInvalidToken
	}
	tok.UsedAt = &now
	if err := s.db.Save(&tok).Error; err != nil {
		return nil, err
	}
	return &tok, nil
}

// InvalidateTokens drops the unused tokens of one purpose for a user, so a reissued setup token
// does not leave the previous one alive.
func (s *Store) InvalidateTokens(userID string, purpose models.TokenPurpose) error {
	return s.db.Model(&models.AuthToken{}).
		Where("user_id = ? AND purpose = ? AND used_at IS NULL", userID, purpose).
		Delete(&models.AuthToken{}).Error
}

// ------------------------------------------------------------------ sessions

// CreateSession stores a session row for a hashed cookie token.
//
// The row is named here rather than by the caller so every path that mints a login — sign-in,
// switching, adding another account — produces an entry the switcher can address.
func (s *Store) CreateSession(userID, tokenHash, userAgent, ip string, ttl time.Duration) error {
	return s.CreateSessionWithPublicID(userID, tokenHash, snowflake.NextID(), userAgent, ip, ttl)
}

// CreateSessionWithPublicID stores a session row the caller has already named.
//
// The public id travels alongside the hash all the way to the answer, so the browser can add the
// row to its switcher without a second query.
func (s *Store) CreateSessionWithPublicID(userID, tokenHash, publicID, userAgent, ip string, ttl time.Duration) error {
	now := time.Now().UTC()
	return s.db.Create(&models.Session{
		TokenHash: tokenHash,
		UserID:    userID,
		UserAgent: truncate(userAgent, 255),
		IP:        truncate(ip, 64),
		ExpiresAt: now.Add(ttl),
		CreatedAt: now,
		PublicID:  publicID,
	}).Error
}

// SessionByPublicID resolves a switcher entry to its row and account.
//
// An expired row is dropped on the way out, the same way SessionUser does it, so a switcher that
// asks about a dead entry converges on "gone" rather than "still there but unusable".
func (s *Store) SessionByPublicID(publicID string) (*models.Session, *models.User, error) {
	var session models.Session
	err := s.db.Where("public_id = ?", publicID).First(&session).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil, ErrNotFound
	}
	if err != nil {
		return nil, nil, err
	}
	if time.Now().UTC().After(session.ExpiresAt) {
		// Not deleted: the switcher asks about every id it holds, including lapsed ones, and a
		// lookup that erased its own subject would report "gone" for a row it is supposed to mark
		// expired. PurgeExpired owns deletion.
		return &session, nil, ErrNotFound
	}
	user, err := s.UserByID(session.UserID)
	if err != nil {
		return nil, nil, err
	}
	if user.Disabled {
		return nil, nil, ErrNotFound
	}
	return &session, user, nil
}

// SessionPublicIDByTokenHash names the session behind a cookie token, or reports that the token
// is not one of ours.
func (s *Store) SessionPublicIDByTokenHash(tokenHash string) (string, error) {
	var session models.Session
	err := s.db.Select("public_id").Where("token_hash = ?", tokenHash).First(&session).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	return session.PublicID, nil
}

// SessionPublicIDAndExpiry names the session behind a cookie token without touching it.
//
// The switcher's own-entry lookup goes through here rather than SessionByPublicID: that one drops
// an expired row as a side effect of being asked, which would erase the very entry the reader is
// looking at. Expiry is reported, not acted on.
func (s *Store) SessionPublicIDAndExpiry(tokenHash string) (publicID string, expired bool, err error) {
	var session models.Session
	err = s.db.Select("public_id", "expires_at").Where("token_hash = ?", tokenHash).First(&session).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return "", false, ErrNotFound
	}
	if err != nil {
		return "", false, err
	}
	return session.PublicID, time.Now().UTC().After(session.ExpiresAt), nil
}

// DeleteSessionByPublicID removes one switcher entry. Idempotent: deleting a row that is already
// gone is not an error, because the switcher may be tidying a session the server has since dropped.
func (s *Store) DeleteSessionByPublicID(publicID string) error {
	return s.db.Where("public_id = ?", publicID).Delete(&models.Session{}).Error
}

// CountUserSessions reports how many logins an account currently holds, which is what the switcher
// limit counts.
func (s *Store) CountUserSessions(userID string) (int64, error) {
	var n int64
	err := s.db.Model(&models.Session{}).Where("user_id = ?", userID).Count(&n).Error
	return n, err
}

// BackfillSessionPublicIDs names the sessions written before the column existed.
//
// Without it those rows are invisible to the switcher — the reader would appear signed in with no
// entry in the list. It runs once at start-up and returns how many rows it named.
func (s *Store) BackfillSessionPublicIDs(newID func() string) (int, error) {
	var rows []models.Session
	if err := s.db.Where("public_id = '' OR public_id IS NULL").Find(&rows).Error; err != nil {
		return 0, err
	}
	for i := range rows {
		if err := s.db.Model(&models.Session{}).
			Where("token_hash = ?", rows[i].TokenHash).
			Update("public_id", newID()).Error; err != nil {
			return i, err
		}
	}
	return len(rows), nil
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
		// so deleting turned the first request after expiry into the moment the row vanished —
		// which left the switcher unable to name the login it was about to offer a re-login for.
		// PurgeExpired already clears dead rows hourly; resolution only reports "not signed in".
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

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
