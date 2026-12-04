package postgres

import (
	"context"
	"strings"
	"testing"
)

func Test18AppUsageMigrationPreservesExistingTotalsAndSettings(t *testing.T) {
	db := isolatedDB(t)
	migrateOK(t, db, "up", migrationCount)
	rollbackTo(t, db, 14)
	execute(t, db, `INSERT INTO fp.fp_user_daily(user_id,day,study_ms,fun_ms) VALUES (18,'2026-12-02',1000,2000);
		INSERT INTO fp.fp_parent_control(user_id,settings) VALUES (18,'{"appDailyMinutes":30}');`)
	migrateOK(t, db, "up", latestVersion-14)
	migrateOK(t, db, "up", 0)
	requireContentRow(t, db, "fp_user_daily WHERE user_id=18 AND day='2026-12-02' AND study_ms=1000 AND fun_ms=2000 AND app_ms=0 AND last_heartbeat_at IS NULL")
	requireContentRow(t, db, "fp_parent_control WHERE user_id=18 AND settings->>'appDailyMinutes'='30' AND extension_day IS NULL AND extended_minutes=0")
	rejected(t, db, "UPDATE fp.fp_user_daily SET app_ms=-1 WHERE user_id=18", "23514")
	rejected(t, db, "UPDATE fp.fp_parent_control SET extended_minutes=-1 WHERE user_id=18", "23514")

	rollbackTo(t, db, 15)
	migrateOK(t, db, "down", 1)
	requireContentRow(t, db, "fp_user_daily WHERE user_id=18 AND study_ms=1000 AND fun_ms=2000")
	requireContentRow(t, db, "fp_parent_control WHERE user_id=18 AND settings->>'appDailyMinutes'='30'")
}

func Test18AppUsageDowngradeProtectsEachKindOfData(t *testing.T) {
	for _, tc := range []struct{ name, insert, preserved string }{
		{"first_heartbeat", "INSERT INTO fp.fp_user_daily(user_id,day,last_heartbeat_at) VALUES (18,'2026-12-02','2026-12-02 12:00+08')", "fp_user_daily WHERE user_id=18 AND last_heartbeat_at='2026-12-02 12:00+08'"},
		{"usage", "INSERT INTO fp.fp_user_daily(user_id,day,app_ms) VALUES (18,'2026-12-02',90000)", "fp_user_daily WHERE user_id=18 AND app_ms=90000"},
		{"extension", `INSERT INTO fp.fp_parent_control(user_id,settings,extension_day,extended_minutes) VALUES (18,'{}','2026-12-02',15)`, "fp_parent_control WHERE user_id=18 AND extension_day='2026-12-02' AND extended_minutes=15"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db := isolatedDB(t)
			migrateOK(t, db, "up", migrationCount)
			rollbackTo(t, db, 15)
			execute(t, db, tc.insert)
			if _, err := Run(context.Background(), db, "down"); err == nil || !strings.Contains(err.Error(), "Cannot remove saved app usage or extensions") {
				t.Fatalf("expected rollback to preserve %s, got %v", tc.name, err)
			}
			requireContentRow(t, db, tc.preserved)
			requireContentRow(t, db, "schema_migrations WHERE version=15")
		})
	}
}
