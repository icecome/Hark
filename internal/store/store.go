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

// CreateSession stores a session row.
//
// Nothing names the row: the cookie hash is the only handle, and it is one-way. A second login for
// the same account is a second row, which is what the hourly purge exists to bound.
func (s *Store) CreateSession(userID, tokenHash, userAgent, ip string, ttl time.Duration) error {
	now := time.Now().UTC()
	return s.db.Create(&models.Session{
		TokenHash: tokenHash,
		UserID:    userID,
		UserAgent: truncate(userAgent, 255),
		IP:        truncate(ip, 64),
		ExpiresAt: now.Add(ttl),
		CreatedAt: now,
	}).Error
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

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
