package main

import (
	"context"
	"fmt"
	"net/http/httptest"
	"reflect"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"xueba.local/server/internal/funrun"
	"xueba.local/server/internal/platform/clock"
)

func Test15CleanupClosesAllExpiredIncludingDeadlineAndKeepsRecentRun(t *testing.T) {
	f := settlementFixture10(t, nil)
	ctx := context.Background()
	serverClock := clock.New(func() time.Time { return f.now })
	checkCleanup := func(want int64) {
		t.Helper()
		count, err := funrun.CloseExpired(ctx, f.db, serverClock)
		if err != nil || count != want {
			t.Fatalf("cleanup at %s closed %d, err=%v, want %d", f.now, count, err, want)
		}
	}

	const second, third = learner10 + 1, learner10 + 2
	for _, uid := range []int64{learner10, second, third} {
		tx := begin05(t, f.db)
		id := grant05(t, tx, uid, 129, "cleanup", f.now)
		if err := tx.Commit(ctx); err != nil {
			t.Fatal(err)
		}
		var selected struct{ SpriteID string }
		spriteJSON05(t, spriteRequest05(f.mux, "PUT", "/api/sprites/active", uid, "", fmt.Sprintf(`{"spriteId":%q}`, id)), &selected)
	}

	f.now = time.Date(2026, 6, 8, 15, 35, 0, 0, time.UTC) // 23:35 in Shanghai
	replaced := startRun13(t, f, learner10)
	f.now = f.now.Add(5 * time.Minute)
	replacedAt := f.now
	old := startRun13(t, f, learner10) // expires at midnight June 9

	f.now = time.Date(2026, 6, 11, 1, 0, 0, 0, time.UTC)
	boundary := startRun13(t, f, second)
	boundaryAt := f.now.Add(20 * time.Minute)
	f.now = f.now.Add(time.Minute)
	recent := startRun13(t, f, third)
	recentAt := f.now.Add(20 * time.Minute)

	f.now = boundaryAt
	checkCleanup(2)
	checkCleanup(0)
	runCounts13(t, f, learner10, 2, "")
	runCounts13(t, f, second, 1, "")
	runCounts13(t, f, third, 1, recent.RunID)
	f.now = recentAt.Add(-time.Microsecond)
	checkCleanup(0)
	f.now = recentAt
	checkCleanup(1)
	checkCleanup(0)

	for _, run := range []struct {
		id  string
		end time.Time
	}{
		{replaced.RunID, replacedAt},
		{old.RunID, replacedAt.Add(20 * time.Minute)},
		{boundary.RunID, boundaryAt},
		{recent.RunID, recentAt},
	} {
		var ended time.Time
		var won *bool
		err := f.db.QueryRow(ctx, "SELECT ended_at, won FROM fp.fp_run WHERE run_id=$1", run.id).Scan(&ended, &won)
		if err != nil || !ended.Equal(run.end) || won != nil {
			t.Fatalf("run %s ended=%s won=%v err=%v, want %s and no outcome", run.id, ended, won, err, run.end)
		}
	}

	type dayStat struct {
		User  int64
		Day   string
		Count int
		MS    int64
	}
	rows, err := f.db.Query(ctx, "SELECT user_id, day::text, fun_run_count, fun_ms FROM fp.fp_user_daily ORDER BY user_id, day")
	if err != nil {
		t.Fatal(err)
	}
	got, err := pgx.CollectRows(rows, pgx.RowToStructByPos[dayStat])
	want := []dayStat{
		{learner10, "2026-06-08", 1, (5 * time.Minute).Milliseconds()},
		{learner10, "2026-06-09", 1, (20 * time.Minute).Milliseconds()},
		{second, "2026-06-11", 1, (20 * time.Minute).Milliseconds()},
		{third, "2026-06-11", 1, (20 * time.Minute).Milliseconds()},
	}
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("daily rows=%+v err=%v, want %+v", got, err, want)
	}
}

func Test15ConcurrentCleanupAndFinishCountTheExpiredRunOnce(t *testing.T) {
	f, run := setupRun14(t, 0)
	started := f.now
	f.now = started.Add(21 * time.Minute)
	ctx := context.Background()
	serverClock := clock.New(func() time.Time { return f.now })

	const workers = 4
	type cleanupResult struct {
		count int64
		err   error
	}
	gate := make(chan struct{})
	cleaned := make(chan cleanupResult, workers)
	finished := make(chan *httptest.ResponseRecorder, 1)
	for i := 0; i < workers; i++ {
		go func() {
			<-gate
			n, err := funrun.CloseExpired(ctx, f.db, serverClock)
			cleaned <- cleanupResult{n, err}
		}()
	}
	go func() {
		<-gate
		finished <- spriteRequest05(f.mux, "POST", runs13+"/"+run.RunID+"/finish", learner10, "", `{"won":true}`)
	}()
	close(gate)
	var total int64
	for i := 0; i < workers; i++ {
		result := <-cleaned
		if result.err != nil {
			t.Errorf("cleanup failed: %v", result.err)
		}
		total += result.count
	}
	var receipt struct {
		Won       *bool
		ElapsedMS int64
	}
	spriteJSON05(t, <-finished, &receipt)
	if total == 0 {
		if receipt.Won == nil || !*receipt.Won {
			t.Fatalf("finish won the race, expected its reported win: %+v", receipt)
		}
	} else if total != 1 || receipt.Won != nil {
		t.Fatalf("cleanup won the race, closed %d and got outcome %v", total, receipt.Won)
	}
	if receipt.ElapsedMS != (20 * time.Minute).Milliseconds() {
		t.Fatalf("expired run duration=%dms", receipt.ElapsedMS)
	}
	runCounts13(t, f, learner10, 1, "")
	checkFunDay13(t, f, clock.Day(started), 1, 20*time.Minute)
}
