package postgres

import (
	"context"
	"strings"
	"testing"
)

func Test13RunMigrationPreservesDailyTotalsAndCaptureAudit(t *testing.T) {
	db := isolatedDB(t)
	migrateOK(t, db, "up", migrationCount)
	rollbackTo(t, db, 12)
	execute(t, db, "INSERT INTO fp.fp_user_daily (user_id,day,xp_earned) VALUES (7,'2026-12-03',50)")
	migrateOK(t, db, "up", latestVersion-12)
	migrateOK(t, db, "up", 0)
	requireContentRow(t, db, "fp_user_daily WHERE xp_earned=50 AND fun_ms=0 AND fun_run_count=0")

	execute(t, db, `INSERT INTO fp.fp_run
		(run_id,user_id,started_at,expires_at,species_no,level,encounters,rules_version,first_run)
		VALUES (repeat('a',32),7,now(),now()+interval '20 minutes',129,1,
		'[{"slot":0,"kind":"cage","cardNo":129},{"slot":1,"kind":"cage","cardNo":130},{"slot":2,"kind":"guard","cardNo":205}]',1,true)`)
	const capture = `INSERT INTO fp.fp_run_capture (run_id,slot,ball_kind,probability,roll,pity,hit)
		VALUES (repeat('a',32),1,'normal',0.45,0.7,false,false)`
	execute(t, db, capture)
	rejected(t, db, capture, "23505")
	rejected(t, db, "UPDATE fp.fp_run_capture SET slot=3", "23514")
	rejected(t, db, "UPDATE fp.fp_run_capture SET hit=true", "23514")

	rollbackTo(t, db, 13)
	if _, err := Run(context.Background(), db, "down"); err == nil || !strings.Contains(err.Error(), "Cannot remove saved fun runs") {
		t.Fatalf("expected rollback to preserve run and capture audit, got %v", err)
	}
	requireContentRow(t, db, "fp_run_capture WHERE slot=1 AND ball_kind='normal' AND NOT hit")
	requireContentRow(t, db, "schema_migrations WHERE version=13")
}
