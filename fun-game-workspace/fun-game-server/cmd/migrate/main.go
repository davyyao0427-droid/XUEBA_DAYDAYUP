package main

import (
	"context"
	"fmt"
	"os"
	"os/signal"
	"syscall"

	"github.com/jackc/pgx/v5"
	"xueba.local/server/deploy/postgres"
)

func run() error {
	if len(os.Args) != 2 || (os.Args[1] != "up" && os.Args[1] != "down") {
		return fmt.Errorf("usage: migrate up|down")
	}
	dsn := os.Getenv("FUN_PG_DSN")
	if dsn == "" {
		return fmt.Errorf("set FUN_PG_DSN to the intended database")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	conn, err := pgx.Connect(ctx, dsn)
	if err != nil {
		return fmt.Errorf("cannot connect to the configured PostgreSQL database")
	}
	defer conn.Close(context.Background())
	changed, err := postgres.Run(ctx, conn, os.Args[1])
	for _, name := range changed {
		fmt.Println(os.Args[1], name)
	}
	if err == nil && len(changed) == 0 {
		fmt.Println("no changes")
	}
	return err
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
