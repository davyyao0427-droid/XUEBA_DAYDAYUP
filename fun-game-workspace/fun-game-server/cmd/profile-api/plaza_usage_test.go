package main

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

const plazaUsageToken = "test-plaza-02-usage"

func plazaUsageRequest(mux *http.ServeMux, token, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/internal/plaza/usage", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Internal-Token", token)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	return rec
}

func TestPlaza02UsageRequiresInternalTokenAndValidReport(t *testing.T) {
	t.Setenv("PLAZA_INTERNAL_TOKEN", plazaUsageToken)
	mux := dailyMux(t, "local", "", nil)
	for _, token := range []string{"", "incorrect"} {
		dailyError(t, plazaUsageRequest(mux, token, "{}"), 401, "SESSION_INVALID")
	}
	for _, body := range []string{
		`{}`,
		`{"sessionId":"a","userId":5,"elapsedMs":-1,"ended":false}`,
		`{"sessionId":"a","userId":5,"elapsedMs":null,"ended":false}`,
		`{"sessionId":"a","userId":5,"elapsedMs":0}`,
	} {
		dailyError(t, plazaUsageRequest(mux, plazaUsageToken, body), 400, "BAD_REQUEST")
	}
	t.Setenv("PLAZA_INTERNAL_TOKEN", "")
	mux = dailyMux(t, "local", "", nil)
	dailyError(t, plazaUsageRequest(mux, "", "{}"), 503, "PLAZA_UNAVAILABLE")
}

func TestPlaza02UsageCumulativeAccountingAcrossShanghaiMidnight(t *testing.T) {
	if os.Getenv("FUN_MIGRATION_TEST_ADMIN_DSN") == "" {
		t.Fatal("requires local PostgreSQL; run tools/local-service.sh test")
	}
	t.Setenv("PLAZA_INTERNAL_TOKEN", plazaUsageToken)
	f := newPlanFixture07(t)
	f.now = time.Date(2026, 6, 8, 15, 59, 40, 0, time.UTC)
	const session = "ff000000000000000000000000000002"
	const uid = 235
	ctx := context.Background()
	_, err := f.db.Exec(ctx, `INSERT INTO fp.fp_plaza_session (session_id,user_id,created_at)
		VALUES ($1,$2,$3)`, session, uid, f.now.Add(-time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	// Existing time from forest runs is preserved in the shared daily total.
	_, err = f.db.Exec(ctx, `INSERT INTO fp.fp_user_daily (user_id,day,fun_ms,fun_run_count)
		VALUES ($1,'2026-06-08',77000,2)`, uid)
	if err != nil {
		t.Fatal(err)
	}
	post := func(sid string, user, elapsed int, ended bool) int {
		body := fmt.Sprintf(`{"sessionId":%q,"userId":%d,"elapsedMs":%d,"ended":%t}`, sid, user, elapsed, ended)
		return plazaUsageRequest(f.mux, plazaUsageToken, body).Code
	}
	if post(session, uid+1, 1000, true) != 404 || post(strings.Repeat("a", 32), uid, 1000, true) != 404 {
		t.Fatal("unknown session or wrong owner must return 404")
	}
	send := func(elapsed int, ended bool) {
		t.Helper()
		if code := post(session, uid, elapsed, ended); code != 204 {
			t.Fatalf("report(%d, %t) returned %d", elapsed, ended, code)
		}
	}
	dayTotal := func(day string, wantMS, wantRuns int) {
		t.Helper()
		var ms, runs int
		err := f.db.QueryRow(ctx, `SELECT fun_ms,fun_run_count FROM fp.fp_user_daily
			WHERE user_id=$1 AND day=$2::date`, uid, day).Scan(&ms, &runs)
		if err != nil || ms != wantMS || runs != wantRuns {
			t.Fatalf("%s totals = (%d, %d, %v), want (%d, %d)", day, ms, runs, err, wantMS, wantRuns)
		}
	}

	// Concurrent retries of the first report all get the same receipt.
	const retries = 8
	statuses := make(chan int, retries)
	for range retries {
		go func() { statuses <- post(session, uid, 50000, false) }()
	}
	for range retries {
		if code := <-statuses; code != 204 {
			t.Errorf("concurrent report returned %d", code)
		}
	}
	send(40000, false)
	dayTotal("2026-06-08", 127000, 2)
	send(1000000, false) // Clip to 60s of wall time plus the 5s allowance.
	dayTotal("2026-06-08", 142000, 2)
	f.now = f.now.Add(10 * time.Second)
	send(1000000, false)
	dayTotal("2026-06-08", 142000, 2)
	f.now = f.now.Add(15 * time.Second) // 00:00:05 Shanghai.
	send(1000001, false)
	dayTotal("2026-06-09", 25000, 0)
	send(1000001, true) // Same cumulative value as the last periodic report.
	finishedAt := f.now
	f.now = f.now.Add(time.Minute)
	send(1000001, true)
	send(1000100, false) // A late periodic report cannot reopen a finished session.
	dayTotal("2026-06-08", 142000, 2)
	dayTotal("2026-06-09", 25000, 0)
	var counted int
	var lastReported, endedAt time.Time
	var status string
	err = f.db.QueryRow(ctx, `SELECT counted_ms,last_reported_at,ended_at,status FROM fp.fp_plaza_session
		WHERE session_id=$1`, session).Scan(&counted, &lastReported, &endedAt, &status)
	if err != nil || counted != 90000 || status != "ended" || !lastReported.Equal(finishedAt) || !endedAt.Equal(finishedAt) {
		t.Fatalf("session = %d, %s, %v, %v, %v", counted, status, lastReported, endedAt, err)
	}
	var report struct{ Today, Last7Days period19 }
	spriteJSON05(t, spriteRequest05(f.mux, http.MethodGet, reportPath19, uid, "", ""), &report)
	if report.Today.FunMS != 25000 || report.Last7Days.FunMS != 167000 {
		t.Fatalf("parent report today/week funMs = %d/%d", report.Today.FunMS, report.Last7Days.FunMS)
	}
}
