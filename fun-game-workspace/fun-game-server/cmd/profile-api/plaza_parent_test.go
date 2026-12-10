package main

import (
	"context"
	"os"
	"testing"
	"time"

	"xueba.local/server/internal/parent"
	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/platform/httpsrv"
)

func TestPlaza02ParentQuotaAcrossForestAndPlaza(t *testing.T) {
	if os.Getenv("FUN_MIGRATION_TEST_ADMIN_DSN") == "" {
		t.Fatal("local PostgreSQL admin DSN required")
	}
	t.Setenv("PLAZA_INTERNAL_TOKEN", "local-test")
	f := settlementFixture10(t, nil)
	activeSprite10(t, f, "plaza-pending", 0)
	control17(t, f, "PUT", `{"learningMode":"custom","funDailyMinutes":15}`)
	ctx := context.Background()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := f.db.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("INSERT INTO fp.fp_user_daily (user_id,day,fun_ms) VALUES ($1,$2,870000)", learner10, clock.Day(f.now))
	const session = `INSERT INTO fp.fp_plaza_session (session_id,user_id,created_at) VALUES (repeat('a',32),$1,$2)`
	exec(session, learner10, f.now.Add(-time.Minute))
	for _, path := range []string{runs13, "/api/plaza/join"} {
		dailyError(t, spriteRequest05(f.mux, "POST", path, learner10, "", "{}"), 403, "FUN_TIME_USED_UP")
	}
	// With ten minutes already booked, inspect the exact estimate for the
	// existing session. No new sessions or runs are created by this check.
	exec("UPDATE fp.fp_user_daily SET fun_ms=600000 WHERE user_id=$1", learner10)
	check := func(want time.Duration) {
		t.Helper()
		tx := begin05(t, f.db)
		defer tx.Rollback(ctx)
		now := clock.New(func() time.Time { return f.now }).Now()
		ms, reason, err := parent.FunStayLimit(ctx, tx, learner10, now)
		if err != nil || reason != httpsrv.CodeFunTimeUsedUp || ms != want.Milliseconds() {
			t.Fatalf("remaining = %d ms, reason %s, error %v; want %v", ms, reason, err, want)
		}
	}
	check(4 * time.Minute)
	exec("UPDATE fp.fp_plaza_session SET counted_ms=40000, last_reported_at=$1", f.now)
	check(4*time.Minute + 40*time.Second)
	exec("UPDATE fp.fp_plaza_session SET created_at=$1", f.now.Add(-3*time.Hour))
	check(3 * time.Minute) // fresh report, each open session capped at 120 seconds
	exec("UPDATE fp.fp_plaza_session SET last_reported_at=$1", f.now.Add(-2*time.Hour))
	check(3 * time.Minute)
	exec("UPDATE fp.fp_plaza_session SET last_reported_at=$1", f.now.Add(-2*time.Hour-time.Millisecond))
	check(5 * time.Minute)
	exec("UPDATE fp.fp_plaza_session SET last_reported_at=NULL")
	check(5 * time.Minute) // no reports: staleness measured from creation
	exec("UPDATE fp.fp_plaza_session SET created_at=$1, status='unused'", f.now.Add(-time.Minute))
	check(5 * time.Minute)
	exec("UPDATE fp.fp_plaza_session SET status='ended', ended_at=$1", f.now)
	check(5 * time.Minute)
}
