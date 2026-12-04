package main

import (
	"context"
	"net/http/httptest"
	"testing"
	"time"

	"xueba.local/server/internal/asset"
)

func setupRun14(t *testing.T, balls int64) (*planFixture07, run13) {
	t.Helper()
	f := settlementFixture10(t, nil)
	ctx := context.Background()
	tx := begin05(t, f.db)
	// Use an SSR starter so the first cage species is always new to the dex.
	id := grant05(t, tx, learner10, 243, "starter", f.now)
	if balls > 0 {
		if _, err := asset.ChangeBalls(ctx, tx, learner10, asset.BallAdvanced, balls, "test", "initial", f.now); err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	selectSprite10(t, f, id)
	return f, startRun13(t, f, learner10)
}

func postCapture14(f *planFixture07, runID string, user int64, group, body string) *httptest.ResponseRecorder {
	return spriteRequest05(f.mux, "POST", runs13+"/"+runID+"/captures", user, group, body)
}

const advanced14 = `{"slot":0,"ballKind":"advanced"}`
const normal14 = `{"slot":0,"ballKind":"normal"}`

type receipt14 struct {
	Slot              int
	BallKind          string
	Probability, Roll float64
	Pity, Hit         bool
	SpriteID          string
}

func receiptFrom14(t *testing.T, rec *httptest.ResponseRecorder) receipt14 {
	t.Helper()
	var receipt receipt14
	spriteJSON05(t, rec, &receipt)
	return receipt
}

// Each fixture owns a fresh database. Compare full rows, including ledger keys,
// dex timestamps, and pity rows which must not be created by a refused throw.
func captureState14(t *testing.T, f *planFixture07) map[string]string {
	t.Helper()
	state := map[string]string{}
	for _, table := range []string{"fp_ball_balance", "fp_asset_ledger", "fp_sprite", "fp_sprite_dex", "fp_capture_pity", "fp_run_capture"} {
		var rows string
		err := f.db.QueryRow(context.Background(), "SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)), '[]')::text FROM fp."+table+" r").Scan(&rows)
		if err != nil {
			t.Fatal(err)
		}
		state[table] = rows
	}
	return state
}

func unchanged14(t *testing.T, f *planFixture07, before map[string]string) {
	t.Helper()
	for table, rows := range captureState14(t, f) {
		if rows != before[table] {
			t.Errorf("%s changed from %s to %s", table, before[table], rows)
		}
	}
}

func Test14ConcurrentCapturesDeductOneBallAndGrantOneSprite(t *testing.T) {
	f, run := setupRun14(t, 1)
	f.now = f.now.Add(30 * time.Second)
	const n = 10
	ready := make(chan struct{}, n)
	gate := make(chan struct{})
	results := make(chan *httptest.ResponseRecorder, n)
	for i := 0; i < n; i++ {
		go func() {
			ready <- struct{}{}
			<-gate
			results <- postCapture14(f, run.RunID, learner10, "", advanced14)
		}()
	}
	for i := 0; i < n; i++ {
		<-ready
	}
	close(gate)
	var first receipt14
	// Drain every request before asserting so cleanup never races a late writer.
	replies := make([]*httptest.ResponseRecorder, n)
	for i := range replies {
		replies[i] = <-results
	}
	for i, rec := range replies {
		got := receiptFrom14(t, rec)
		if i == 0 {
			first = got
		}
		if got != first || got.SpriteID == "" || !got.Hit || got.Pity || got.Slot != 0 || got.BallKind != "advanced" {
			t.Fatalf("request %d: got %+v, first %+v; expected first-run hit", i+1, got, first)
		}
	}
	checkBalls10(t, f, 0, 2) // The initial credit and exactly one debit.
	ctx := context.Background()
	var audit receipt14
	var count int
	err := f.db.QueryRow(ctx, `SELECT count(*) OVER(),slot,ball_kind,probability,roll,pity,hit,sprite_id
		FROM fp.fp_run_capture WHERE run_id=$1`, run.RunID).
		Scan(&count, &audit.Slot, &audit.BallKind, &audit.Probability, &audit.Roll, &audit.Pity, &audit.Hit, &audit.SpriteID)
	if err != nil || count != 1 || audit != first {
		t.Fatalf("audit count=%d receipt=%+v err=%v, want exactly %+v", count, audit, err, first)
	}
	var no, misses int
	err = f.db.QueryRow(ctx, `SELECT s.species_no,p.misses
		FROM fp.fp_sprite s JOIN fp.fp_capture_pity p USING(user_id,species_no)
		JOIN fp.fp_sprite_dex d USING(user_id,species_no)
		WHERE s.user_id=$1 AND s.sprite_id=$2 AND s.source_type='capture' AND s.source_ref=$3
		  AND d.first_owned_at=$4 AND d.first_seen_at=$4`,
		learner10, first.SpriteID, run.RunID+":0", f.now).Scan(&no, &misses)
	if err != nil || no != run.Encounters[0].CardNo || misses != 0 {
		t.Fatalf("capture grant: card=%d misses=%d err=%v", no, misses, err)
	}
	var list struct{ Sprites []struct{ SpriteID string } }
	spriteJSON05(t, spriteRequest05(f.mux, "GET", "/api/sprites", learner10, "", ""), &list)
	if len(list.Sprites) != 2 || list.Sprites[0].SpriteID != first.SpriteID && list.Sprites[1].SpriteID != first.SpriteID {
		t.Fatalf("expected starter and captured sprite in collection before run end: %+v", list)
	}
	// Restarting the run, changing the ball, or losing the first HTTP reply
	// cannot turn the stored capture into a new throw.
	before := captureState14(t, f)
	startRun13(t, f, learner10)
	if got := receiptFrom14(t, postCapture14(f, run.RunID, learner10, "", normal14)); got != first {
		t.Fatalf("closed-run retry got %+v, want %+v", got, first)
	}
	dailyError(t, postCapture14(f, run.RunID, learner10+1, "", normal14), 400, "BAD_REQUEST")
	unchanged14(t, f, before)
}

func Test14ThirtySecondBoundaryAndBeginnerSlot(t *testing.T) {
	f, run := setupRun14(t, 1)
	before := captureState14(t, f)
	f.now = f.now.Add(30*time.Second - time.Microsecond)
	dailyError(t, postCapture14(f, run.RunID, learner10, "", advanced14), 400, "BAD_REQUEST")
	unchanged14(t, f, before)
	f.now = f.now.Add(time.Microsecond)
	got := receiptFrom14(t, postCapture14(f, run.RunID, learner10, "", normal14))
	if !got.Hit || got.SpriteID == "" || got.Pity || got.BallKind != "normal" {
		t.Fatalf("expected beginner slot to hit at exactly 30s: %+v", got)
	}
	checkBalls10(t, f, 1, 1) // Unlimited normal ball leaves inventory unchanged.
}

func Test14ZeroAdvancedBallsDoesNotSpendSlotOrChangeAssets(t *testing.T) {
	f, run := setupRun14(t, 0)
	f.now = f.now.Add(time.Minute)
	before := captureState14(t, f)
	dailyError(t, postCapture14(f, run.RunID, learner10, "", advanced14), 400, "BAD_REQUEST")
	unchanged14(t, f, before)
	if got := receiptFrom14(t, postCapture14(f, run.RunID, learner10, "", normal14)); !got.Hit || got.BallKind != "normal" {
		t.Fatalf("slot not available after refusal: %+v", got)
	}
}

func Test14FailedAuditRollsBackDebitGrantDexAndPity(t *testing.T) {
	f, run := setupRun14(t, 1)
	f.now = f.now.Add(time.Minute)
	ctx := context.Background()
	tx := begin05(t, f.db)
	if err := asset.SetPity(ctx, tx, learner10, run.Encounters[0].CardNo, 4); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	before := captureState14(t, f)
	// The audit insert fails after a guaranteed hit, paid ball and pity reset.
	if _, err := f.db.Exec(ctx, "ALTER TABLE fp.fp_run_capture ADD CONSTRAINT fail_audit14 CHECK (false)"); err != nil {
		t.Fatal(err)
	}
	dailyError(t, postCapture14(f, run.RunID, learner10, "", advanced14), 503, "DEPENDENCY_UNAVAILABLE")
	unchanged14(t, f, before)
	if _, err := f.db.Exec(ctx, "ALTER TABLE fp.fp_run_capture DROP CONSTRAINT fail_audit14"); err != nil {
		t.Fatal(err)
	}
	if got := receiptFrom14(t, postCapture14(f, run.RunID, learner10, "", advanced14)); !got.Hit || got.SpriteID == "" {
		t.Fatalf("retry failed to grant guaranteed capture: %+v", got)
	}
	checkBalls10(t, f, 0, 2)
	var misses int
	if err := f.db.QueryRow(ctx, "SELECT misses FROM fp.fp_capture_pity WHERE user_id=$1 AND species_no=$2", learner10, run.Encounters[0].CardNo).Scan(&misses); err != nil || misses != 0 {
		t.Fatalf("successful retry should reset prior misses: got %d, err %v", misses, err)
	}
}

func Test14CaptureRequiresOwnerAndValidSlotAndBall(t *testing.T) {
	f, run := setupRun14(t, 1)
	f.now = f.now.Add(time.Minute)
	before := captureState14(t, f)
	dailyError(t, postCapture14(f, run.RunID, 0, "", normal14), 401, "SESSION_INVALID")
	dailyError(t, postCapture14(f, run.RunID, learner10+1, "control", normal14), 403, "FEATURE_NOT_AVAILABLE")
	dailyError(t, postCapture14(f, run.RunID, learner10+1, "", normal14), 400, "BAD_REQUEST")
	for name, body := range map[string]string{
		"missing_slot": `{"ballKind":"advanced"}`, "null_slot": `{"slot":null,"ballKind":"advanced"}`,
		"missing_ball": `{"slot":0}`, "unknown_ball": `{"slot":0,"ballKind":"gold"}`,
		"negative_slot": `{"slot":-1,"ballKind":"advanced"}`, "fourth_slot": `{"slot":3,"ballKind":"advanced"}`,
		"choose_target": `{"slot":0,"ballKind":"advanced","cardNo":243}`, "multiple_json": normal14 + "{}",
	} {
		t.Run(name, func(t *testing.T) {
			dailyError(t, postCapture14(f, run.RunID, learner10, "", body), 400, "BAD_REQUEST")
		})
	}
	next := startRun13(t, f, learner10)
	dailyError(t, postCapture14(f, run.RunID, learner10, "", advanced14), 400, "BAD_REQUEST")
	f.now = f.now.Add(21 * time.Minute)
	dailyError(t, postCapture14(f, next.RunID, learner10, "", advanced14), 400, "BAD_REQUEST")
	unchanged14(t, f, before)
}
