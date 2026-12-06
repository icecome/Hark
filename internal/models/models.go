// Package models holds the tables.
//
// Two groups, and the split matters: everything the reader owns (subscriptions, read marks,
// stars, lists, settings) carries a user id, while feeds and entries are shared. A feed fetched
// once serves every user subscribed to it, which is what keeps the scheduler cheap when several
// people follow the same site (one fetch serves every subscriber).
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
	PurposeSetup TokenPurpose = "setup"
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
	// AccountKey is the account's opaque identifier, minted once when the row is created and never
	// changed afterwards. It is not a login name and nothing looks an account up by it: the column
	// exists so an account has a stable handle to quote in logs and support, and so two accounts
	// sharing a display name stay distinguishable. `column:handle` keeps the original column name;
	// SQLite cannot rename a column, and the value is a drop-in replacement for the old one.
	AccountKey string `gorm:"column:handle;size:60;uniqueIndex"`
	Role       Role   `gorm:"size:16;not null;default:user;index"`
	Disabled   bool   `gorm:"not null;default:false;index"`
	// LastLoginAt is when a password sign-in last succeeded. Nil means "never signed in", which is
	// what an invited account looks like until the holder redeems the token. The member list needs
	// this to tell an invitation nobody accepted from an account in daily use; deriving it from
	// sessions would go blank as soon as those rows expire.
	LastLoginAt *time.Time `gorm:"index"`
	CreatedAt   time.Time
	UpdatedAt   time.Time
}

// AuthToken is a single-use credential: the first-run setup token, an email-verification link and
// a password-reset link share the shape. Only the hash is stored; the plaintext leaves the process
// once, through the log or an email.
type AuthToken struct {
	TokenHash string       `gorm:"primaryKey;size:64"`
	UserID    string       `gorm:"size:32;not null;index"`
	Purpose   TokenPurpose `gorm:"size:24;not null;index"`
	ExpiresAt time.Time    `gorm:"not null;index"`
	UsedAt    *time.Time
	CreatedAt time.Time
}

// Session is a login cookie.
//
// TokenHash stays the primary key: it is what every request looks up, and a row without a cookie
// is meaningless. ID is the handle for everything else — revoking one login from the security pane
// needs a name for the row that is not derived from the credential, because that name travels
// through a URL, the frontend state and (if anything ever logs it) the log.
type Session struct {
	TokenHash string `gorm:"primaryKey;size:64"`
	// ID is empty on rows written before this column existed; such a row can still authenticate
	// and still be revoked by "sign out everywhere", it just has no per-row handle.
	ID        string    `gorm:"size:32;uniqueIndex"`
	UserID    string    `gorm:"size:32;not null;index"`
	UserAgent string    `gorm:"size:255"`
	IP        string    `gorm:"size:64"`
	ExpiresAt time.Time `gorm:"not null;index"`
	CreatedAt time.Time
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

// SourceIcon is the icon of one publishing host, cached across every entry that points at it.
//
// An aggregator feed carries articles from a hundred different sites, and the subscription's own
// icon says nothing about any of them. Resolving each article's icon on render would mean a
// network request per row; this table makes it one lookup per host, shared by every feed.
//
// The row is keyed by host rather than by feed because the same site appears in several
// aggregators, and a site's mark does not change per feed.
type SourceIcon struct {
	Host string `gorm:"primaryKey;size:255"`
	// Image is the icon URL; empty until a probe succeeds.
	Image string `gorm:"size:2048"`
	// Status is "" (never probed), "ok", "missing" or "failed", matching Feed.IconStatus.
	Status    string `gorm:"size:16;not null;default:''"`
	FailCount int    `gorm:"not null;default:0"`
	CheckedAt *time.Time
	CreatedAt time.Time
	UpdatedAt time.Time
}

// Icon probe outcomes. Stored in Feed.IconStatus and SourceIcon.Status.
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
	// SourceHost is the host the article actually comes from, when it differs from the feed's own
	// site. An aggregator carries a hundred sites in one feed, so this is what lets a row show the
	// publisher's mark instead of repeating the aggregator on every line. Empty when the article
	// is on the feed's own site, which is the common case.
	SourceHost string `gorm:"size:255;index"`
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
	// View is the tab the list belongs to. The self-built frontend does not read it, but the
	// compatible surface emits it on every list, so dropping the column would change a contract
	// this repository does not own.
	View      int `gorm:"not null;default:0"`
	CreatedAt time.Time
	UpdatedAt time.Time
}

// ListFeed is one feed inside a list.
type ListFeed struct {
	ListID    string    `gorm:"primaryKey;size:32"`
	FeedID    string    `gorm:"primaryKey;size:32;index"`
	CreatedAt time.Time `gorm:"not null"`
}

// There is no categories table. A folder is the string on a subscription, and the list of folders
// is a GROUP BY over it: a second table would let the two disagree about which folders exist.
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
		&SourceIcon{},
		&Subscription{},
		&Entry{},
		&EntryRead{},
		&Collection{},
		&List{},
		&ListFeed{},
		&Setting{},
	}
}
