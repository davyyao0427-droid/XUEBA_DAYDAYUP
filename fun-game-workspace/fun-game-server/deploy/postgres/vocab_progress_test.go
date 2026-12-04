package postgres

import (
	"context"
	"strings"
	"testing"
)

func Test12VocabMigrationPreservesPKAndGuardsSavedSessions(t *testing.T) {
	db, book := textbookFixture(t)
	requireImport(t, db, book, 1)
	rollbackTo(t, db, 11)
	execute(t, db, `INSERT INTO fp.fp_practice_session
		(session_id,user_id,type,version,book_id,unit_no,unit_id,day_no,questions,started_at)
		SELECT repeat('a',32),7,'dailyPk',version,book_id,unit_no,unit_id,1,
			to_jsonb(array_fill(1,ARRAY[20])),now() FROM fp.fp_unit WHERE version=1 AND unit_no=1`)
	execute(t, db, "INSERT INTO fp.fp_user_daily (user_id,day,xp_earned) VALUES (7,'2026-12-03',100)")
	migrateOK(t, db, "up", latestVersion-11)
	migrateOK(t, db, "up", 0)
	requireContentRow(t, db, "fp_practice_session WHERE user_id=7 AND day_no=1 AND level_no IS NULL AND status='active'")
	requireContentRow(t, db, "fp_user_daily WHERE user_id=7 AND xp_earned=100 AND vocab_count=0")
	rejected(t, db, "UPDATE fp.fp_practice_session SET completed_steps=21 WHERE type='dailyPk'", "23514")
	rejected(t, db, "UPDATE fp.fp_practice_session SET day_no=NULL WHERE type='dailyPk'", "23514")
	rejected(t, db, "UPDATE fp.fp_practice_session SET level_no=1 WHERE type='dailyPk'", "23514")

	execute(t, db, `INSERT INTO fp.fp_practice_session
		(session_id,user_id,type,version,book_id,unit_no,unit_id,level_no,questions,started_at)
		SELECT repeat('b',32),7,'vocab',version,book_id,unit_no,unit_id,1,
			to_jsonb(array_fill(1,ARRAY[30])),now() FROM fp.fp_unit WHERE version=1 AND unit_no=1`)
	rejected(t, db, "UPDATE fp.fp_practice_session SET day_no=1 WHERE type='vocab'", "23514")
	rejected(t, db, "UPDATE fp.fp_practice_session SET level_no=6 WHERE type='vocab'", "23503")
	rejected(t, db, "UPDATE fp.fp_practice_session SET questions=to_jsonb(array_fill(1,ARRAY[20])) WHERE type='vocab'", "23514")
	rejected(t, db, "UPDATE fp.fp_practice_session SET questions=to_jsonb(array_fill(1,ARRAY[30])) WHERE type='dailyPk'", "23514")
	rejected(t, db, "UPDATE fp.fp_user_daily SET vocab_count=-1", "23514")
	rejected(t, db, "INSERT INTO fp.fp_vocab_progress VALUES (7,'book','unit',6)", "23514")

	rollbackTo(t, db, 12)
	if _, err := Run(context.Background(), db, "down"); err == nil || !strings.Contains(err.Error(), "Cannot remove saved vocabulary practice") {
		t.Fatalf("expected vocabulary session rollback guard, got %v", err)
	}
	requireContentRow(t, db, "fp_practice_session WHERE user_id=7 AND level_no=1 AND day_no IS NULL AND status='active'")
	requireContentRow(t, db, "schema_migrations WHERE version=12")
}
