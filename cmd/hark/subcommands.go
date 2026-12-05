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
	"strings"

	"github.com/hark/hark/internal/config"
	"github.com/hark/hark/internal/database"
	"github.com/hark/hark/internal/feedtext"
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
	default:
		return false, nil
	}
}

// openForMaintenance loads the config and database the same way the server does.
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

// backfillIDs replaces hex ids with snowflake ids.
//
// Every id the client receives goes through isBizId, which accepts only a 13-to-19 digit decimal
// string with a plausible timestamp in its high bits. Rows written before that was understood
// carry hex ids, which makes them invisible to the renderer: the entry list renders, but opening an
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

// mustExit is a tiny helper so subcommands can report usage errors with a non-zero status.
func mustExit(err error) {
	if err == nil {
		return
	}
	msg := err.Error()
	if os.Getenv("HARK_DEBUG") == "1" {
		msg = fmt.Sprintf("%s", msg)
	}
	fmt.Fprintln(os.Stderr, strings.TrimSpace(msg))
	os.Exit(1)
}
