// Command import-content publishes a validated textbook to PostgreSQL.
package main

import (
	"context"
	"fmt"
	"os"
	"os/signal"
	"syscall"

	"github.com/jackc/pgx/v5"
	"xueba.local/server/internal/content"
)

func run(ctx context.Context, args []string) (int, error) {
	if len(args) != 1 {
		return 0, fmt.Errorf("usage: import-content <textbook.json>")
	}
	file, err := os.Open(args[0])
	if err != nil {
		return 0, fmt.Errorf("open textbook: %w", err)
	}
	defer file.Close()
	book, err := content.DecodeTextbook(file)
	if err != nil {
		return 0, fmt.Errorf("invalid textbook: %w", err)
	}
	dsn := os.Getenv("FUN_PG_DSN")
	if dsn == "" {
		return 0, fmt.Errorf("set FUN_PG_DSN to the intended database")
	}
	conn, err := pgx.Connect(ctx, dsn)
	if err != nil {
		return 0, fmt.Errorf("cannot connect to the configured PostgreSQL database")
	}
	defer conn.Close(context.Background())
	return content.ImportTextbook(ctx, conn, book)
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	version, err := run(ctx, os.Args[1:])
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Printf("content version %d\n", version)
}
