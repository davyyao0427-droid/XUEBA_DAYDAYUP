package postgres

import (
	"context"
	"strings"
	"testing"
)

func Test20OnboardingMigrationPreservesProfilesAndReceipts(t *testing.T) {
	db := isolatedDB(t)
	migrateOK(t, db, "up", migrationCount)
	rollbackTo(t, db, 15)
	execute(t, db, `INSERT INTO fp.fp_practice_profile(user_id,nickname,experiment_group)
		VALUES (20,'小林','full'),(21,'小乔','control')`)
	migrateOK(t, db, "up", latestVersion-15)
	migrateOK(t, db, "up", 0)
	requireContentRow(t, db, "fp_practice_profile WHERE user_id=20 AND nickname='小林' AND onboarding_step=0 AND experiment_group='full'")
	requireContentRow(t, db, "fp_practice_profile WHERE user_id=21 AND nickname='小乔' AND onboarding_step=0 AND experiment_group='control'")
	if scalar(t, db, "SELECT count(*) FROM fp.fp_onboarding_receipt") != 0 {
		t.Fatal("unexpected receipts for existing profiles")
	}

	const insert = "INSERT INTO fp.fp_onboarding_receipt (user_id,step,response) VALUES "
	const first = `(20,1,'{"onboardingStep":1}')`
	execute(t, db, insert+first)
	rejected(t, db, insert+first, "23505")
	execute(t, db, insert+`(21,1,'{}'),(20,6,'{}')`)
	rejected(t, db, insert+`(99,1,'{}')`, "23503")
	rejected(t, db, insert+`(20,0,'{}')`, "23514")
	rejected(t, db, insert+`(20,7,'{}')`, "23514")
	rejected(t, db, insert+`(20,2,'null')`, "23514")

	rollbackTo(t, db, 16)
	if _, err := Run(context.Background(), db, "down"); err == nil || !strings.Contains(err.Error(), "Cannot remove saved onboarding receipts") {
		t.Fatalf("expected rollback to preserve onboarding receipts, got %v", err)
	}
	requireContentRow(t, db, `fp_onboarding_receipt WHERE user_id=20 AND step=1 AND response='{"onboardingStep":1}'::jsonb`)
	requireContentRow(t, db, "schema_migrations WHERE version=16")
}
