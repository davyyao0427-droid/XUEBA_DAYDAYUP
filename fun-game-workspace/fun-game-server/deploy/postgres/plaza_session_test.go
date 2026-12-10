package postgres

import (
	"context"
	"os"
	"strings"
	"testing"
)

func TestPlaza02SessionMigration(t *testing.T) {
	if os.Getenv("FUN_MIGRATION_TEST_ADMIN_DSN") == "" {
		t.Fatal("local PostgreSQL admin DSN required")
	}
	db := isolatedDB(t)
	ctx := context.Background()
	migrateOK(t, db, "up", migrationCount)
	rollbackTo(t, db, 17)
	execute(t, db, "CREATE TABLE fp.fp_plaza_session(marker int)")
	if _, err := Run(ctx, db, "up"); err == nil || !strings.Contains(err.Error(), "plaza_session_already_exists=1") {
		t.Fatalf("expected plaza table conflict in precheck, got %v", err)
	}
	execute(t, db, "DROP TABLE fp.fp_plaza_session")
	migrateOK(t, db, "up", latestVersion-17)
	rollbackTo(t, db, 18)
	if scalar(t, db, `SELECT count(*) FROM pg_indexes WHERE schemaname='fp' AND tablename='fp_plaza_session'
        AND indexdef LIKE '%(user_id) WHERE (ended_at IS NULL)'`) != 1 {
		t.Fatal("open-session user index missing")
	}
	const row = "INSERT INTO fp.fp_plaza_session(session_id,user_id,created_at) VALUES(repeat('a',32),1,now())"
	execute(t, db, row)
	rejected(t, db, row, "23505")
	rejected(t, db, "UPDATE fp.fp_plaza_session SET counted_ms=-1", "23514")
	rejected(t, db, "UPDATE fp.fp_plaza_session SET status='invalid'", "23514")
	if _, err := Run(ctx, db, "down"); err == nil || !strings.Contains(err.Error(), "Cannot remove saved plaza sessions") {
		t.Fatalf("unsafe rollback: %v", err)
	}
	execute(t, db, "DELETE FROM fp.fp_plaza_session")
	migrateOK(t, db, "down", 1)
	migrateOK(t, db, "up", latestVersion-17)
}
