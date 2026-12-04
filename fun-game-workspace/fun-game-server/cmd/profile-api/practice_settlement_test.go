package main

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"xueba.local/server/internal/asset"
	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/platform/httpsrv"
	"xueba.local/server/internal/testdb"
)

const learner10 int64 = 10

// Use the real K22 defaults unless a test supplies changed rules. Optional copies
// of the example book let long-running learners complete more than ten plan days.
func settlementFixture10(t *testing.T, cfg map[string]any, extraBooks ...string) *planFixture07 {
	t.Helper()
	f := &planFixture07{db: testdb.New(t), now: time.Date(2026, 6, 8, 8, 0, 0, 0, time.UTC)}
	f.first = testdb.ReadTextbook(t, "../../config/content/example-textbook.json")
	f.a = content.TextbookCard{BookID: f.first.BookID, Version: testdb.ImportTextbook(t, f.db, f.first), Open: true}
	if cfg == nil {
		cfg = task03Fixture(t)
	}
	published := f.a.Version
	for _, id := range extraBooks {
		book := f.first
		book.BookID = id
		published = testdb.ImportTextbook(t, f.db, book)
	}
	cfg["contentVersion"] = published
	path := filepath.Join(t.TempDir(), "rules.json")
	task03Write(t, path, cfg)
	t.Setenv("FUN_PRACTICE_CONFIG", path)
	t.Setenv("FUN_ENV", "local")
	t.Setenv("FUN_MAIN_BASE_URL", "")
	t.Setenv("FUN_MAIN_INTERNAL_TOKEN", "")
	t.Setenv("ACCOUNT_VERIFY_URL", "")
	api := testAPI(t)
	api.clock = clock.New(func() time.Time { return f.now })
	f.mux = http.NewServeMux()
	if err := api.setup(&httpsrv.Server{Mux: f.mux}, f.db, nil); err != nil {
		t.Fatal(err)
	}
	return f
}

func activeSprite10(t *testing.T, f *planFixture07, ref string, initialXP int64) string {
	t.Helper()
	ctx := context.Background()
	tx := begin05(t, f.db)
	id := grant05(t, tx, learner10, 129, ref, f.now)
	if initialXP > 0 {
		costs := []int{100, 200, 300, 400, 500, 600, 700, 800, 900}
		if _, err := asset.AddExperience(ctx, tx, learner10, id, initialXP, costs); err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	selectSprite10(t, f, id)
	return id
}

func selectSprite10(t *testing.T, f *planFixture07, id string) {
	t.Helper()
	var response struct{ SpriteID string }
	spriteJSON05(t, spriteRequest05(f.mux, "PUT", "/api/sprites/active", learner10, "", fmt.Sprintf(`{"spriteId":%q}`, id)), &response)
	if response.SpriteID != id {
		t.Fatal("switch did not select the requested individual")
	}
}

func saveRound10(t *testing.T, f *planFixture07, kind string, ms int) session08 {
	t.Helper()
	s := start08(t, f, learner10, kind)
	steps := answers09(s)
	for i := range steps {
		steps[i].ElapsedMS = ms
	}
	f.now = f.now.Add(time.Duration(len(steps)*ms) * time.Millisecond)
	save09(t, f, learner10, s, len(steps), steps...)
	return s
}

func postSettlement10(mux *http.ServeMux, user int64, id string) *httptest.ResponseRecorder {
	return spriteRequest05(mux, "POST", sessionsPath08+"/"+id+"/settle", user, "", "")
}

type settlementJSON10 map[string]any

func settle10(t *testing.T, f *planFixture07, s session08) settlementJSON10 {
	t.Helper()
	var result settlementJSON10
	spriteJSON05(t, postSettlement10(f.mux, learner10, s.SessionID), &result)
	return result
}

func (r settlementJSON10) expect(t *testing.T, valid bool, xp, balls int) {
	t.Helper()
	r.fields(t, settlementJSON10{"valid": valid, "xp": float64(xp), "advancedBalls": float64(balls)})
}

func (r settlementJSON10) fields(t *testing.T, want settlementJSON10) {
	t.Helper()
	for field, v := range want {
		if got, ok := r[field]; !ok || !reflect.DeepEqual(got, v) {
			t.Fatalf("settlement %s = %v (present %t), want %v", field, got, ok, v)
		}
	}
}

func checkSprite10(t *testing.T, f *planFixture07, id string, level, xp, questions int) {
	t.Helper()
	var l, x, q int
	if err := f.db.QueryRow(context.Background(), `SELECT level,xp,questions FROM fp.fp_sprite WHERE sprite_id=$1`, id).Scan(&l, &x, &q); err != nil {
		t.Fatal(err)
	}
	if l != level || x != xp || q != questions {
		t.Fatalf("sprite level, XP and questions = (%d,%d,%d), want (%d,%d,%d)", l, x, q, level, xp, questions)
	}
}

func checkBalls10(t *testing.T, f *planFixture07, balls, ledgerRows int) {
	t.Helper()
	var balance, delta, rows int
	if err := f.db.QueryRow(context.Background(), `SELECT
		(SELECT COALESCE(sum(balance),0) FROM fp.fp_ball_balance WHERE user_id=$1 AND ball_kind='advanced'),
		COALESCE(sum(delta),0), count(*) FROM fp.fp_asset_ledger WHERE user_id=$1`, learner10).Scan(&balance, &delta, &rows); err != nil {
		t.Fatal(err)
	}
	if balance != balls || delta != balls || rows != ledgerRows {
		t.Fatalf("advanced balance, ledger total and rows = (%d,%d,%d), want (%d,%d,%d)", balance, delta, rows, balls, balls, ledgerRows)
	}
}

type counters10 struct{ xp, daily, replay, onboarding, studyMS int }

func checkDay10(t *testing.T, f *planFixture07, day string, want counters10) {
	t.Helper()
	var got counters10
	if err := f.db.QueryRow(context.Background(), `SELECT xp_earned,daily_pk_count,replay_pk_count,onboarding_count,study_ms
		FROM fp.fp_user_daily WHERE user_id=$1 AND day=$2::date`, learner10, day).
		Scan(&got.xp, &got.daily, &got.replay, &got.onboarding, &got.studyMS); err != nil {
		t.Fatal(err)
	}
	if got != want {
		t.Fatalf("daily counters on %s = %+v, want %+v", day, got, want)
	}
}

func Test10TenConcurrentSettlementsGrantOnceAndReplayOriginalResult(t *testing.T) {
	f := settlementFixture10(t, nil)
	sprite := activeSprite10(t, f, "first", 0)
	s := saveRound10(t, f, "dailyPk", 2000)
	f.now = f.now.Add(20 * time.Second) // A 40-second round and a 20-second pause.
	const requests = 10
	start := make(chan struct{})
	replies := make(chan *httptest.ResponseRecorder, requests)
	for range requests {
		go func() {
			<-start
			replies <- postSettlement10(f.mux, learner10, s.SessionID)
		}()
	}
	close(start)
	var original settlementJSON10
	for range requests {
		var reply settlementJSON10
		spriteJSON05(t, <-replies, &reply)
		reply.expect(t, true, 100, 2)
		if original == nil {
			original = reply
		} else if !reflect.DeepEqual(original, reply) {
			t.Fatal("concurrent retries returned different settlement results")
		}
	}
	original.fields(t, settlementJSON10{"spriteId": sprite, "levelBefore": float64(1), "levelAfter": float64(2),
		"xpBefore": float64(0), "xpAfter": float64(0), "elapsedMs": float64(40000), "won": true})
	checkDay10(t, f, clock.Day(f.now), counters10{xp: 100, daily: 1, studyMS: 60000})
	checkSprite10(t, f, sprite, 2, 0, 20)
	checkBalls10(t, f, 2, 1)
	// A later retry sees the old receipt even after the user switches sprites
	// and the Shanghai calendar date changes.
	next := activeSprite10(t, f, "other", 0)
	f.now = f.now.AddDate(0, 0, 1)
	if !reflect.DeepEqual(settle10(t, f, s), original) {
		t.Fatal("retry on the next day with another sprite lost the original receipt")
	}
	checkSprite10(t, f, next, 1, 0, 0)
	checkBalls10(t, f, 2, 1)
}

func Test10QuickDailyRoundLeavesRewardAvailable(t *testing.T) {
	f := settlementFixture10(t, nil)
	id := activeSprite10(t, f, "quick", 0)
	s := saveRound10(t, f, "dailyPk", 40) // All 20 submitted steps together take 800ms.
	f.now = f.now.Add(200 * time.Millisecond)
	r := settle10(t, f, s)
	r.expect(t, false, 0, 0)
	r.fields(t, settlementJSON10{"checkedIn": false, "elapsedMs": float64(800)})
	checkBalls10(t, f, 0, 0)
	checkSprite10(t, f, id, 1, 0, 0)
	checkDay10(t, f, clock.Day(f.now), counters10{studyMS: 1000})
	if f.getPlan(t, learner10, "").CompletedToday {
		t.Fatal("invalid round consumed the daily plan")
	}
	next := saveRound10(t, f, "dailyPk", 1500)
	if s.SessionID == next.SessionID {
		t.Fatal("redo must start a fresh round")
	}
	settle10(t, f, next).expect(t, true, 100, 2)
	checkBalls10(t, f, 2, 1)
}

func Test10SixthRoundTruncatesExperienceAtDailyCap(t *testing.T) {
	cfg := task03Fixture(t)
	replay := task03FreeTier(cfg)["rewards"].(map[string]any)["replayPk"].(map[string]any)
	// K22 defaults pay only two replays. Configure this account's test release
	// to pay six replays at 90 XP, leaving the daily cap at the shipped 500.
	replay["dailyLimit"], replay["xp"] = 6, 90
	f := settlementFixture10(t, cfg)
	id := activeSprite10(t, f, "sixth", 0)
	settle10(t, f, saveRound10(t, f, "dailyPk", 1600)).expect(t, true, 100, 2)
	for _, xp := range []int{90, 90, 90, 90, 40, 0} {
		r := settle10(t, f, saveRound10(t, f, "replayPk", 1600))
		r.expect(t, true, xp, 0)
		r.fields(t, settlementJSON10{"dailyCapReached": xp < 90})
	}
	checkDay10(t, f, clock.Day(f.now), counters10{xp: 500, daily: 1, replay: 6, studyMS: 7 * 20 * 1600})
	checkSprite10(t, f, id, 3, 200, 140)
	checkBalls10(t, f, 2, 1)
}

func Test10DistinctSessionsShareOneDailyCapDuringConcurrentSettlement(t *testing.T) {
	cfg := task03Fixture(t)
	task03FreeTier(cfg)["dailyXpCap"] = 115
	f := settlementFixture10(t, cfg)
	id := activeSprite10(t, f, "shared-cap", 0)
	daily := saveRound10(t, f, "dailyPk", 2000)
	intro := saveRound10(t, f, "onboarding", 2000)
	f.now = f.now.Add(time.Hour)
	start := make(chan struct{})
	request := func(s session08) <-chan *httptest.ResponseRecorder {
		response := make(chan *httptest.ResponseRecorder, 1)
		go func() {
			<-start
			response <- postSettlement10(f.mux, learner10, s.SessionID)
		}()
		return response
	}
	a, b := request(daily), request(intro)
	close(start)
	var dailyResult, introResult settlementJSON10
	spriteJSON05(t, <-a, &dailyResult)
	spriteJSON05(t, <-b, &introResult)
	switch dailyResult["xp"] {
	case float64(100):
		dailyResult.expect(t, true, 100, 2)
		introResult.expect(t, true, 15, 0)
	case float64(85):
		dailyResult.expect(t, true, 85, 2)
		introResult.expect(t, true, 30, 0)
	default:
		t.Fatalf("unexpected split between concurrent settlements: daily=%v onboarding=%v", dailyResult["xp"], introResult["xp"])
	}
	// Both hour-long sessions contribute at most thirty minutes each.
	checkDay10(t, f, clock.Day(f.now), counters10{xp: 115, daily: 1, onboarding: 1, studyMS: 3600000})
	checkSprite10(t, f, id, 2, 15, 23)
	checkBalls10(t, f, 2, 1)
}

func Test10DefaultReplayQuotaAndOnboardingGrant(t *testing.T) {
	f := settlementFixture10(t, nil)
	id := activeSprite10(t, f, "quota", 0)
	onboarding := saveRound10(t, f, "onboarding", 1600)
	settle10(t, f, onboarding).expect(t, true, 30, 0)
	settle10(t, f, onboarding).expect(t, true, 30, 0)
	dailyError(t, startRequest08(f.mux, learner10, "onboarding"), 400, "BAD_REQUEST")
	settle10(t, f, saveRound10(t, f, "dailyPk", 1600)).expect(t, true, 100, 2)
	for _, xp := range []int{40, 40, 0} {
		settle10(t, f, saveRound10(t, f, "replayPk", 1600)).expect(t, true, xp, 0)
	}
	checkDay10(t, f, clock.Day(f.now), counters10{xp: 210, daily: 1, replay: 3, onboarding: 1, studyMS: 83 * 1600})
	checkSprite10(t, f, id, 2, 110, 83)
	checkBalls10(t, f, 2, 1)
}

func Test10ChangedActiveSpriteReceivesActualExperienceAndQuestions(t *testing.T) {
	f := settlementFixture10(t, nil)
	old := activeSprite10(t, f, "old", 0)
	s := start08(t, f, learner10, "dailyPk")
	steps := answers09(s)
	for i := range steps {
		if steps[i].IsCorrect != nil {
			*steps[i].IsCorrect = false
		}
	}
	repeat := steps[5]
	if repeat.IsCorrect == nil {
		t.Fatal("expected a graded question to repeat")
	}
	repeat.StepNo, repeat.IsRepeat = 21, true
	f.now = f.now.Add(time.Minute)
	save09(t, f, learner10, s, 20, append(steps, repeat)...)
	active := activeSprite10(t, f, "new", 80)
	r := settle10(t, f, s)
	r.expect(t, true, 100, 2)
	r.fields(t, settlementJSON10{"spriteId": active, "levelBefore": float64(1), "levelAfter": float64(2),
		"xpBefore": float64(80), "xpAfter": float64(80), "accuracy": float64(0)})
	checkSprite10(t, f, old, 1, 0, 0)
	checkSprite10(t, f, active, 2, 80, 21)
}

func Test10MaxLevelKeepsBallsAndUnusedXPAllowance(t *testing.T) {
	f := settlementFixture10(t, nil)
	id := activeSprite10(t, f, "max", 4500)
	r := settle10(t, f, saveRound10(t, f, "dailyPk", 1500))
	r.expect(t, true, 0, 2)
	r.fields(t, settlementJSON10{"maxLevel": true, "levelBefore": float64(10), "levelAfter": float64(10)})
	checkBalls10(t, f, 2, 1)
	checkSprite10(t, f, id, 10, 0, 20)
	checkDay10(t, f, clock.Day(f.now), counters10{daily: 1, studyMS: 30000})
}

func Test10ShanghaiMidnightUsesSettlementDayForLimitsAndDuration(t *testing.T) {
	f := settlementFixture10(t, nil)
	activeSprite10(t, f, "midnight", 0)
	// A nearly exhausted yesterday must not truncate a round credited tomorrow.
	if _, err := f.db.Exec(context.Background(), `INSERT INTO fp.fp_user_daily
		(user_id,day,xp_earned) VALUES ($1,'2026-06-08',499)`, learner10); err != nil {
		t.Fatal(err)
	}
	f.now = time.Date(2026, 6, 8, 15, 59, 0, 0, time.UTC)
	s := saveRound10(t, f, "dailyPk", 2000)
	f.now = time.Date(2026, 6, 8, 16, 1, 0, 0, time.UTC)
	r := settle10(t, f, s)
	r.expect(t, true, 100, 2)
	r.fields(t, settlementJSON10{"dailyCapReached": false})
	checkDay10(t, f, "2026-06-08", counters10{xp: 499})
	checkDay10(t, f, "2026-06-09", counters10{xp: 100, daily: 1, studyMS: 120000})
	var settled time.Time
	if err := f.db.QueryRow(context.Background(), "SELECT settled_at FROM fp.fp_practice_session WHERE session_id=$1", s.SessionID).Scan(&settled); err != nil || !settled.Equal(f.now) {
		t.Fatalf("stored settlement time = %v, want %v, err=%v", settled, f.now, err)
	}
}

func Test10UnavailableSpriteStillGetsBallsAndControlGetsNoAssets(t *testing.T) {
	for _, scenario := range []string{"missing", "consumed", "control"} {
		t.Run(scenario, func(t *testing.T) {
			f := settlementFixture10(t, nil)
			switch scenario {
			case "control":
				expectDaily(t, spriteRequest05(f.mux, "PUT", "/api/profile", learner10, "control", `{"nickname":"对照"}`), false)
			case "consumed":
				// The public exchange path protects the active individual. Point a
				// legacy profile at a legally consumed individual to exercise K47.
				ctx := context.Background()
				tx := begin05(t, f.db)
				id := grant05(t, tx, learner10, 129, "consumed", f.now)
				if err := asset.ConsumeSprite(ctx, tx, learner10, id); err != nil {
					t.Fatal(err)
				}
				if _, err := tx.Exec(ctx, "INSERT INTO fp.fp_practice_profile(user_id,active_sprite) VALUES ($1,$2)", learner10, id); err != nil {
					t.Fatal(err)
				}
				if err := tx.Commit(ctx); err != nil {
					t.Fatal(err)
				}
			}
			r := settle10(t, f, saveRound10(t, f, "dailyPk", 1800))
			if scenario == "control" {
				r.expect(t, true, 0, 0)
				checkBalls10(t, f, 0, 0)
			} else {
				r.expect(t, true, 0, 2)
				r.fields(t, settlementJSON10{"spriteUnavailable": true})
				checkBalls10(t, f, 2, 1)
			}
			checkDay10(t, f, clock.Day(f.now), counters10{daily: 1, studyMS: 36000})
		})
	}
}

func Test10SettlementRequiresOwnerAndCompleteSnapshot(t *testing.T) {
	f := settlementFixture10(t, nil)
	id := activeSprite10(t, f, "snapshot", 0)
	s := start08(t, f, learner10, "dailyPk")
	steps := answers09(s)
	f.now = f.now.Add(time.Minute)
	save09(t, f, learner10, s, 19, steps[:19]...)
	dailyError(t, postSettlement10(f.mux, 0, s.SessionID), 401, "SESSION_INVALID")
	dailyError(t, postSettlement10(f.mux, learner10, s.SessionID), 400, "BAD_REQUEST")
	save09(t, f, learner10, s, 20, steps[19])
	dailyError(t, postSettlement10(f.mux, learner10+1, s.SessionID), 400, "BAD_REQUEST")
	// Simulate inconsistent legacy details after a full cursor was saved.
	ctx := context.Background()
	if _, err := f.db.Exec(ctx, "UPDATE fp.fp_practice_step SET item_id='off-snapshot' WHERE session_id=$1 AND step_no=20", s.SessionID); err != nil {
		t.Fatal(err)
	}
	dailyError(t, postSettlement10(f.mux, learner10, s.SessionID), 400, "BAD_REQUEST")
	checkSprite10(t, f, id, 1, 0, 0)
	checkBalls10(t, f, 0, 0)
	if _, err := f.db.Exec(ctx, "UPDATE fp.fp_practice_step SET item_id=$2 WHERE session_id=$1 AND step_no=20", s.SessionID, steps[19].ItemID); err != nil {
		t.Fatal(err)
	}
	settle10(t, f, s).expect(t, true, 100, 2)
}

func Test10LateWriteFailureRollsEverythingBackBeforeRetry(t *testing.T) {
	f := settlementFixture10(t, nil)
	id := activeSprite10(t, f, "rollback", 0)
	s := saveRound10(t, f, "dailyPk", 2000)
	ctx := context.Background()
	if _, err := f.db.Exec(ctx, `ALTER TABLE fp.fp_practice_session ADD CONSTRAINT fail_test_10 CHECK (status <> 'settled')`); err != nil {
		t.Fatal(err)
	}
	dailyError(t, postSettlement10(f.mux, learner10, s.SessionID), 503, "DEPENDENCY_UNAVAILABLE")
	checkSprite10(t, f, id, 1, 0, 0)
	checkBalls10(t, f, 0, 0)
	var active bool
	var days int
	if err := f.db.QueryRow(ctx, `SELECT status='active' AND settled_at IS NULL AND settlement_result IS NULL,
		(SELECT count(*) FROM fp.fp_user_daily WHERE user_id=$2) FROM fp.fp_practice_session WHERE session_id=$1`, s.SessionID, learner10).Scan(&active, &days); err != nil || !active || days != 0 {
		t.Fatalf("failed transaction left session/daily state: active=%t days=%d err=%v", active, days, err)
	}
	if _, err := f.db.Exec(ctx, "ALTER TABLE fp.fp_practice_session DROP CONSTRAINT fail_test_10"); err != nil {
		t.Fatal(err)
	}
	settle10(t, f, s).expect(t, true, 100, 2)
	checkSprite10(t, f, id, 2, 0, 20)
	checkBalls10(t, f, 2, 1)
	checkDay10(t, f, clock.Day(f.now), counters10{daily: 1, xp: 100, studyMS: 40000})
}

func Test10ElapsedTimeAllowsOnlyPerAttemptRounding(t *testing.T) {
	f := settlementFixture10(t, nil)
	id := activeSprite10(t, f, "rounding", 0)
	begin := f.now
	s := start08(t, f, learner10, "dailyPk")
	steps := answers09(s)
	for i := range steps {
		steps[i].ElapsedMS = 2001
	}
	save09(t, f, learner10, s, 20, steps...)
	// 40,020 reported milliseconds are impossible after only two seconds.
	// Even a 21ms difference exceeds the 20 attempts' rounding allowance.
	for _, wallMS := range []int{2000, 39999} {
		f.now = begin.Add(time.Duration(wallMS) * time.Millisecond)
		dailyError(t, postSettlement10(f.mux, learner10, s.SessionID), 400, "BAD_REQUEST")
		checkSprite10(t, f, id, 1, 0, 0)
		checkBalls10(t, f, 0, 0)
	}
	f.now = begin.Add(40 * time.Second)
	result := settle10(t, f, s)
	result.expect(t, true, 100, 2)
	result.fields(t, settlementJSON10{"elapsedMs": float64(40020)})
	checkDay10(t, f, clock.Day(f.now), counters10{xp: 100, daily: 1, studyMS: 40000})
}
