package postgres

import (
	"context"
	"strings"
	"testing"
)

func Test21FeedbackMigrationPreservesSubmissions(t *testing.T) {
	db := isolatedDB(t)
	migrateOK(t, db, "up", migrationCount)
	rollbackTo(t, db, 16)
	migrateOK(t, db, "up", latestVersion-16)
	const insert = "INSERT INTO fp.fp_feedback(user_id,body,submitted_at) VALUES "
	rejected(t, db, insert+"(21,'',now())", "23514")
	rejected(t, db, insert+"(21,repeat('🌟',501),now())", "23514")
	execute(t, db, insert+"(21,repeat('🌟',500),now())")
	migrateOK(t, db, "up", 0)
	rollbackTo(t, db, 17)
	if _, err := Run(context.Background(), db, "down"); err == nil || !strings.Contains(err.Error(), "Cannot remove saved feedback") {
		t.Fatalf("expected rollback to protect stored feedback, got %v", err)
	}
	requireContentRow(t, db, "fp_feedback WHERE user_id=21 AND body=repeat('🌟',500)")
	requireContentRow(t, db, "schema_migrations WHERE version=17")
}
