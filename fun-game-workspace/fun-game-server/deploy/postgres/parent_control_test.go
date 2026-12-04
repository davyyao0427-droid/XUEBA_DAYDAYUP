package postgres

import (
	"context"
	"strings"
	"testing"
)

func Test17ParentControlMigrationPreservesHistory(t *testing.T) {
	db := isolatedDB(t)
	migrateOK(t, db, "up", migrationCount)
	rollbackTo(t, db, 13)
	execute(t, db, "INSERT INTO fp.fp_user_daily(user_id,day,fun_ms) VALUES (7,'2026-12-02',900000)")
	migrateOK(t, db, "up", latestVersion-13)
	migrateOK(t, db, "up", 0)
	requireContentRow(t, db, "fp_user_daily WHERE user_id=7 AND fun_ms=900000")
	if scalar(t, db, "SELECT count(*) FROM fp.fp_parent_control") != 0 {
		t.Fatal("upgrade created explicit parent settings for an existing account")
	}

	execute(t, db, `INSERT INTO fp.fp_parent_control(user_id,settings) VALUES (7,'{"learningMode":"weekdayStudy"}');
		INSERT INTO fp.fp_parent_control_log(user_id,changed_at,before_settings,after_settings)
			SELECT user_id,now(),'{"learningMode":"free"}',settings FROM fp.fp_parent_control`)
	rollbackTo(t, db, 14)
	if _, err := Run(context.Background(), db, "down"); err == nil || !strings.Contains(err.Error(), "Cannot remove saved parent settings") {
		t.Fatalf("expected rollback to preserve parent settings and audit, got %v", err)
	}
	requireContentRow(t, db, "fp_parent_control WHERE user_id=7 AND settings->>'learningMode'='weekdayStudy'")
	requireContentRow(t, db, "fp_parent_control_log WHERE user_id=7 AND before_settings->>'learningMode'='free' AND after_settings->>'learningMode'='weekdayStudy'")
	requireContentRow(t, db, "schema_migrations WHERE version=14")
}
