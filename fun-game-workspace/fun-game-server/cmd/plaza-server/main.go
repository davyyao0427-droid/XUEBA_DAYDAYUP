package main

import (
	"cmp"
	"context"
	"fmt"
	"os"
	"os/signal"
	"syscall"

	"xueba.local/server/internal/content"
	"xueba.local/server/internal/plaza"
)

func run(ctx context.Context) error {
	if err := plaza.CheckInternalToken(); err != nil {
		return err
	}
	rules, err := content.OpenPracticeConfig(content.DefaultPracticeConfig)
	if err != nil {
		return fmt.Errorf("practice config: %w", err)
	}
	stopReload := rules.WatchSIGHUP()
	defer stopReload()
	public := cmp.Or(os.Getenv("PLAZA_WS_ADDR"), "127.0.0.1:8090")
	admin := cmp.Or(os.Getenv("PLAZA_ADMIN_ADDR"), "127.0.0.1:8091")
	return plaza.ListenAndServe(ctx, public, admin, rules)
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx); err != nil {
		fmt.Fprintln(os.Stderr, "启动失败:", err)
		os.Exit(1)
	}
}
