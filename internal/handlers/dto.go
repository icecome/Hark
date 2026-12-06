// Package handlers speaks the Folo client's HTTP contract.
//
// The renderer is Folo's, unmodified: this service implements the JSON that client already
// expects, so the contract is Folo-shaped by necessity rather than by preference.
//
// The desktop and web clients are built against @follow-app/client-sdk, so the JSON here has to
// match those types field for field. Two response envelopes appear and they are not
// interchangeable:
//
//	{ "code": 0, "data": ... }   StructuredSuccessResponse — most routes
//	{ "code": 0, ...fields }     PlainSuccessResponse      — get-session, settings, ai/chat/config
//
// Mixing them up shows up as a blank screen rather than a type error, because the client reads
// `.data` without checking.
package handlers

import (
	"encoding/json"
	"net/url"
	"strings"
	"time"

	"github.com/hark/hark/internal/models"
)

// iso renders a time the way Folo expects: RFC3339 with milliseconds.
func iso(t time.Time) string {
	return t.UTC().Format("2006-01-02T15:04:05.000Z")
}

// isoPtr renders a nullable timestamp.
func isoPtr(t *time.Time) any {
	if t == nil {
		return nil
	}
	return iso(*t)
}

// ------------------------------------------------------------------ session

// SessionUser mirrors AuthUser in the SDK. `role` is deliberately always "pro": the client uses it
// to decide which features to unlock, and this service has no paid tiers to unlock.
//
// `handle` keeps its name because the renderer reads it; the value is the account's minted id, not
// a login name. There is nothing to sign in with but an address and a password.
type SessionUser struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Email   string `json:"email"`
	Handle  string `json:"handle"`
	Image   any    `json:"image"`
	Role    string `json:"role"`
	Bio     any    `json:"bio"`
	Website any    `json:"website"`
}

// SessionPayload is PlainSuccessResponse: the fields sit next to `code`, not inside `data`.
type SessionPayload struct {
	Code                    int          `json:"code"`
	Session                 any          `json:"session"`
	User                    *SessionUser `json:"user"`
	Role                    string       `json:"role"`
	RoleEndAt               any          `json:"roleEndAt,omitempty"`
	FeedSubscriptionLimit   any          `json:"feedSubscriptionLimit"`
	RSSHubSubscriptionLimit any          `json:"rsshubSubscriptionLimit"`
}

// NewSessionPayload builds the signed-out or signed-in answer.
//
// The limits are null, which the client reads as "no ceiling" and stops it rendering an upgrade
// banner.
func NewSessionPayload(user *models.User, ttl time.Duration) SessionPayload {
	if user == nil {
		return SessionPayload{
			Code:                    0,
			Session:                 nil,
			User:                    nil,
			Role:                    "free",
			FeedSubscriptionLimit:   nil,
			RSSHubSubscriptionLimit: nil,
		}
	}
	return SessionPayload{
		Code: 0,
		Session: map[string]any{
			"id":        "session-" + user.ID,
			"userId":    user.ID,
			"expiresAt": iso(time.Now().UTC().Add(ttl)),
		},
		User: &SessionUser{
			ID:      user.ID,
			Name:    displayName(user),
			Email:   user.Email,
			Handle:  user.AccountKey,
			Image:   nil,
			Role:    "pro",
			Bio:     nil,
			Website: nil,
		},
		Role:                    "pro",
		FeedSubscriptionLimit:   nil,
		RSSHubSubscriptionLimit: nil,
	}
}

// displayName is what every list and the session payload show for an account.
//
// The account id is deliberately not in this chain: it is an opaque identifier, and showing it where
// a name belongs would make an account look unnamed rather than let it fall back to its address.
func displayName(user *models.User) string {
	if user.Name != "" {
		return user.Name
	}
	return user.Email
}

// ------------------------------------------------------------------ status

// PaymentPlan mirrors one entry of PAYMENT_PLAN_LIST. The client renders the plan page from it, so
// the shape has to stay complete even though this deployment takes no money.
type PaymentPlan struct {
	PlanID               string         `json:"planID"`
	Name                 string         `json:"name"`
	Tier                 int            `json:"tier"`
	PriceInDollars       float64        `json:"priceInDollars"`
	PriceInDollarsAnnual float64        `json:"priceInDollarsAnnual"`
	Role                 string         `json:"role"`
	Limit                map[string]any `json:"limit"`
	IsPopular            bool           `json:"isPopular,omitempty"`
	DiscountDescription  string         `json:"discountDescription,omitempty"`
	UpgradeButtonText    string         `json:"upgradeButtonText,omitempty"`
}

// AIShortcut mirrors one AI shortcut the composer offers.
type AIShortcut struct {
	Name           string   `json:"name"`
	DefaultPrompt  string   `json:"defaultPrompt"`
	DisplayTargets []string `json:"displayTargets"`
	ID             string   `json:"id"`
}

// StatusConfigs is the payload of /status/configs.
//
// PAYMENT_ENABLED is false and every limit is set far above any real use: the client then hides
// the upgrade path on its own and never blocks a subscription.
type StatusConfigs struct {
	AIChatEnabled          bool          `json:"AI_CHAT_ENABLED"`
	AIShortcuts            []AIShortcut  `json:"AI_SHORTCUTS"`
	Announcement           string        `json:"ANNOUNCEMENT"`
	ImportingTitle         string        `json:"IMPORTING_TITLE"`
	InvitationEnabled      bool          `json:"INVITATION_ENABLED"`
	InvitationIntervalDays int           `json:"INVITATION_INTERVAL_DAYS"`
	MaxActions             int           `json:"MAX_ACTIONS"`
	MaxInboxes             int           `json:"MAX_INBOXES"`
	MaxLists               int           `json:"MAX_LISTS"`
	MaxSubscriptions       int           `json:"MAX_SUBSCRIPTIONS"`
	MaxTrialUserFeedSub    int           `json:"MAX_TRIAL_USER_FEED_SUBSCRIPTION"`
	MaxTrialUserListSub    int           `json:"MAX_TRIAL_USER_LIST_SUBSCRIPTION"`
	MaxWebhooksPerAction   int           `json:"MAX_WEBHOOKS_PER_ACTION"`
	PaymentEnabled         bool          `json:"PAYMENT_ENABLED"`
	PaymentPlanList        []PaymentPlan `json:"PAYMENT_PLAN_LIST"`
}

// unlimited is large enough that no UI ever formats it as a real limit.
const unlimited = 1_000_000

// DefaultStatusConfigs is the single plan this deployment reports.
func DefaultStatusConfigs(aiChatEnabled bool) StatusConfigs {
	return StatusConfigs{
		AIChatEnabled:          aiChatEnabled,
		AIShortcuts:            []AIShortcut{},
		Announcement:           "",
		ImportingTitle:         "Hark",
		InvitationEnabled:      false,
		InvitationIntervalDays: 0,
		MaxActions:             unlimited,
		MaxInboxes:             unlimited,
		MaxLists:               unlimited,
		MaxSubscriptions:       unlimited,
		MaxTrialUserFeedSub:    unlimited,
		MaxTrialUserListSub:    unlimited,
		MaxWebhooksPerAction:   unlimited,
		PaymentEnabled:         false,
		PaymentPlanList: []PaymentPlan{
			{
				PlanID:               "hark-pro",
				Name:                 "Pro",
				Tier:                 1,
				PriceInDollars:       0,
				PriceInDollarsAnnual: 0,
				Role:                 "pro",
				IsPopular:            true,
				Limit: map[string]any{
					"MAX_ACTIONS":                      unlimited,
					"MAX_INBOXES":                      unlimited,
					"MAX_LISTS":                        unlimited,
					"MAX_SUBSCRIPTIONS":                unlimited,
					"AI_MODEL_SELECTION":               "high_performance",
					"PRIVATE_SUBSCRIPTION":             true,
					"MAX_RSSHUB_SUBSCRIPTIONS":         unlimited,
					"SECURE_IMAGE_PROXY":               true,
					"INTEGRATION_SUPPORTED":            true,
					"PRIORITY_SUPPORT":                 []string{"Email", "Discord"},
					"AI_CREDIT":                        unlimited,
					"MAX_AI_TASKS":                     unlimited,
					"MAX_AI_ENTRY_SUMMARY_PER_DAY":     unlimited,
					"MAX_AI_ENTRY_TRANSLATION_PER_DAY": unlimited,
					"MAX_AI_TEXT_TO_SPEECH_PER_DAY":    unlimited,
					"AI_BRING_YOUR_OWN_KEY":            true,
					"BOOSTS":                           "unlimited",
				},
			},
		},
	}
}

// ------------------------------------------------------------------ feeds

// FeedDTO mirrors FeedOpenApiSchema.
type FeedDTO struct {
	ID           string `json:"id"`
	Title        string `json:"title"`
	Description  string `json:"description"`
	Image        string `json:"image"`
	Type         string `json:"type"`
	URL          string `json:"url"`
	SiteURL      string `json:"siteUrl"`
	ErrorMessage string `json:"errorMessage,omitempty"`
	ErrorAt      any    `json:"errorAt"`
	Language     string `json:"language,omitempty"`
}

// NewFeedDTO maps a feed row.
func NewFeedDTO(f *models.Feed) FeedDTO {
	return FeedDTO{
		ID:           f.ID,
		Title:        f.Title,
		Description:  f.Description,
		Image:        proxyImageURL(f.Image),
		Type:         "feed",
		URL:          f.URL,
		SiteURL:      siteURLOf(f),
		ErrorMessage: f.ErrorMessage,
		ErrorAt:      isoPtr(f.ErrorAt),
		Language:     f.Language,
	}
}

// siteURLOf is the feed's site URL, falling back to its host.
//
// Not cosmetic: the client groups the sidebar by a label parsed from this URL's host, and a feed
// whose site URL is empty produces no label — so the subscription is silently absent from the
// sidebar even though it was fetched and its entries are in the list. Feeding rows written before
// the ingest path handled this need the same fallback here.
func siteURLOf(f *models.Feed) string {
	if f.SiteURL != "" {
		return f.SiteURL
	}
	parsed, err := url.Parse(f.URL)
	if err != nil || parsed.Host == "" {
		return ""
	}
	return parsed.Scheme + "://" + parsed.Host
}

// ------------------------------------------------------------------ subscription

// SubscriptionDTO mirrors SubscriptionWithFeed: the subscription fields plus the joined feed under
// `feeds` (plural — the client reads exactly that name).
type SubscriptionDTO struct {
	UserID           string   `json:"userId"`
	FeedID           string   `json:"feedId"`
	View             int      `json:"view"`
	Category         string   `json:"category"`
	Title            string   `json:"title"`
	CreatedAt        string   `json:"createdAt"`
	IsPrivate        bool     `json:"isPrivate"`
	HideFromTimeline bool     `json:"hideFromTimeline"`
	Feeds            *FeedDTO `json:"feeds"`
}

// NewSubscriptionDTO maps a subscription and its feed.
func NewSubscriptionDTO(s *models.Subscription, f *models.Feed) SubscriptionDTO {
	dto := SubscriptionDTO{
		UserID:           s.UserID,
		FeedID:           s.FeedID,
		View:             s.View,
		Category:         s.Category,
		Title:            s.Title,
		CreatedAt:        iso(s.CreatedAt),
		IsPrivate:        s.IsPrivate,
		HideFromTimeline: s.HideFromTimeline,
	}
	if f != nil {
		feed := NewFeedDTO(f)
		dto.Feeds = &feed
	}
	return dto
}

// ------------------------------------------------------------------ entry

// EntryDTO is the inner `entries` object of EntryWithFeed. `content` is omitted unless the request
// asked for it, matching the SDK's Omit<> on the way in.
type EntryDTO struct {
	ID          string  `json:"id"`
	GUID        string  `json:"guid"`
	Title       string  `json:"title"`
	URL         string  `json:"url"`
	Description string  `json:"description"`
	Content     *string `json:"content,omitempty"`
	Author      string  `json:"author"`
	Media       any     `json:"media"`
	Categories  any     `json:"categories"`
	Attachments any     `json:"attachments"`
	Language    string  `json:"language,omitempty"`
	PublishedAt string  `json:"publishedAt"`
	InsertedAt  string  `json:"insertedAt"`
}

// EntryWithFeedDTO mirrors EntryWithFeed: {read, view, from, feeds, entries, collections?}.
type EntryWithFeedDTO struct {
	Read        bool           `json:"read"`
	View        int            `json:"view"`
	From        []string       `json:"from"`
	Feeds       *FeedDTO       `json:"feeds"`
	Entries     EntryDTO       `json:"entries"`
	Collections *CollectionDTO `json:"collections,omitempty"`
}

// CollectionDTO marks a starred entry.
type CollectionDTO struct {
	CreatedAt string `json:"createdAt"`
}

// NewEntryWithFeedDTO maps an entry, its feed and the reader's state.
func NewEntryWithFeedDTO(e *models.Entry, f *models.Feed, read bool, view int, starred *time.Time, withContent bool) EntryWithFeedDTO {
	entry := EntryDTO{
		ID:          e.ID,
		GUID:        e.GUID,
		Title:       e.Title,
		URL:         e.URL,
		Description: e.Description,
		Author:      e.Author,
		Media:       jsonOrEmptyArray(e.Media),
		Categories:  jsonOrEmptyArray(e.Categories),
		Attachments: []any{},
		Language:    e.Language,
		PublishedAt: iso(e.PublishedAt),
		InsertedAt:  iso(e.InsertedAt),
	}
	if withContent {
		// Readability output wins over the feed's own content when it exists: it is the whole
		// article rather than a summary.
		body := e.ReadabilityContent
		if body == "" {
			body = e.Content
		}
		entry.Content = &body
	}

	dto := EntryWithFeedDTO{
		Read:    read,
		View:    view,
		From:    []string{"feed"},
		Entries: entry,
	}
	if f != nil {
		feed := NewFeedDTO(f)
		dto.Feeds = &feed
	}
	if starred != nil {
		dto.Collections = &CollectionDTO{CreatedAt: iso(*starred)}
	}
	return dto
}

// jsonOrEmptyArray decodes a JSON column into a value the client can iterate.
//
// The database stores media and categories as JSON text. Returning that text verbatim puts a
// string where the client expects an array: it calls .filter()/.map() on it and throws
// "s.filter is not a function", which takes the whole sidebar down. Decoding here keeps the wire
// contract honest, and any unparseable column degrades to an empty array rather than a crash.
func jsonOrEmptyArray(raw string) any {
	raw = strings.TrimSpace(raw)
	if raw == "" || raw == "null" {
		return []any{}
	}
	var decoded any
	if err := json.Unmarshal([]byte(raw), &decoded); err != nil {
		return []any{}
	}
	// Only arrays and objects are meaningful here; a bare string or number would be equally wrong.
	switch decoded.(type) {
	case []any, map[string]any:
		return decoded
	default:
		return []any{}
	}
}
