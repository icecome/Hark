// Package database opens SQLite and keeps it in a shape a single container can live with.
package database

import (
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"github.com/riven/riven/internal/models"
)

// Open creates the data directory, opens the database file and runs the migrations.
//
// SQLite needs three pragmas to behave under concurrent readers and one writer:
//   - journal_mode=WAL      readers do not block the writer
//   - busy_timeout=5000     wait instead of failing when the write lock is held
//   - foreign_keys=ON       declared constraints are actually enforced
//
// The pool is capped at one writer because SQLite serialises writes anyway; letting several
// connections try only turns lock contention into "database is locked" errors.
func Open(dataDir string, debug bool) (*gorm.DB, error) {
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return nil, fmt.Errorf("create data dir %s: %w", dataDir, err)
	}

	path := filepath.Join(dataDir, "riven.db")
	dsn := path + "?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)&_pragma=synchronous(NORMAL)"

	logLevel := logger.Warn
	if debug {
		logLevel = logger.Info
	}

	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{
		Logger: logger.Default.LogMode(logLevel),
		// The service does its own transaction grouping; the implicit one only adds overhead.
		SkipDefaultTransaction: true,
		NowFunc:                func() time.Time { return time.Now().UTC() },
	})
	if err != nil {
		return nil, fmt.Errorf("open database %s: %w", path, err)
	}

	sqlDB, err := db.DB()
	if err != nil {
		return nil, fmt.Errorf("unreachable handle: %w", err)
	}
	// One connection: SQLite has a single writer, so a wider pool only queues inside the driver.
	sqlDB.SetMaxOpenConns(1)
	sqlDB.SetMaxIdleConns(1)
	sqlDB.SetConnMaxLifetime(0)

	if err := db.AutoMigrate(models.AllModels()...); err != nil {
		return nil, fmt.Errorf("migrate: %w", err)
	}

	return db, nil
}
