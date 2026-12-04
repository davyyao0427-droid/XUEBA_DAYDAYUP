package main

import (
	"fmt"
	"os"
	"os/signal"
	"syscall"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"

	"xueba.local/server/internal/asset"
	"xueba.local/server/internal/content"
	"xueba.local/server/internal/explore"
	"xueba.local/server/internal/funrun"
	"xueba.local/server/internal/mainproject"
	"xueba.local/server/internal/parent"
	"xueba.local/server/internal/platform/app"
	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/platform/config"
	"xueba.local/server/internal/platform/httpsrv"
	"xueba.local/server/internal/platform/log"
	"xueba.local/server/internal/practice"
	"xueba.local/server/internal/profile"
)

type profileAPI struct {
	rules *content.Store
	clock clock.Clock
}

func (api profileAPI) setup(s *httpsrv.Server, db *pgxpool.Pool, rdb *redis.Client) error {
	cfg, err := config.Load("profile-api")
	if err != nil {
		return err
	}
	practiceSessions := httpsrv.NewPracticeSession(cfg.Env, os.Getenv("ACCOUNT_VERIFY_URL"), rdb)
	content.RegisterConfig(s.Mux, api.rules, practiceSessions)
	parent.Register(s.Mux, db, api.rules, api.clock, practiceSessions)
	profile.RegisterDaily(s.Mux, profile.NewDailyPGRepo(db), practiceSessions, cfg.Env == "local", api.rules)
	profile.RegisterOnboarding(s.Mux, db, api.rules, api.clock, practiceSessions, cfg.Env == "local")
	profile.RegisterFeedback(s.Mux, db, api.clock, practiceSessions)
	practice.RegisterPlans(s.Mux, db, api.rules, api.clock, practiceSessions, cfg.Env == "local")
	practice.RegisterSessions(s.Mux, db, api.rules, api.clock, practiceSessions, cfg.Env == "local")
	spriteAccess := profile.SpriteAccess(practiceSessions, db, cfg.Env == "local")
	asset.RegisterCollection(s.Mux, asset.Collection{DB: db, Clock: api.clock}, api.rules, spriteAccess)
	funrun.Register(s.Mux, db, api.rules, api.clock, spriteAccess)
	sessions, err := mainproject.NewSessions(os.Getenv("FUN_MAIN_BASE_URL"), os.Getenv("FUN_MAIN_INTERNAL_TOKEN"))
	if err != nil {
		return err
	}
	explore.Register(s.Mux, db, sessions, os.Getenv("FUN_EXPLORE_SYNC_TOKEN"))
	return nil
}

const defaultPracticeConfig = "config/gameplay/practice.v1.json"

func openRules(defaultPath string) (*content.Store, error) {
	path := os.Getenv("FUN_PRACTICE_CONFIG")
	if path == "" {
		path = defaultPath
	}
	return content.OpenConfig(path)
}

func run() error {
	rules, err := openRules(defaultPracticeConfig)
	if err != nil {
		return fmt.Errorf("practice config: %w", err)
	}

	hup := make(chan os.Signal, 1)
	signal.Notify(hup, syscall.SIGHUP)
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		for range hup {
			if err := rules.Reload(); err != nil {
				log.Error("学霸配置重载失败", "rules_version", fmt.Sprint(rules.Snapshot().Version), "config_error", err.Error())
			} else {
				log.Info("学霸配置已重载", "rules_version", fmt.Sprint(rules.Snapshot().Version))
			}
		}
	}()
	defer func() {
		signal.Stop(hup)
		close(hup)
		<-stopped
	}()

	return app.Run("profile-api", profileAPI{rules: rules}.setup)
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "启动失败:", err)
		os.Exit(1)
	}
}
