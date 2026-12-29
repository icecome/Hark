package main

// Subcommands that operate on an existing database.
//
// These exist because a running service can only fix data as it ingests it. Anything already stored
// stays as it was, and some of those fields were written by an older version of the ingest path —
// entry descriptions carried raw HTML, and ids were hex rather than the decimal snowflake the
// client accepts. Both are one-off repairs best run deliberately, with the service stopped.

import (
	"flag"
	"fmt"
	"os"
	"regexp"
	"strings"

	"github.com/hark/hark/internal/auth"
	"github.com/hark/hark/internal/config"
	"github.com/hark/hark/internal/database"
	"github.com/hark/hark/internal/feed"
	"github.com/hark/hark/internal/feedtext"
	"github.com/hark/hark/internal/icon"
	"github.com/hark/hark/internal/models"
	"github.com/hark/hark/internal/snowflake"
	"gorm.io/gorm"
)

// runSubcommand dispatches a maintenance command. It returns false when name is not recognised, so
// the caller can fall through to serving.
func runSubcommand(name string, args []string) (handled bool, err error) {
	switch name {
	case "backfill-text":
		return true, backfillText(args)
	case "backfill-ids":
		return true, backfillIDs(args)
	case "stats":
		return true, stats(args)
	case "icon-reset":
		return true, iconReset(args)
	case "backfill-source-host":
		return true, backfillSourceHost(args)
	case "prune-feeds":
		return true, pruneFeeds(args)
	case "backfill-media":
		return true, backfillMedia(args)
	case "backfill-account-keys":
		return true, backfillAccountKeys(args)
	default:
		return false, nil
	}
}

// openForMaintenance loads the config and database the same way the server does.
//
// The resolved path is printed on every run. The default data directory is relative to the working
// directory, so a command run from the repository root finds the repository's own database; the
// print makes that visible, and it is the only way to tell which file a command actually touched.
func openForMaintenance() (*config.Config, *gorm.DB, error) {
	cfg, err := config.Load()
	if err != nil {
		return nil, nil, err
	}
	db, err := database.Open(cfg.DataDir, false)
	if err != nil {
		return nil, nil, err
	}

	var feeds int64
	if err := db.Table("feeds").Count(&feeds).Error; err == nil {
		fmt.Printf("database: %s (%d feeds)\n", cfg.DBPath(), feeds)
	}
	return cfg, db, nil
}

// backfillText rewrites entry descriptions that still contain markup.
//
// The list view renders `description` as Markdown, so a stored HTML fragment shows up as literal
// tags. New rows are cleaned at ingest; this is for the rows that predate that.
func backfillText(args []string) error {
	fs := flag.NewFlagSet("backfill-text", flag.ContinueOnError)
	dryRun := fs.Bool("dry-run", false, "report what would change without writing")
	if err := fs.Parse(args); err != nil {
		return err
	}

	_, db, err := openForMaintenance()
	if err != nil {
		return err
	}

	// Only rows that contain a tag or an escaped tag are candidates; a plain scan is cheap enough
	// because it is a one-off, and it avoids a LIKE pattern with two wildcards.
	var rows []models.Entry
	if err := db.Select("id", "title", "description").Find(&rows).Error; err != nil {
		return fmt.Errorf("load entries: %w", err)
	}

	changed := 0
	for i := range rows {
		row := &rows[i]
		cleaned := feedtext.ToText(row.Description)
		if cleaned == row.Description {
			continue
		}
		changed++
		if *dryRun {
			continue
		}
		if err := db.Model(&models.Entry{}).Where("id = ?", row.ID).
			Update("description", cleaned).Error; err != nil {
			return fmt.Errorf("update %s: %w", row.ID, err)
		}
	}

	if *dryRun {
		fmt.Printf("backfill-text: %d of %d entries would be rewritten (dry run)\n", changed, len(rows))
	} else {
		fmt.Printf("backfill-text: rewrote %d of %d entries\n", changed, len(rows))
	}
	return nil
}

// backfillMedia writes body pictures into rows ingested before the scan existed.
//
// The parser reads a feed's inline <img> tags at ingest time. Everything stored before that rule
// carries an empty media list while its body holds the pictures, so those rows kept paying for the
// scan on every list request - and a feed with no enclosure showed no picture at all. The command
// applies the parser's own rules (feed.BodyImages / feed.MergeMedia), not a copy of them, so the
// two cannot drift. Re-running is harmless: MergeMedia drops duplicates.
func backfillMedia(args []string) error {
	fs := flag.NewFlagSet("backfill-media", flag.ContinueOnError)
	dryRun := fs.Bool("dry-run", false, "report what would change without writing")
	if err := fs.Parse(args); err != nil {
		return err
	}

	_, db, err := openForMaintenance()
	if err != nil {
		return err
	}

	var rows []models.Entry
	if err := db.Select("id", "media", "content").Find(&rows).Error; err != nil {
		return fmt.Errorf("load entries: %w", err)
	}

	changed := 0
	for i := range rows {
		row := &rows[i]
		body := feed.BodyImages(row.Content)
		if len(body) == 0 {
			continue
		}
		merged := feed.MergeMedia(row.Media, body)
		if merged == row.Media {
			continue
		}
		changed++
		if *dryRun {
			continue
		}
		if err := db.Model(&models.Entry{}).Where("id = ?", row.ID).
			Update("media", merged).Error; err != nil {
			return fmt.Errorf("update %s: %w", row.ID, err)
		}
	}

	if *dryRun {
		fmt.Printf("backfill-media: %d of %d entries would gain body pictures (dry run)\n", changed, len(rows))
	} else {
		fmt.Printf("backfill-media: %d of %d entries gained body pictures\n", changed, len(rows))
	}
	return nil
}

// backfillIDs replaces hex ids with snowflake ids.
//
// Every id the client receives goes through isBizId, which accepts only a 13-to-19 digit decimal
// string with a plausible timestamp in its high bits. Rows written before that was understood
// carry hex ids, which makes them invisible to compatibility clients: the entry list renders, but opening an
// article reports "not found".
//
// This rewrites ids and every foreign key that points at them, in one transaction, so a failure
// leaves the database untouched. Run it with the service stopped.
func backfillIDs(args []string) error {
	fs := flag.NewFlagSet("backfill-ids", flag.ContinueOnError)
	dryRun := fs.Bool("dry-run", false, "report what would change without writing")
	if err := fs.Parse(args); err != nil {
		return err
	}

	_, db, err := openForMaintenance()
	if err != nil {
		return err
	}

	// Every table that stores one of our ids, and the table whose id it points at.
	type relation struct {
		table  string
		column string
		parent string
	}
	relations := []relation{
		{"subscriptions", "user_id", "users"},
		{"subscriptions", "feed_id", "feeds"},
		{"entries", "feed_id", "feeds"},
		{"entry_reads", "user_id", "users"},
		{"entry_reads", "entry_id", "entries"},
		{"collections", "user_id", "users"},
		{"collections", "entry_id", "entries"},
		{"lists", "user_id", "users"},
		{"list_feeds", "list_id", "lists"},
		{"list_feeds", "feed_id", "feeds"},
		{"settings", "user_id", "users"},
		{"auth_tokens", "user_id", "users"},
		{"sessions", "user_id", "users"},
	}

	// Which ids need rewriting: anything that is not already an all-digit string of 13..19.
	type tableIDs struct {
		name string
		ids  []string
	}
	tables := []string{"users", "feeds", "entries", "lists"}

	mapping := map[string]string{} // old id -> new id, shared across tables
	total := 0

	for _, table := range tables {
		var ids []string
		if err := db.Table(table).Pluck("id", &ids).Error; err != nil {
			return fmt.Errorf("read %s ids: %w", table, err)
		}
		for _, id := range ids {
			if isSnowflakeLike(id) {
				continue
			}
			mapping[id] = snowflake.NextID()
			total++
		}
	}

	if total == 0 {
		fmt.Println("backfill-ids: every id already matches the expected format")
		return nil
	}

	if *dryRun {
		fmt.Printf("backfill-ids: %d ids would be rewritten (dry run)\n", total)
		return nil
	}

	err = db.Transaction(func(tx *gorm.DB) error {
		// Foreign keys first: SQLite enforces them here, so a parent cannot move before its
		// children point at the new value.
		for _, rel := range relations {
			for oldID, newID := range mapping {
				res := tx.Table(rel.table).Where(rel.column+" = ?", oldID).Update(rel.column, newID)
				if res.Error != nil {
					return fmt.Errorf("update %s.%s: %w", rel.table, rel.column, res.Error)
				}
			}
		}
		for _, table := range tables {
			for oldID, newID := range mapping {
				res := tx.Table(table).Where("id = ?", oldID).Update("id", newID)
				if res.Error != nil {
					return fmt.Errorf("update %s.id: %w", table, res.Error)
				}
			}
		}
		return nil
	})
	if err != nil {
		return err
	}

	fmt.Printf("backfill-ids: rewrote %d ids across %d tables\n", total, len(tables))
	return nil
}

// isSnowflakeLike reports whether an id is already acceptable to the client.
func isSnowflakeLike(id string) bool {
	if len(id) < 13 || len(id) > 19 {
		return false
	}
	for _, c := range id {
		if c < '0' || c > '9' {
			return false
		}
	}
	return true
}

// stats prints a short summary, useful as a smoke test after a repair.
func stats(args []string) error {
	fs := flag.NewFlagSet("stats", flag.ContinueOnError)
	if err := fs.Parse(args); err != nil {
		return err
	}

	_, db, err := openForMaintenance()
	if err != nil {
		return err
	}

	tables := []string{"users", "feeds", "entries", "subscriptions", "entry_reads", "collections", "lists"}
	for _, table := range tables {
		var n int64
		if err := db.Table(table).Count(&n).Error; err != nil {
			fmt.Printf("  %-14s error: %v\n", table, err)
			continue
		}
		fmt.Printf("  %-14s %d\n", table, n)
	}

	// Point out rows the client would reject, so a repair can be queued before users hit it.
	bad := 0
	for _, table := range []string{"users", "feeds", "entries", "lists"} {
		var ids []string
		if err := db.Table(table).Pluck("id", &ids).Error; err != nil {
			continue
		}
		for _, id := range ids {
			if !isSnowflakeLike(id) {
				bad++
			}
		}
	}
	if bad > 0 {
		fmt.Printf("\nwarning: %d ids do not match the format the client accepts; run backfill-ids\n", bad)
	}

	// Icon probe outcomes. Three lines rather than one, because "missing" and "failed" mean
	// different things: the first is settled, the second is still being retried.
	var iconRows []struct {
		Status string `gorm:"column:icon_status"`
		N      int64  `gorm:"column:n"`
	}
	if err := db.Model(&models.Feed{}).
		Select("icon_status, COUNT(*) AS n").
		Group("icon_status").
		Scan(&iconRows).Error; err == nil && len(iconRows) > 0 {
		counts := map[string]int64{}
		for _, r := range iconRows {
			counts[r.Status] = r.N
		}
		fmt.Printf("  %-14s %d\n", "icon ok", counts[models.IconStatusOK])
		fmt.Printf("  %-14s %d\n", "icon missing", counts[models.IconStatusMissing])
		fmt.Printf("  %-14s %d\n", "icon failed", counts[models.IconStatusFailed])
		if n := counts[""]; n > 0 {
			fmt.Printf("  %-14s %d\n", "icon unprobed", n)
		}
	}

	// Descriptions that still contain markup.
	var withMarkup int64
	if err := db.Model(&models.Entry{}).
		Where("description LIKE ? OR description LIKE ?", "%<%", "%&lt;%").
		Count(&withMarkup).Error; err == nil && withMarkup > 0 {
		fmt.Printf("warning: %d entries have markup in their description; run backfill-text\n", withMarkup)
	}

	return nil
}

// iconReset clears icon probe verdicts so the next poll looks again.
//
// Needed after the probe learns something new. A "missing" verdict is left alone for
// HARK_ICON_RETRY_DAYS, so a site that publishes its mark somewhere the probe now reads — a
// podcast cover in itunes:image, a social card in og:image — would otherwise stay blank for a
// month. The same applies to a site_url that was stored wrong by an older parser.
//
// The etag and last_modified are cleared too, and that is the half that makes the site_url fix
// land: a feed that answers 304 skips the metadata write, so a corrected channel <link> would not
// be stored until the publisher happened to change something.
//
// Run it with the service stopped, like the other backfills.
func iconReset(args []string) error {
	fs := flag.NewFlagSet("icon-reset", flag.ContinueOnError)
	dryRun := fs.Bool("dry-run", false, "report what would change without writing")
	all := fs.Bool("all", false, "also reset feeds that already have an icon")
	if err := fs.Parse(args); err != nil {
		return err
	}

	_, db, err := openForMaintenance()
	if err != nil {
		return err
	}

	// GORM refuses an UPDATE with no WHERE as a guard against rewriting a whole table by accident.
	// Rewriting every row is the point of --all, so the guard is satisfied with an explicit
	// condition that states the intent rather than bypassed with AllowGlobalUpdate.
	//
	// The count and the update each build their own query: reusing one after Count() carries the
	// statement it built, and the second call then emits an UPDATE with a FROM clause SQLite
	// rejects.
	countQuery := db.Model(&models.Feed{})
	if !*all {
		// A feed with a working icon has nothing to gain: the probe only runs while image is empty.
		countQuery = countQuery.Where("image = ''")
	}

	var total int64
	if err := countQuery.Count(&total).Error; err != nil {
		return fmt.Errorf("count feeds: %w", err)
	}

	if *dryRun {
		fmt.Printf("icon-reset: %d feeds would be re-probed (dry run)\n", total)
		return nil
	}

	updates := map[string]any{
		"icon_status":     "",
		"icon_checked_at": nil,
		"icon_fail_count": 0,
		// Forces the next poll to be a full fetch, which is what re-reads the channel metadata.
		"etag":          "",
		"last_modified": "",
	}
	if *all {
		updates["image"] = ""
	}

	updateQuery := db.Model(&models.Feed{}).Where("1 = 1")
	if !*all {
		updateQuery = updateQuery.Where("image = ''")
	}
	res := updateQuery.Updates(updates)
	if res.Error != nil {
		return fmt.Errorf("reset icons: %w", res.Error)
	}

	fmt.Printf("icon-reset: %d feeds will be re-probed on the next poll\n", res.RowsAffected)
	return nil
}

// backfillSourceHost records the publishing host of existing entries.
//
// The column is written at ingest, so every row stored before it existed has an empty value and
// its feed's articles all show the subscription's own mark. This fills them in one pass, which is
// what makes a per-site icon appear without waiting for each entry to be re-fetched — and an
// entry that has already been ingested is never fetched again.
//
// Run it with the service stopped: it rewrites a column that the poll also writes.
func backfillSourceHost(args []string) error {
	fs := flag.NewFlagSet("backfill-source-host", flag.ContinueOnError)
	dryRun := fs.Bool("dry-run", false, "report what would change without writing")
	if err := fs.Parse(args); err != nil {
		return err
	}

	_, db, err := openForMaintenance()
	if err != nil {
		return err
	}

	// Feeds are read in one query and indexed by id; entries can number in the hundreds of
	// thousands and one feed lookup per row would dominate the run.
	var feeds []models.Feed
	if err := db.Select("id", "site_url", "url").Find(&feeds).Error; err != nil {
		return fmt.Errorf("load feeds: %w", err)
	}
	feedHost := make(map[string]string, len(feeds))
	for _, f := range feeds {
		site := f.SiteURL
		if strings.TrimSpace(site) == "" {
			site = f.URL
		}
		feedHost[f.ID] = icon.SourceHost(site)
	}

	var rows []models.Entry
	if err := db.Select("id", "feed_id", "url", "source_host").Find(&rows).Error; err != nil {
		return fmt.Errorf("load entries: %w", err)
	}

	changed := 0
	for i := range rows {
		row := &rows[i]
		host := icon.SourceHost(row.URL)
		if host == feedHost[row.FeedID] {
			host = ""
		}
		if host == row.SourceHost {
			continue
		}
		changed++
		if *dryRun {
			continue
		}
		if err := db.Model(&models.Entry{}).Where("id = ?", row.ID).
			Update("source_host", host).Error; err != nil {
			return fmt.Errorf("update %s: %w", row.ID, err)
		}
	}

	if *dryRun {
		fmt.Printf("backfill-source-host: %d of %d entries would be rewritten (dry run)\n", changed, len(rows))
	} else {
		fmt.Printf("backfill-source-host: rewrote %d of %d entries\n", changed, len(rows))
	}
	return nil
}

// pruneFeeds deletes feeds nobody subscribes to, together with their articles.
//
// A feed row outlives the last subscription that pointed at it: unsubscribing and deleting a member
// both only touch their own rows, because another member may still follow the same feed. What is
// left behind is a row, its whole article history and an icon cache entry that no request can
// reach. The scheduler already skips them (DueFeeds filters on a subscriber), so this is about
// disk rather than traffic.
//
// Deliberately not part of the delete-member request: SQLite has a single writer, and cascading
// tens of thousands of entries inside a request would stall every other write on the instance for
// as long as it ran. This is the same shape as the backfill commands — a deliberate, stoppable,
// dry-runnable pass.
//
// Run it with the service stopped: it deletes rows the poll writes to.
func pruneFeeds(args []string) error {
	fs := flag.NewFlagSet("prune-feeds", flag.ContinueOnError)
	dryRun := fs.Bool("dry-run", false, "report what would be deleted without writing")
	if err := fs.Parse(args); err != nil {
		return err
	}

	_, db, err := openForMaintenance()
	if err != nil {
		return err
	}

	var orphans []models.Feed
	if err := db.
		Where("NOT EXISTS (SELECT 1 FROM subscriptions WHERE subscriptions.feed_id = feeds.id)").
		Find(&orphans).Error; err != nil {
		return fmt.Errorf("load orphan feeds: %w", err)
	}

	if len(orphans) == 0 {
		fmt.Println("prune-feeds: no orphan feeds")
		return nil
	}

	ids := make([]string, 0, len(orphans))
	for i := range orphans {
		ids = append(ids, orphans[i].ID)
	}

	var entries int64
	if err := db.Model(&models.Entry{}).Where("feed_id IN ?", ids).Count(&entries).Error; err != nil {
		return fmt.Errorf("count entries: %w", err)
	}

	if *dryRun {
		fmt.Printf("prune-feeds: %d feeds and %d entries would be deleted (dry run)\n", len(ids), entries)
		return nil
	}

	// One transaction per batch rather than one for the whole run: a long transaction holds the
	// write lock for its whole duration, and this can run for minutes on a large library.
	const batch = 50
	deletedFeeds := 0
	deletedEntries := int64(0)
	for start := 0; start < len(ids); start += batch {
		end := start + batch
		if end > len(ids) {
			end = len(ids)
		}
		part := ids[start:end]

		err := db.Transaction(func(tx *gorm.DB) error {
			// Entries first: feeds is the parent, and a half-deleted feed would leave articles
			// that no query can reach.
			res := tx.Where("feed_id IN ?", part).Delete(&models.Entry{})
			if res.Error != nil {
				return fmt.Errorf("delete entries: %w", res.Error)
			}
			deletedEntries += res.RowsAffected

			res = tx.Where("id IN ?", part).Delete(&models.Feed{})
			if res.Error != nil {
				return fmt.Errorf("delete feeds: %w", res.Error)
			}
			deletedFeeds += int(res.RowsAffected)
			return nil
		})
		if err != nil {
			return err
		}
	}

	fmt.Printf("prune-feeds: deleted %d feeds and %d entries\n", deletedFeeds, deletedEntries)
	return nil
}

// backfillAccountKeys gives every existing account the minted id the column now holds.
//
// The column used to be a login-style handle derived from the address; it is now an opaque
// identifier minted once per account. Rows written before that change carry the old derived value,
// which is both guessable and not what the field means.
//
// Run it with the service stopped: the pane shows the id, and a half-migrated table shows two kinds
// of value in the same column.
func backfillAccountKeys(args []string) error {
	fs := flag.NewFlagSet("backfill-account-keys", flag.ContinueOnError)
	dryRun := fs.Bool("dry-run", false, "report what would change without writing")
	if err := fs.Parse(args); err != nil {
		return err
	}

	_, db, err := openForMaintenance()
	if err != nil {
		return err
	}

	var users []models.User
	if err := db.Find(&users).Error; err != nil {
		return fmt.Errorf("load users: %w", err)
	}

	// A minted key is 16 characters of the lower-case base36 alphabet NewAccountKey uses. Anything
	// else is an older value: the derived handle, the upper-case base32 form this column briefly
	// carried, or the empty string.
	minted := regexp.MustCompile(`^[0-9a-z]{16}$`)

	changed := 0
	for i := range users {
		user := &users[i]
		if minted.MatchString(user.AccountKey) {
			continue
		}
		changed++
		if *dryRun {
			continue
		}
		key, err := auth.NewAccountKey()
		if err != nil {
			return fmt.Errorf("mint account id: %w", err)
		}
		if err := db.Model(&models.User{}).Where("id = ?", user.ID).
			Update("handle", key).Error; err != nil {
			return fmt.Errorf("update %s: %w", user.ID, err)
		}
	}

	verb := "rewrote"
	if *dryRun {
		verb = "would rewrite"
	}
	fmt.Printf("backfill-account-keys: %s %d of %d accounts\n", verb, changed, len(users))
	return nil
}

// mustExit is a tiny helper so subcommands can report usage errors with a non-zero status.
func mustExit(err error) {
	if err == nil {
		return
	}
	fmt.Fprintln(os.Stderr, strings.TrimSpace(err.Error()))
	os.Exit(1)
}
