// Package store wraps the queries the handlers need, so handlers stay about HTTP.
package store

import (
	"errors"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"

	"github.com/hark/hark/internal/auth"
	"github.com/hark/hark/internal/models"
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
		return nil, nil, auth.ErrInvalidToken
	}
	if err != nil {
		return nil, nil, err
	}
	now := time.Now().UTC()
	if tok.UsedAt != nil || now.After(tok.ExpiresAt) {
		return nil, nil, auth.ErrInvalidToken
	}

	user, err := s.UserByID(tok.UserID)
	if err != nil || user.Disabled {
		return nil, nil, auth.ErrInvalidToken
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
		return nil, nil, auth.ErrInvalidToken
	}
	if err != nil {
		return nil, nil, err
	}
	if tok.UsedAt != nil || time.Now().UTC().After(tok.ExpiresAt) {
		return nil, nil, auth.ErrInvalidToken
	}
	user, err := s.UserByID(tok.UserID)
	if err != nil || user.Disabled {
		return nil, nil, auth.ErrInvalidToken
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
