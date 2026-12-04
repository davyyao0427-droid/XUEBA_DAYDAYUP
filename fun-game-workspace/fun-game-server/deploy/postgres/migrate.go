// Package postgres embeds the baseline and reversible PostgreSQL migrations.
package postgres

import (
	"context"
	"embed"
	"fmt"
	"io/fs"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
)

//go:embed init/*.sql migrations/*.sql
var scripts embed.FS

const migrationLock int64 = 0x66705f6d696772

type migration struct {
	version                  int
	name, up, precheck, down string
}

func loadMigrations() ([]migration, error) {
	var migrations []migration
	for _, pattern := range []string{"init/*.sql", "migrations/*.up.sql"} {
		paths, err := fs.Glob(scripts, pattern)
		if err != nil {
			return nil, err
		}
		for _, path := range paths {
			name, _, _ := strings.Cut(filepath.Base(path), ".")
			number, _, _ := strings.Cut(name, "_")
			version, err := strconv.Atoi(number)
			if err != nil || (len(migrations) > 0 && version <= migrations[len(migrations)-1].version) {
				return nil, fmt.Errorf("invalid migration order at %s", path)
			}
			m := migration{version: version, name: name}
			up, err := scripts.ReadFile(path)
			if err != nil {
				return nil, err
			}
			m.up = string(up)
			if strings.HasSuffix(path, ".up.sql") {
				base := strings.TrimSuffix(path, ".up.sql")
				pre, err := scripts.ReadFile(base + ".precheck.sql")
				if err != nil {
					return nil, err
				}
				down, err := scripts.ReadFile(base + ".down.sql")
				if err != nil {
					return nil, err
				}
				m.precheck, m.down = string(pre), string(down)
			}
			migrations = append(migrations, m)
		}
	}
	return migrations, nil
}

func checkRows(ctx context.Context, tx pgx.Tx, sql string) error {
	// The lock and its precheck share the same transaction as the subsequent DDL.
	results, err := tx.Conn().PgConn().Exec(ctx, sql).ReadAll()
	if err != nil {
		return err
	}
	var issues []string
	for _, result := range results {
		for _, row := range result.Rows {
			if len(row) != 2 {
				return fmt.Errorf("precheck must return issue and affected count")
			}
			issues = append(issues, fmt.Sprintf("%s=%s", row[0], row[1]))
		}
	}
	if len(issues) != 0 {
		return fmt.Errorf("precheck: %s", strings.Join(issues, ", "))
	}
	return nil
}

func apply(ctx context.Context, conn *pgx.Conn, m migration, direction string) error {
	return pgx.BeginFunc(ctx, conn, func(tx pgx.Tx) error {
		if direction == "down" {
			if _, err := tx.Exec(ctx, m.down); err != nil {
				return err
			}
			_, err := tx.Exec(ctx, "DELETE FROM fp.schema_migrations WHERE version=$1", m.version)
			return err
		}
		if m.precheck != "" {
			if err := checkRows(ctx, tx, m.precheck); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(ctx, m.up); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, "INSERT INTO fp.schema_migrations(version,name) VALUES ($1,$2)", m.version, m.name)
		return err
	})
}

// Run applies all pending versions or rolls back one reversible version.
// Each version and its history row commit in the same transaction.
func Run(ctx context.Context, conn *pgx.Conn, direction string) ([]string, error) {
	if direction != "up" && direction != "down" {
		return nil, fmt.Errorf("direction must be up or down")
	}
	migrations, err := loadMigrations()
	if err != nil {
		return nil, err
	}
	if _, err = conn.Exec(ctx, "SELECT pg_advisory_lock($1)", migrationLock); err != nil {
		return nil, err
	}
	defer conn.Exec(context.Background(), "SELECT pg_advisory_unlock($1)", migrationLock)
	if direction == "down" {
		var exists bool
		if err := conn.QueryRow(ctx, "SELECT to_regclass('fp.schema_migrations') IS NOT NULL").Scan(&exists); err != nil || !exists {
			return nil, err
		}
	} else {
		if _, err = conn.Exec(ctx, `CREATE SCHEMA IF NOT EXISTS fp;
			CREATE TABLE IF NOT EXISTS fp.schema_migrations (
			version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`); err != nil {
			return nil, err
		}
	}
	rows, err := conn.Query(ctx, "SELECT version,name FROM fp.schema_migrations ORDER BY version")
	if err != nil {
		return nil, err
	}
	applied := 0
	for rows.Next() {
		var version int
		var name string
		if err := rows.Scan(&version, &name); err != nil {
			rows.Close()
			return nil, err
		}
		if applied >= len(migrations) || version != migrations[applied].version || name != migrations[applied].name {
			rows.Close()
			return nil, fmt.Errorf("unknown or nonconsecutive migration history at version %d", version)
		}
		applied++
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	pending := migrations[applied:]
	if direction == "down" {
		if applied == 0 || migrations[applied-1].down == "" {
			return nil, nil
		}
		pending = migrations[applied-1 : applied]
	}
	var changed []string
	for _, m := range pending {
		if err := apply(ctx, conn, m, direction); err != nil {
			return changed, fmt.Errorf("%s %s: %w", m.name, direction, err)
		}
		changed = append(changed, m.name)
	}
	return changed, nil
}
