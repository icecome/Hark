// Command riven is a self-hosted backend for the Folo reader.
//
// It serves three things from one process and one SQLite file: the bundled web renderer, the JSON
// API that renderer expects, and the plain-HTML pages for first-run setup and account management.
package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/riven/riven/internal/auth"
	"github.com/riven/riven/internal/config"
	"github.com/riven/riven/internal/database"
	"github.com/riven/riven/internal/fetch"
	"github.com/riven/riven/internal/handlers"
	"github.com/riven/riven/internal/icon"
	"github.com/riven/riven/internal/models"
	"github.com/riven/riven/internal/readability"
	"github.com/riven/riven/internal/snowflake"
	"github.com/riven/riven/internal/store"
)

func main() {
	// `-health` is the container probe. It is a flag on the binary itself because the runtime
	// image is distroless: there is no curl, no wget and no shell to write a check script in.
	if len(os.Args) > 1 && os.Args[1] == "-health" {
		os.Exit(probe())
	}

	// Maintenance subcommands operate on an existing database and exit. They are separate from
	// serving because they are meant to run against a stopped instance.
	if len(os.Args) > 1 && !strings.HasPrefix(os.Args[1], "-") {
		handled, err := runSubcommand(os.Args[1], os.Args[2:])
		if handled {
			if err != nil {
				mustExit(err)
			}
			return
		}
	}
	if err := run(); err != nil {
		log.Fatalf("riven: %v", err)
	}
}

// probe asks the local server whether it is up.
//
// The listen address may be ":8080", which is not dialable, so the port is extracted and the
// loopback address substituted.
func probe() int {
	addr := os.Getenv("RIVEN_ADDR")
	if addr == "" {
		addr = ":8080"
	}
	port := addr
	if i := strings.LastIndex(addr, ":"); i >= 0 {
		port = addr[i:]
	}
	client := &http.Client{Timeout: 3 * time.Second}
	res, err := client.Get("http://127.0.0.1" + port + "/health")
	if err != nil {
		return 1
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return 1
	}
	return 0
}

func run() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}

	db, err := database.Open(cfg.DataDir, cfg.Debug)
	if err != nil {
		return err
	}
	st := store.New(db)

	// Name the sessions written before the switcher column existed, or they stay invisible to it:
	// the reader would look signed in with no entry in the list. Part of store.New's contract the
	// moment the column landed, so it runs before anything reads a session.
	if named, err := st.BackfillSessionPublicIDs(snowflake.NextID); err != nil {
		log.Printf("warning: name legacy sessions: %v", err)
	} else if named > 0 {
		log.Printf("named %d legacy sessions", named)
	}

	// A restart is the natural moment to drop spent tokens and dead sessions.
	if err := st.PurgeExpired(); err != nil {
		log.Printf("warning: %v", err)
	}

	if err := bootstrapAdmin(st, cfg); err != nil {
		return err
	}

	fetcher := fetch.NewFetcher(cfg.FetchTimeout, cfg.RSSHubInstance)
	fetchService := fetch.NewService(db, fetcher, cfg.FetchInterval)
	// Icon probing is optional: it costs one request per feed that has no declared icon, so it can
	// be switched off where outbound requests are restricted.
	if cfg.IconFetchEnabled {
		fetchService.SetIcons(fetch.IconOptions{
			Resolver: icon.NewResolver(cfg.FetchTimeout),
			RSSHub:   cfg.RSSHubInstance,
			Retry:    time.Duration(cfg.IconRetryDays) * 24 * time.Hour,
		})
	} else {
		log.Printf("icon: probing disabled by RIVEN_ICON_FETCH_ENABLED")
	}
	scheduler := fetch.NewScheduler(db, fetchService, cfg.FetchInterval, cfg.FetchConcurrency)
	scheduler.Start()
	defer scheduler.Stop()

	auther := handlers.NewAuth(st, auth.SessionTTL(cfg.SessionDays), cfg.SecureCookies, cfg.SetupTokenTTL)
	setup := handlers.NewSetup(st, auther)
	admin := handlers.NewAdmin(st, setup)
	data := handlers.NewData(st)
	status := handlers.NewStatus(cfg)
	sub := handlers.NewSubscription(st, fetchService)
	org := handlers.NewOrganise(st, fetchService)
	extractor := readability.NewExtractor(cfg.FetchTimeout, readability.NewCache(1000))
	article := handlers.NewArticle(st, extractor)

	accounts := handlers.NewAccounts(auther, cfg)

	router := handlers.Router(cfg, st, auther, setup, admin, data, status, sub, org, article, accounts, scheduler)

	srv := &http.Server{
		Addr:    cfg.Addr,
		Handler: router,
		// A feed import can be slow, but nothing here streams indefinitely.
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       60 * time.Second,
		WriteTimeout:      120 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	go purgeLoop(st)

	errCh := make(chan error, 1)
	go func() {
		log.Printf("listening on %s", cfg.Addr)
		log.Printf("  data      %s", cfg.DBPath())
		log.Printf("  web       %s", cfg.WebDir)
		log.Printf("  theme     %s", cfg.ThemeDir)
		log.Printf("  interval  %s", cfg.FetchInterval)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)

	select {
	case err := <-errCh:
		return err
	case <-stop:
		log.Printf("shutting down")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return srv.Shutdown(ctx)
}

// bootstrapAdmin creates the placeholder administrator on an empty database.
//
// The account gets no password: the only way in is the token printed here. That removes the
// "admin / admin" default that every scanner tries first, and makes the forced profile step
// unavoidable rather than advisory.
func bootstrapAdmin(st *store.Store, cfg *config.Config) error {
	count, err := st.CountUsers()
	if err != nil {
		return fmt.Errorf("count users: %w", err)
	}
	if count > 0 {
		return nil
	}

	user := &models.User{
		ID:     randomID(),
		Email:  models.DefaultAdminEmail,
		Name:   "Administrator",
		Handle: "admin",
		Role:   models.RoleAdmin,
		// PasswordHash stays empty on purpose.
	}
	if err := st.CreateUser(user); err != nil {
		return fmt.Errorf("create administrator: %w", err)
	}

	plain, hash, err := auth.NewToken()
	if err != nil {
		return fmt.Errorf("create setup token: %w", err)
	}
	if err := st.CreateToken(user.ID, models.PurposeSetup, "", hash, cfg.SetupTokenTTL); err != nil {
		return fmt.Errorf("store setup token: %w", err)
	}

	box := strings.Repeat("=", 64)
	fmt.Println(box)
	fmt.Println("First boot: an administrator account has been created.")
	fmt.Printf("  email    : %s\n", models.DefaultAdminEmail)
	fmt.Printf("  token    : %s\n", plain)
	fmt.Printf("  valid    : %s\n", cfg.SetupTokenTTL)
	fmt.Printf("  continue : http://<this host>%s/setup\n", cfg.AddrPort())
	fmt.Println(box)
	return nil
}

// randomID returns an id for the administrator created on first boot.
//
// Snowflake-shaped, like every other id: the client's isBizId check accepts only a 13-to-19 digit
// decimal string, and a hex id makes the account look missing to the renderer.
func randomID() string {
	return snowflake.NextID()
}

// purgeLoop clears expired rows once an hour so the tables do not grow without bound.
func purgeLoop(st *store.Store) {
	ticker := time.NewTicker(time.Hour)
	defer ticker.Stop()
	for range ticker.C {
		if err := st.PurgeExpired(); err != nil {
			log.Printf("warning: purge: %v", err)
		}
	}
}
