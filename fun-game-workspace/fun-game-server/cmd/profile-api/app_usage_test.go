package main

import (
	"context"
	"fmt"
	"net/http/httptest"
	"testing"
	"time"
)

const (
	heartbeat18 = "/api/heartbeat"
	extend18    = "/api/parent/extend"
)

func Test18HeartbeatAndExtensionRequireSession(t *testing.T) {
	mux := dailyMux(t, "local", "", nil)
	for _, path := range []string{heartbeat18, extend18} {
		t.Run(path, func(t *testing.T) {
			dailyError(t, spriteRequest05(mux, "POST", path, 0, "", "{}"), 401, "SESSION_INVALID")
		})
	}
}

func checkRest18(t *testing.T, rec *httptest.ResponseRecorder, want bool) {
	t.Helper()
	var response map[string]*bool
	spriteJSON05(t, rec, &response)
	if flag := response["needsRest"]; flag == nil || *flag != want {
		t.Fatalf("want needsRest=%t, got %s", want, rec.Body)
	}
}

func tick18(t *testing.T, f *planFixture07, after time.Duration, wantRest bool) {
	t.Helper()
	f.now = f.now.Add(after)
	checkRest18(t, spriteRequest05(f.mux, "POST", heartbeat18, learner10, "", ""), wantRest)
}

func used18(t *testing.T, f *planFixture07, day string, want time.Duration) {
	t.Helper()
	var ms int64
	err := f.db.QueryRow(context.Background(), "SELECT app_ms FROM fp.fp_user_daily WHERE user_id=$1 AND day=$2", learner10, day).Scan(&ms)
	if err != nil || ms != want.Milliseconds() {
		t.Fatalf("%s app_ms=%d, error=%v, want %d", day, ms, err, want.Milliseconds())
	}
}

func Test18LongGapsCountAtMost90SecondsPerHeartbeat(t *testing.T) {
	f := settlementFixture10(t, nil)
	for _, sample := range []struct{ gap, total time.Duration }{
		{0, 0},
		{60 * time.Second, 60 * time.Second},
		{10 * time.Minute, 150 * time.Second},
		{time.Hour, 240 * time.Second},
		{0, 240 * time.Second},
	} {
		tick18(t, f, sample.gap, false)
		used18(t, f, "2026-06-08", sample.total)
	}
}

func Test18HeartbeatUsesOnlyServerTimeAndDoesNotRecountAfterRollback(t *testing.T) {
	f := settlementFixture10(t, nil)
	tick18(t, f, 0, false)
	f.now = f.now.Add(time.Minute)
	for _, body := range []string{`{"timestamp":"2099-01-01T12:00:00Z"}`, `{"elapsedMs":3600000}`} {
		dailyError(t, spriteRequest05(f.mux, "POST", heartbeat18, learner10, "", body), 400, "BAD_REQUEST")
		used18(t, f, "2026-06-08", 0)
	}
	tick18(t, f, 0, false)
	tick18(t, f, -20*time.Second, false)
	tick18(t, f, 20*time.Second, false)
	used18(t, f, "2026-06-08", time.Minute)
	tick18(t, f, time.Second, false)
	used18(t, f, "2026-06-08", 61*time.Second)
}

func Test18CappedIntervalIsSplitAcrossShanghaiMidnight(t *testing.T) {
	f := settlementFixture10(t, nil)
	f.now = time.Date(2026, 6, 8, 15, 55, 30, 0, time.UTC)
	tick18(t, f, 0, false)
	tick18(t, f, 5*time.Minute, false) // 00:00:30 in Shanghai.
	used18(t, f, "2026-06-08", time.Minute)
	used18(t, f, "2026-06-09", 30*time.Second)
}

// Exercise the last millisecond before a quota, then the exact cutoff.
func exhaust18(t *testing.T, f *planFixture07, minutes int) {
	t.Helper()
	for i := 1; i < minutes; i++ {
		tick18(t, f, time.Minute, false)
	}
	tick18(t, f, time.Minute-time.Millisecond, false)
	tick18(t, f, time.Millisecond, true)
}

func Test18LimitAndBothExtensionsExpireAtShanghaiMidnight(t *testing.T) {
	f := settlementFixture10(t, nil)
	control17(t, f, "PUT", `{"appDailyMinutes":30}`)
	tick18(t, f, 0, false)
	exhaust18(t, f, 30)
	var grantTimes []time.Time
	for _, minutes := range []int{15, 30} {
		body := fmt.Sprintf(`{"minutes":%d}`, minutes)
		checkRest18(t, spriteRequest05(f.mux, "POST", extend18, learner10, "", body), false)
		grantTimes = append(grantTimes, f.now)
		tick18(t, f, 0, false)
		exhaust18(t, f, minutes)
	}

	f.now = time.Date(2026, 6, 8, 16, 0, 0, 0, time.UTC)
	tick18(t, f, 0, false)
	used18(t, f, "2026-06-09", 0)
	exhaust18(t, f, 30)
	checkRest18(t, spriteRequest05(f.mux, "POST", extend18, learner10, "", `{"minutes":15}`), false)
	grantTimes = append(grantTimes, f.now)
	rows, err := f.db.Query(context.Background(), `SELECT changed_at, before_settings->>'extensionDay',
		(before_settings->>'extendedMinutes')::int, after_settings->>'extensionDay', (after_settings->>'extendedMinutes')::int
		FROM fp.fp_parent_control_log WHERE user_id=$1 ORDER BY id OFFSET 1`, learner10)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	for i, grant := range []struct {
		day           string
		before, after int
	}{{"2026-06-08", 0, 15}, {"2026-06-08", 15, 45}, {"2026-06-09", 0, 15}} {
		var changed time.Time
		var beforeDay, afterDay string
		var before, after int
		if !rows.Next() {
			t.Fatalf("missing audit entry for grant %d: %v", i+1, rows.Err())
		}
		if err := rows.Scan(&changed, &beforeDay, &before, &afterDay, &after); err != nil {
			t.Fatal(err)
		}
		if !changed.Equal(grantTimes[i]) || beforeDay != grant.day || afterDay != beforeDay || before != grant.before || after != grant.after {
			t.Fatalf("grant %d audit at %v: %s/%d -> %s/%d", i+1, changed, beforeDay, before, afterDay, after)
		}
	}
	if rows.Next() || rows.Err() != nil {
		t.Fatalf("unexpected additional audit entry or error: %v", rows.Err())
	}
}

func Test18RejectedOrUnloggedExtensionLeavesLimitInForce(t *testing.T) {
	f := settlementFixture10(t, nil)
	control17(t, f, "PUT", `{"appDailyMinutes":30}`)
	tick18(t, f, 0, false)
	exhaust18(t, f, 30)
	for _, body := range []string{`{"minutes":0}`, `{"minutes":16}`, `{"minutes":-15}`, `{}`, `{"minutes":15}{}`} {
		dailyError(t, spriteRequest05(f.mux, "POST", extend18, learner10, "", body), 400, "BAD_REQUEST")
	}
	ctx := context.Background()
	if _, err := f.db.Exec(ctx, "ALTER TABLE fp.fp_parent_control_log ADD CONSTRAINT reject_18 CHECK (false) NOT VALID"); err != nil {
		t.Fatal(err)
	}
	dailyError(t, spriteRequest05(f.mux, "POST", extend18, learner10, "", `{"minutes":30}`), 503, "DEPENDENCY_UNAVAILABLE")
	tick18(t, f, 0, true)
	var logs int
	if err := f.db.QueryRow(ctx, "SELECT count(*) FROM fp.fp_parent_control_log WHERE user_id=$1", learner10).Scan(&logs); err != nil || logs != 1 {
		t.Fatalf("failed extension altered audit history: %d rows, error %v", logs, err)
	}
}

func Test18ConcurrentHeartbeatsAndExtensionsPreserveTotals(t *testing.T) {
	f := settlementFixture10(t, nil)
	control17(t, f, "PUT", `{"appDailyMinutes":30}`)
	tick18(t, f, 0, false)
	f.now = f.now.Add(time.Hour)
	start := make(chan struct{})
	const heartbeats = 6
	replies := make(chan *httptest.ResponseRecorder, heartbeats+2)
	for i := 0; i < heartbeats+2; i++ {
		go func() {
			<-start
			if i < heartbeats {
				replies <- spriteRequest05(f.mux, "POST", heartbeat18, learner10, "", "{}")
			} else {
				minutes := 15 * (i - heartbeats + 1)
				replies <- spriteRequest05(f.mux, "POST", extend18, learner10, "", fmt.Sprintf(`{"minutes":%d}`, minutes))
			}
		}()
	}
	close(start)
	for i := 0; i < heartbeats+2; i++ {
		checkRest18(t, <-replies, false)
	}
	used18(t, f, "2026-06-08", 90*time.Second)
	// 30 + 15 + 30 minutes are available, with 90 seconds already counted.
	tick18(t, f, 30*time.Second, false)
	exhaust18(t, f, 73)
}

func Test18UsageUsesConfiguredCapAndExtensionChoices(t *testing.T) {
	cfg := task03Fixture(t)
	tier := task03FreeTier(cfg)
	tier["maxHeartbeatSeconds"] = 75
	tier["parentOptions"].(map[string]any)["extensionMinutes"] = []int{30}
	f := settlementFixture10(t, cfg)
	tick18(t, f, 0, false)
	tick18(t, f, 2*time.Minute, false)
	used18(t, f, "2026-06-08", 75*time.Second)
	dailyError(t, spriteRequest05(f.mux, "POST", extend18, learner10, "", `{"minutes":15}`), 400, "BAD_REQUEST")
	checkRest18(t, spriteRequest05(f.mux, "POST", extend18, learner10, "", `{"minutes":30}`), false)
}
