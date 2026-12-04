// Package testdb provides isolated PostgreSQL databases for integration tests.
package testdb

import (
	"context"
	"os"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"xueba.local/server/deploy/postgres"
	"xueba.local/server/internal/platform/id"
)

// New creates a migrated database in the configured local test instance and
// removes it after closing the pool at the end of the test.
func New(t *testing.T) *pgxpool.Pool {
	t.Helper()
	dsn := os.Getenv("FUN_MIGRATION_TEST_ADMIN_DSN")
	if dsn == "" {
		t.Skip("requires isolated PostgreSQL with database creation privileges")
	}
	ctx := context.Background()
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal("invalid local database configuration")
	}
	admin, err := pgx.ConnectConfig(ctx, cfg.ConnConfig)
	if err != nil {
		t.Fatal("cannot connect to local admin database")
	}
	t.Cleanup(func() { admin.Close(ctx) })
	suffix, err := id.New()
	if err != nil {
		t.Fatal(err)
	}
	cfg.ConnConfig.Database = "test_fp_" + suffix
	name := pgx.Identifier{cfg.ConnConfig.Database}.Sanitize()
	if _, err := admin.Exec(ctx, "CREATE DATABASE "+name); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := admin.Exec(ctx, "DROP DATABASE "+name); err != nil {
			t.Error(err)
		}
	})
	db, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	conn, err := db.Acquire(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Release()
	if _, err := postgres.Run(ctx, conn.Conn(), "up"); err != nil {
		t.Fatal(err)
	}
	return db
}
