package main

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	"xueba.local/server/internal/asset"
	"xueba.local/server/internal/platform/clock"
)

type finishSprite15 struct {
	SpriteID string
	CardNo   int
}

func postFinish15(f *planFixture07, runID string, user int64, group, body string) *httptest.ResponseRecorder {
	return spriteRequest05(f.mux, "POST", runs13+"/"+runID+"/finish", user, group, body)
}

func checkReceipt15(t *testing.T, rec *httptest.ResponseRecorder, won string, elapsed time.Duration, sprites ...finishSprite15) {
	t.Helper()
	var got struct {
		Won       json.RawMessage
		ElapsedMS int64
		Sprites   []finishSprite15
	}
	spriteJSON05(t, rec, &got)
	if string(got.Won) != won || got.ElapsedMS != elapsed.Milliseconds() || got.Sprites == nil || !slices.Equal(got.Sprites, sprites) {
		t.Fatalf("finish receipt %s, want won=%s, elapsedMs=%d, sprites=%v", rec.Body, won, elapsed.Milliseconds(), sprites)
	}
}

func Test15FinishPersistsWinLossAndQuit(t *testing.T) {
	f := settlementFixture10(t, nil)
	activeSprite10(t, f, "outcomes", 0)
	const elapsed = 54*time.Second + 567*time.Millisecond
	for i, outcome := range []string{"true", "false", "null"} {
		run := startRun13(t, f, learner10)
		f.now = f.now.Add(elapsed)
		checkReceipt15(t, postFinish15(f, run.RunID, learner10, "", `{"won":`+outcome+`}`), outcome, elapsed)
		var ended time.Time
		var saved string
		if err := f.db.QueryRow(context.Background(), `SELECT ended_at, COALESCE(won::text, 'null')
			FROM fp.fp_run WHERE run_id=$1`, run.RunID).Scan(&ended, &saved); err != nil || !ended.Equal(f.now) || saved != outcome {
			t.Fatalf("run %s: ended=%v won=%s err=%v, want %v and %s", run.RunID, ended, saved, err, f.now, outcome)
		}
		checkFunDay13(t, f, clock.Day(f.now), i+1, time.Duration(i+1)*elapsed)
	}
}

func Test15ReceiptListsOnlySpritesCaughtInThisRunInSlotOrder(t *testing.T) {
	cfg := task03Fixture(t)
	rules := task03FreeTier(cfg)["capture"].(map[string]any)
	rules["minProbability"], rules["maxProbability"] = 0, 0
	f := settlementFixture10(t, cfg)
	activeSprite10(t, f, "starter", 0)
	run := startRun13(t, f, learner10)
	f.now = f.now.Add(time.Minute)

	// The guard gets a pity hit, the beginner cage is guaranteed, and the
	// remaining cage uses the configured zero probability.
	ctx := context.Background()
	tx := begin05(t, f.db)
	if err := asset.SetPity(ctx, tx, learner10, run.Encounters[2].CardNo, 10); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	guard := receiptFrom14(t, postCapture14(f, run.RunID, learner10, "", `{"slot":2,"ballKind":"normal"}`))
	cage := receiptFrom14(t, postCapture14(f, run.RunID, learner10, "", normal14))
	miss := receiptFrom14(t, postCapture14(f, run.RunID, learner10, "", `{"slot":1,"ballKind":"normal"}`))
	if !guard.Hit || !cage.Hit || miss.Hit || cage.SpriteID == "" || guard.SpriteID == "" || cage.SpriteID == guard.SpriteID {
		t.Fatalf("expected two individual captures and one miss, got %+v %+v %+v", guard, cage, miss)
	}
	sprites := []finishSprite15{{cage.SpriteID, run.Encounters[0].CardNo}, {guard.SpriteID, run.Encounters[2].CardNo}}
	checkReceipt15(t, postFinish15(f, run.RunID, learner10, "", `{"won":true}`), "true", time.Minute, sprites...)

	next := startRun13(t, f, learner10)
	f.now = f.now.Add(time.Minute)
	checkReceipt15(t, postFinish15(f, next.RunID, learner10, "", `{"won":false}`), "false", time.Minute)
	checkReceipt15(t, postFinish15(f, run.RunID, learner10, "", `{"won":false}`), "true", time.Minute, sprites...)
}

func Test15FinishedRunRejectsNewCaptureAndReplaysCommittedThrow(t *testing.T) {
	f, run := setupRun14(t, 2)
	f.now = f.now.Add(time.Minute)
	first := receiptFrom14(t, postCapture14(f, run.RunID, learner10, "", advanced14))
	if !first.Hit || first.SpriteID == "" {
		t.Fatalf("first-run cage did not yield an individual: %+v", first)
	}
	checkReceipt15(t, postFinish15(f, run.RunID, learner10, "", `{"won":true}`), "true", time.Minute,
		finishSprite15{first.SpriteID, run.Encounters[0].CardNo})
	before := captureState14(t, f)
	dailyError(t, postCapture14(f, run.RunID, learner10, "", `{"slot":1,"ballKind":"advanced"}`), 400, "BAD_REQUEST")
	if replay := receiptFrom14(t, postCapture14(f, run.RunID, learner10, "", normal14)); replay != first {
		t.Fatalf("closed-run capture retry = %+v, want %+v", replay, first)
	}
	unchanged14(t, f, before)
}

func Test15LateFinishCapsAtTwentyMinutesOnEffectiveShanghaiDay(t *testing.T) {
	f := settlementFixture10(t, nil)
	activeSprite10(t, f, "midnight", 0)
	// Shanghai 23:35. The timeout falls before midnight, the report after.
	f.now = time.Date(2026, 6, 8, 15, 35, 0, 0, time.UTC)
	start := f.now
	run := startRun13(t, f, learner10)
	f.now = start.Add(40 * time.Minute)
	checkReceipt15(t, postFinish15(f, run.RunID, learner10, "", `{"won":true}`), "true", 20*time.Minute)
	var ended time.Time
	if err := f.db.QueryRow(context.Background(), "SELECT ended_at FROM fp.fp_run WHERE run_id=$1", run.RunID).Scan(&ended); err != nil || !ended.Equal(start.Add(20*time.Minute)) {
		t.Fatalf("end = %v err=%v, want start plus exactly 20m", ended, err)
	}
	checkFunDay13(t, f, "2026-06-08", 1, 20*time.Minute)
	checkFunDay13(t, f, "2026-06-09", 0, 0)

	// The next run crosses a Shanghai midnight before its deadline.
	f.now = time.Date(2026, 6, 9, 15, 59, 0, 0, time.UTC)
	run = startRun13(t, f, learner10)
	f.now = f.now.Add(2 * time.Minute)
	checkReceipt15(t, postFinish15(f, run.RunID, learner10, "", `{"won":false}`), "false", 2*time.Minute)
	checkFunDay13(t, f, "2026-06-09", 0, 0)
	checkFunDay13(t, f, "2026-06-10", 1, 2*time.Minute)
}

func Test15ConcurrentFinishCountsOneRunAndOneDuration(t *testing.T) {
	f, run := setupRun14(t, 0)
	const elapsed = 90 * time.Second
	f.now = f.now.Add(elapsed)
	const n = 10
	gate := make(chan struct{})
	results := make(chan *httptest.ResponseRecorder, n)
	for i := 0; i < n; i++ {
		go func() {
			<-gate
			results <- postFinish15(f, run.RunID, learner10, "", `{"won":false}`)
		}()
	}
	close(gate)
	replies := make([]*httptest.ResponseRecorder, n)
	for i := range replies {
		replies[i] = <-results
	}
	for _, rec := range replies {
		checkReceipt15(t, rec, "false", elapsed)
	}
	f.now = f.now.Add(5 * time.Minute)
	checkReceipt15(t, postFinish15(f, run.RunID, learner10, "", `{"won":true}`), "false", elapsed)
	checkFunDay13(t, f, clock.Day(f.now), 1, elapsed)
}

func Test15FinishChecksSessionGroupOwnerAndBody(t *testing.T) {
	f, run := setupRun14(t, 0)
	dailyError(t, postFinish15(f, run.RunID, 0, "", `{"won":true}`), 401, "SESSION_INVALID")
	dailyError(t, postFinish15(f, run.RunID, learner10+1, "control", `{"won":true}`), 403, "FEATURE_NOT_AVAILABLE")
	dailyError(t, postFinish15(f, run.RunID, learner10+1, "", `{"won":true}`), 400, "BAD_REQUEST")
	for _, body := range []string{`{}`, `null`, `{"won":"false"}`, `{"won":true,"elapsedMs":1}`, `{"won":true}{}`} {
		dailyError(t, postFinish15(f, run.RunID, learner10, "", body), 400, "BAD_REQUEST")
	}
	runCounts13(t, f, learner10, 1, run.RunID)
	checkFunDay13(t, f, clock.Day(f.now), 0, 0)
}

func Test15FailedStatisticsWriteLeavesRunOpenForRetry(t *testing.T) {
	f, run := setupRun14(t, 0)
	ctx := context.Background()
	if _, err := f.db.Exec(ctx, `ALTER TABLE fp.fp_user_daily ADD CONSTRAINT fail_finish15 CHECK (fun_run_count=0)`); err != nil {
		t.Fatal(err)
	}
	f.now = f.now.Add(time.Minute)
	dailyError(t, postFinish15(f, run.RunID, learner10, "", `{"won":false}`), 503, "DEPENDENCY_UNAVAILABLE")
	runCounts13(t, f, learner10, 1, run.RunID)
	checkFunDay13(t, f, clock.Day(f.now), 0, 0)
	if _, err := f.db.Exec(ctx, "ALTER TABLE fp.fp_user_daily DROP CONSTRAINT fail_finish15"); err != nil {
		t.Fatal(err)
	}
	f.now = f.now.Add(time.Minute)
	checkReceipt15(t, postFinish15(f, run.RunID, learner10, "", `{"won":true}`), "true", 2*time.Minute)
	checkFunDay13(t, f, clock.Day(f.now), 1, 2*time.Minute)
}
