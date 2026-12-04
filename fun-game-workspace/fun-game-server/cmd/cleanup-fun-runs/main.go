// Command cleanup-fun-runs settles expired fun runs in the configured database.
package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/signal"
	"syscall"

	"github.com/jackc/pgx/v5/pgxpool"

	"xueba.local/server/internal/funrun"
	"xueba.local/server/internal/platform/clock"
)

func run(ctx context.Context) error {
	if len(os.Args) != 1 {
		return errors.New("usage: cleanup-fun-runs")
	}
	dsn := os.Getenv("FUN_PG_DSN")
	if dsn == "" {
		return errors.New("set FUN_PG_DSN to the intended database")
	}
	db, err := pgxpool.New(ctx, dsn)
	if err != nil {
		return errors.New("cannot open the configured PostgreSQL database")
	}
	defer db.Close()
	count, err := funrun.CloseExpired(ctx, db, clock.Clock{})
	fmt.Printf("closed %d expired runs\n", count)
	if err != nil {
		return errors.New("expired run cleanup failed")
	}
	return nil
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
