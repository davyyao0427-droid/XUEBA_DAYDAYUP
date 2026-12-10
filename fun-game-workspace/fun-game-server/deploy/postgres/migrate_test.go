package postgres

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

func isolatedDB(t *testing.T) *pgx.Conn {
	t.Helper()
	dsn := os.Getenv("FUN_MIGRATION_TEST_ADMIN_DSN")
	if dsn == "" {
		t.Skip("set FUN_MIGRATION_TEST_ADMIN_DSN for isolated PostgreSQL integration tests")
	}
	ctx := context.Background()
	admin, err := pgx.Connect(ctx, dsn)
	if err != nil {
		t.Fatal("cannot connect to PostgreSQL test admin database")
	}
	t.Cleanup(func() { admin.Close(ctx) })
	var nonce [12]byte
	if _, err := rand.Read(nonce[:]); err != nil {
		t.Fatal(err)
	}
	name := fmt.Sprintf("test_fp_migration_%x", nonce)
	quoted := pgx.Identifier{name}.Sanitize()
	if _, err = admin.Exec(ctx, "CREATE DATABASE "+quoted); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, e := admin.Exec(ctx, "DROP DATABASE "+quoted); e != nil {
			t.Error(e)
		}
	})
	cfg := admin.Config().Copy()
	cfg.Database = name
	conn, err := pgx.ConnectConfig(ctx, cfg)
	if err != nil {
		t.Fatal("cannot connect to isolated database")
	}
	t.Cleanup(func() { conn.Close(ctx) })
	return conn
}

func execute(t *testing.T, conn *pgx.Conn, query string) {
	t.Helper()
	if _, err := conn.Exec(context.Background(), query); err != nil {
		t.Fatal(err)
	}
}

func scalar(t *testing.T, conn *pgx.Conn, query string) int {
	t.Helper()
	var value int
	if err := conn.QueryRow(context.Background(), query).Scan(&value); err != nil {
		t.Fatal(err)
	}
	return value
}

func baseline(t *testing.T, conn *pgx.Conn) {
	t.Helper()
	for _, path := range []string{"init/001_init.sql", "init/002_explore_loadout.sql"} {
		sql, err := scripts.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		execute(t, conn, string(sql))
	}
}

func migrateOK(t *testing.T, conn *pgx.Conn, direction string, count int) {
	t.Helper()
	changed, err := Run(context.Background(), conn, direction)
	if err != nil || len(changed) != count {
		t.Fatalf("%s: changed %v, err %v", direction, changed, err)
	}
}

func rejected(t *testing.T, conn *pgx.Conn, sql, code string) {
	t.Helper()
	_, err := conn.Exec(context.Background(), sql)
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != code {
		t.Fatalf("expected database error %s, got %v", code, err)
	}
}

const latestVersion = 18
const migrationCount = 16 // Forest baselines 001–002 and daily-practice/plaza versions 005–018.

// Undo later migrations so down exercises the version under test.
func rollbackTo(t *testing.T, db *pgx.Conn, version int) {
	t.Helper()
	for v := latestVersion; v > version; v-- {
		migrateOK(t, db, "down", 1)
	}
}

func Test01MigrationRerunPreservesSavedLoadout(t *testing.T) {
	db := isolatedDB(t)
	ctx := context.Background()
	applied, err := Run(ctx, db, "up")
	if err != nil || len(applied) == 0 {
		t.Fatalf("initial up: applied %v, err %v", applied, err)
	}
	execute(t, db, "INSERT INTO fp.fp_explore_loadout(user_id, companion_no) VALUES (1, 187)")

	// A second CLI invocation opens a fresh connection to the same database.
	reopened, err := pgx.ConnectConfig(ctx, db.Config())
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close(ctx)
	migrateOK(t, reopened, "up", 0)
	if got := scalar(t, reopened, "SELECT count(*) FROM fp.schema_migrations"); got != len(applied) {
		t.Fatalf("migration history has %d rows after rerun, want %d", got, len(applied))
	}
	if got := scalar(t, reopened, "SELECT companion_no FROM fp.fp_explore_loadout WHERE user_id=1"); got != 187 {
		t.Fatalf("saved companion after rerun = %d, want 187", got)
	}
}

func Test02DailyProfileMigrationPreservesExistingAccounts(t *testing.T) {
	db := isolatedDB(t)
	baseline(t, db)
	execute(t, db, `INSERT INTO fp.fp_user_profile(user_id,nickname) VALUES (7,'原昵称');
		INSERT INTO fp.fp_explore_loadout(user_id,companion_no) VALUES (7,187)`)
	migrateOK(t, db, "up", migrationCount)
	if got := scalar(t, db, "SELECT count(*) FROM fp.fp_practice_profile"); got != 0 {
		t.Fatalf("new practice table already has %d rows", got)
	}
	execute(t, db, "INSERT INTO fp.fp_practice_profile(user_id) VALUES (7)")
	migrateOK(t, db, "up", 0)
	rollbackTo(t, db, 5)
	_, err := Run(context.Background(), db, "down")
	if err == nil || !strings.Contains(err.Error(), "populated daily practice profile") {
		t.Fatalf("rollback of populated practice table: %v", err)
	}
	if scalar(t, db, "SELECT count(*) FROM fp.fp_practice_profile WHERE user_id=7 AND role='student' AND experiment_group='full' AND onboarding_step=0") != 1 ||
		scalar(t, db, "SELECT count(*) FROM fp.fp_user_profile WHERE user_id=7 AND nickname='原昵称'") != 1 ||
		scalar(t, db, "SELECT companion_no FROM fp.fp_explore_loadout WHERE user_id=7") != 187 ||
		scalar(t, db, "SELECT max(version) FROM fp.schema_migrations") != 5 {
		t.Fatal("practice defaults, legacy records or migration history changed")
	}
}

func Test04PracticeAssetMigrationPreservesUsersAndEnforcesConstraints(t *testing.T) {
	db := isolatedDB(t)
	migrateOK(t, db, "up", migrationCount)
	rollbackTo(t, db, 5)
	execute(t, db, "INSERT INTO fp.fp_practice_profile(user_id,nickname) VALUES (7,'小七'),(8,'小八')")
	migrateOK(t, db, "up", latestVersion-5)
	migrateOK(t, db, "up", 0)
	if scalar(t, db, "SELECT count(*) FROM fp.fp_practice_profile WHERE nickname IN ('小七','小八') AND active_sprite IS NULL") != 2 {
		t.Fatal("006 changed existing practice profiles")
	}

	const insertSprite = "INSERT INTO fp.fp_sprite(sprite_id,user_id,species_no,source_type,source_ref,obtained_at) VALUES "
	execute(t, db, insertSprite+"(repeat('a',32),7,129,'starter','7',now())")
	rejected(t, db, insertSprite+"(repeat('b',32),8,130,'starter','7',now())", "23505")
	execute(t, db, insertSprite+"(repeat('b',32),8,130,'capture','7',now())")
	rejected(t, db, insertSprite+"('short',8,130,'capture','8',now())", "23514")
	rejected(t, db, "UPDATE fp.fp_practice_profile SET active_sprite=repeat('a',32) WHERE user_id=8", "23503")
	execute(t, db, "UPDATE fp.fp_practice_profile SET active_sprite=repeat('a',32) WHERE user_id=7")

	rejected(t, db, "INSERT INTO fp.fp_ball_balance VALUES (7,'advanced',-1)", "23514")
	rejected(t, db, "INSERT INTO fp.fp_capture_pity VALUES (7,129,-1)", "23514")
	const insertLedger = "INSERT INTO fp.fp_asset_ledger(user_id,idem_key,ball_kind,delta,reason,balance_after) VALUES "
	execute(t, db, insertLedger+"(7,'key','advanced',2,'starter',2)")
	rejected(t, db, insertLedger+"(7,'key','master',1,'milestone',1)", "23505")
	execute(t, db, insertLedger+"(8,'key','advanced',2,'starter',2)")

	rollbackTo(t, db, 6)
	if _, err := Run(context.Background(), db, "down"); err == nil || !strings.Contains(err.Error(), "populated daily practice asset tables") {
		t.Fatalf("expected lossless rollback guard, got %v", err)
	}
	if scalar(t, db, "SELECT max(version) FROM fp.schema_migrations") != 6 ||
		scalar(t, db, "SELECT count(*) FROM fp.fp_practice_profile WHERE user_id=7 AND active_sprite=repeat('a',32)") != 1 ||
		scalar(t, db, "SELECT count(*) FROM fp.fp_sprite") != 2 ||
		scalar(t, db, "SELECT count(*) FROM fp.fp_asset_ledger") != 2 {
		t.Fatal("rejected rollback changed asset data or migration history")
	}
}

func Test06PublishedContentBlocksMigrationRollback(t *testing.T) {
	db := isolatedDB(t)
	migrateOK(t, db, "up", migrationCount)
	rollbackTo(t, db, 7)
	execute(t, db, "INSERT INTO fp.fp_content_release(version,digest) VALUES (1,repeat('a',64))")
	if _, err := Run(context.Background(), db, "down"); err == nil || !strings.Contains(err.Error(), "Cannot remove published textbook content") {
		t.Fatalf("expected populated content rollback guard, got %v", err)
	}
	if scalar(t, db, "SELECT max(version) FROM fp.schema_migrations") != 7 ||
		scalar(t, db, "SELECT count(*) FROM fp.fp_content_release WHERE version=1 AND digest=repeat('a',64)") != 1 {
		t.Fatal("rejected rollback changed content or migration history")
	}
}

func Test10DailyStatisticsMigration(t *testing.T) {
	db := isolatedDB(t)
	migrateOK(t, db, "up", migrationCount)
	rollbackTo(t, db, 10)
	const row = "INSERT INTO fp.fp_user_daily (user_id, day) VALUES (7, '2026-12-03')"
	execute(t, db, row)
	rejected(t, db, row, "23505")
	rejected(t, db, "UPDATE fp.fp_user_daily SET xp_earned=-1", "23514")
	execute(t, db, "INSERT INTO fp.fp_user_daily(user_id, day, xp_earned) VALUES (7,'2026-12-04',3000000000)")
	migrateOK(t, db, "up", latestVersion-10)
	migrateOK(t, db, "up", 0)
	rollbackTo(t, db, 10)
	_, err := Run(context.Background(), db, "down")
	if err == nil || !strings.Contains(err.Error(), "Cannot remove saved daily practice statistics") {
		t.Fatalf("expected populated statistics rollback guard, got %v", err)
	}
	if scalar(t, db, "SELECT max(version) FROM fp.schema_migrations") != 10 ||
		scalar(t, db, "SELECT count(*) FROM fp.fp_user_daily") != 2 ||
		scalar(t, db, "SELECT count(*) FROM fp.fp_user_daily WHERE day='2026-12-04' AND xp_earned=3000000000") != 1 {
		t.Fatal("rejected rollback changed daily statistics or migration history")
	}
}
