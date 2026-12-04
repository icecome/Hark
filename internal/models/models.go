// Package models holds the tables.
//
// Two groups, and the split matters: everything the reader owns (subscriptions, read marks,
// stars, lists, settings) carries a user id, while feeds and entries are shared. A feed fetched
// once serves every user subscribed to it, which is what keeps the scheduler cheap when several
// people follow the same site (see PLAN-cloud-client.md §7.4).
package models

import "time"

// DefaultAdminEmail is the placeholder the first-boot account is created with. Until it is
// replaced, the account cannot be used for anything but finishing onboarding.
const DefaultAdminEmail = "admin@example.com"

// Role mirrors the TTRSS model: an administrator manages users, everyone else reads.
type Role string

const (
	RoleAdmin Role = "admin"
	RoleUser  Role = "user"
)

// TokenPurpose names what a one-time token is for. One table backs all three flows so the
// user-facing behaviour can be added later without a migration.
type TokenPurpose string

const (
	PurposeSetup     TokenPurpose = "setup"
	PurposeVerify    TokenPurpose = "verify_email"
	PurposeResetPass TokenPurpose = "reset_password"
)

// User is an account.
//
// PasswordHash is empty for the account created on first boot: it can only be signed into with
// the one-time setup token, so there is no default password to guess. EmailVerifiedAt stays nil
// until SMTP is configured (M8); the column exists from the start so enabling verification later
// needs no schema change.
type User struct {
	ID              string     `gorm:"primaryKey;size:32"`
	Email           string     `gorm:"uniqueIndex;size:255;not null"`
	EmailVerifiedAt *time.Time `gorm:"index"`
	PasswordHash    string     `gorm:"size:255"`
	Name            string     `gorm:"size:120"`
	Handle          string     `gorm:"size:60;uniqueIndex"`
	Role            Role       `gorm:"size:16;not null;default:user;index"`
	Disabled        bool       `gorm:"not null;default:false;index"`
	CreatedAt       time.Time
	UpdatedAt       time.Time
}

// AuthToken is a single-use credential: the first-run setup token, an email-verification link and
// a password-reset link share the shape. Only the hash is stored; the plaintext leaves the process
// once, through the log or an email.
type AuthToken struct {
	TokenHash string       `gorm:"primaryKey;size:64"`
	UserID    string       `gorm:"size:32;not null;index"`
	Purpose   TokenPurpose `gorm:"size:24;not null;index"`
	// Payload carries flow-specific state, such as the address awaiting confirmation. It stays a
	// plain string so the table does not grow a column per flow.
	Payload   string    `gorm:"type:text"`
	ExpiresAt time.Time `gorm:"not null;index"`
	UsedAt    *time.Time
	CreatedAt time.Time
}

// Session is a login cookie.
type Session struct {
	TokenHash string    `gorm:"primaryKey;size:64"`
	UserID    string    `gorm:"size:32;not null;index"`
	UserAgent string    `gorm:"size:255"`
	IP        string    `gorm:"size:64"`
	ExpiresAt time.Time `gorm:"not null;index"`
	CreatedAt time.Time

	// PublicID names this session to scripts that must switch between several logins.
	//
	// It is not a credential: a holder can ask which account the session belongs to and can ask
	// to switch to it, and nothing else. That is why it may be read by JavaScript through a
	// non-HttpOnly cookie, while TokenHash never leaves the process. Empty on rows written before
	// the column existed; BackfillSessionPublicIDs fills those in at start-up.
	PublicID string `gorm:"size:32;index" json:"-"`
}

// Feed is a subscription target, shared across users.
//
// ETag and LastModified turn every later poll into a conditional request: an unchanged feed
// answers 304 and costs no parsing.
type Feed struct {
	ID          string `gorm:"primaryKey;size:32"`
	URL         string `gorm:"uniqueIndex;size:2048;not null"`
	Title       string `gorm:"size:255"`
	SiteURL     string `gorm:"size:2048"`
	Description string `gorm:"type:text"`
	Image       string `gorm:"size:2048"`
	Language    string `gorm:"size:32"`
	// Explicit column names: GORM would derive `e_tag` from ETag, and every query here writes
	// `etag`, which fails at runtime rather than at compile time. SQLite has no column renames,
	// so pinning the names now keeps later migrations honest.
	ETag          string `gorm:"column:etag;size:255"`
	LastModified  string `gorm:"column:last_modified;size:128"`
	LastFetchedAt *time.Time
	LastSuccessAt *time.Time
	ErrorAt       *time.Time
	ErrorMessage  string `gorm:"type:text"`
	// FailCount drives exponential backoff; NextRetryAt is when the scheduler may try again.
	FailCount   int        `gorm:"not null;default:0"`
	NextRetryAt *time.Time `gorm:"index"`

	// The three fields below track icon probing. They are separate from Image because "no icon"
	// has three different meanings that a single empty string cannot express: never looked, looked
	// and the site has none, looked and it failed. Only the last is worth retrying.
	//
	// IconStatus is "" (never probed), "ok", "missing" or "failed".
	IconStatus string `gorm:"size:16;not null;default:''"`
	// IconCheckedAt is when the last probe finished, used to decide when a "missing" may be
	// re-checked.
	IconCheckedAt *time.Time
	// IconFailCount drives icon backoff. It is deliberately not FailCount: a feed can poll fine
	// while its icon keeps failing, and sharing one counter would push the feed's own retry out.
	IconFailCount int `gorm:"not null;default:0"`

	CreatedAt time.Time
	UpdatedAt time.Time
}

// Icon probe outcomes. Stored in Feed.IconStatus.
const (
	IconStatusOK      = "ok"
	IconStatusMissing = "missing"
	IconStatusFailed  = "failed"
)

// Subscription links a user to a shared feed and holds the per-user presentation choices.
type Subscription struct {
	ID     string `gorm:"primaryKey;size:32"`
	UserID string `gorm:"size:32;not null;uniqueIndex:idx_sub_user_feed"`
	FeedID string `gorm:"size:32;not null;uniqueIndex:idx_sub_user_feed;index"`
	// View is the view tab this subscription is filed under, matching Folo's own set: 0 articles,
	// 1 social, 2 picture, 3 video. There is no podcast value; the four tabs are what the sidebar
	// navigates and what the client's `<select>` can produce, so a fifth would be a stored value no
	// surface reaches.
	View             int    `gorm:"not null;default:0"`
	Category         string `gorm:"size:120;index"`
	Title            string `gorm:"size:255"`
	IsPrivate        bool   `gorm:"not null;default:false"`
	HideFromTimeline bool   `gorm:"not null;default:false"`
	CreatedAt        time.Time
	UpdatedAt        time.Time
}

// Entry is one article, shared across the users subscribed to its feed.
type Entry struct {
	ID string `gorm:"primaryKey;size:64"`
	// FeedID is part of the dedup index as well as the timeline index: the same GUID in two feeds
	// stays two rows, so one site's full feed and its category feed do not collapse into one.
	FeedID string `gorm:"size:32;not null;index:idx_entry_feed_pub,priority:1;uniqueIndex:idx_entry_feed_guid,priority:1"`
	// GUID is the feed's own identifier, falling back to the URL in the fetcher.
	GUID  string `gorm:"size:512;not null;uniqueIndex:idx_entry_feed_guid,priority:2;index"`
	URL   string `gorm:"size:2048"`
	Title string `gorm:"size:512"`
	// Content is what the feed shipped; ReadabilityContent is the extracted full text, added later.
	Content            string `gorm:"type:text"`
	ReadabilityContent string `gorm:"type:text"`
	Description        string `gorm:"type:text"`
	Author             string `gorm:"size:255"`
	// Media and Categories hold JSON arrays, mirroring Folo's model.
	Media       string    `gorm:"type:text"`
	Categories  string    `gorm:"type:text"`
	Language    string    `gorm:"size:32"`
	PublishedAt time.Time `gorm:"not null;index:idx_entry_feed_pub,priority:2"`
	InsertedAt  time.Time `gorm:"index"`
}

// EntryRead records that a user read an entry. Kept apart from Entry so a shared article can be
// read by one user and unread for another.
type EntryRead struct {
	UserID  string    `gorm:"primaryKey;size:32"`
	EntryID string    `gorm:"primaryKey;size:64;index"`
	ReadAt  time.Time `gorm:"not null;index"`
}

// Collection is a starred entry.
type Collection struct {
	UserID    string    `gorm:"primaryKey;size:32"`
	EntryID   string    `gorm:"primaryKey;size:64;index"`
	CreatedAt time.Time `gorm:"not null"`
}

// List is a user-made grouping of feeds, separate from the category a subscription carries.
type List struct {
	ID          string `gorm:"primaryKey;size:32"`
	UserID      string `gorm:"size:32;not null;index"`
	Name        string `gorm:"size:120;not null"`
	Description string `gorm:"type:text"`
	View        int    `gorm:"not null;default:0"`
	CreatedAt   time.Time
	UpdatedAt   time.Time
}

// ListFeed is one feed inside a list.
type ListFeed struct {
	ListID    string    `gorm:"primaryKey;size:32"`
	FeedID    string    `gorm:"primaryKey;size:32;index"`
	CreatedAt time.Time `gorm:"not null"`
}

// Category is a folder a subscription can be filed under, per view.
type Category struct {
	ID     string `gorm:"primaryKey;size:32"`
	UserID string `gorm:"size:32;not null;index"`
	Name   string `gorm:"size:120;not null"`
	View   int    `gorm:"not null;default:0"`
}

// Setting stores one settings tab as JSON, matching Folo's per-tab sync.
type Setting struct {
	UserID    string    `gorm:"primaryKey;size:32"`
	Tab       string    `gorm:"primaryKey;size:32"`
	Payload   string    `gorm:"type:text"`
	UpdatedAt time.Time `gorm:"not null"`
}

// AllModels is what AutoMigrate takes. Order follows dependency, not importance.
func AllModels() []any {
	return []any{
		&User{},
		&AuthToken{},
		&Session{},
		&Feed{},
		&Subscription{},
		&Entry{},
		&EntryRead{},
		&Collection{},
		&List{},
		&ListFeed{},
		&Category{},
		&Setting{},
	}
}
