package main

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"

	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/platform/httpsrv"
)

const learner20 int64 = 20

func postStep20(f *planFixture07, user int64, group string, step int, body string) *httptest.ResponseRecorder {
	return spriteRequest05(f.mux, "POST", "/api/onboarding/"+strconv.Itoa(step), user, group, body)
}

func bodies20(f *planFixture07) [7]string {
	return [7]string{1: `{"role":"parent","grade":3}`, 2: fmt.Sprintf(`{"bookId":%q}`, f.first.BookID),
		3: `{"trainerId":"green","skinId":"knight","nickname":" 小林 "}`, 4: `{"cardNo":132}`, 5: `{}`, 6: ""}
}

func profile20(t *testing.T, f *planFixture07, user int64, newUser bool, step int) map[string]any {
	t.Helper()
	p := expectDaily(t, spriteRequest05(f.mux, "GET", "/api/profile", user, "", ""), newUser)
	if p["onboardingStep"] != float64(step) {
		t.Fatalf("user %d onboardingStep = %v, want %d", user, p["onboardingStep"], step)
	}
	return p
}

func concurrentStep20(t *testing.T, f *planFixture07, step int, bodies ...string) map[string]any {
	t.Helper()
	const requests = 10
	start := make(chan struct{})
	replies := make(chan *httptest.ResponseRecorder, requests)
	for i := range requests {
		body := bodies[i%len(bodies)]
		go func() {
			<-start
			replies <- postStep20(f, learner20, "", step, body)
		}()
	}
	close(start)
	var first map[string]any
	for range requests {
		p := expectDaily(t, <-replies, false)
		if first == nil {
			first = p
		} else if !reflect.DeepEqual(p, first) {
			t.Fatalf("concurrent step %d returned different receipts: %v / %v", step, first, p)
		}
	}
	stored := profile20(t, f, learner20, false, step)
	if !reflect.DeepEqual(first, stored) {
		t.Fatalf("step %d receipt = %v, stored profile = %v", step, first, stored)
	}
	return first
}

func restartOnboarding20(t *testing.T, f *planFixture07) profileAPI {
	t.Helper()
	api := testAPI(t)
	api.clock = clock.New(func() time.Time { return f.now })
	f.mux = http.NewServeMux()
	if err := api.setup(&httpsrv.Server{Mux: f.mux}, f.db, nil); err != nil {
		t.Fatal(err)
	}
	return api
}

func Test20SixConcurrentStepsResumeAndReplayOriginalReceipts(t *testing.T) {
	f := settlementFixture10(t, nil)
	bodies := bodies20(f)
	var receipts [7]map[string]any
	dailyError(t, postStep20(f, learner20, "", 2, bodies[2]), 400, "BAD_REQUEST")
	profile20(t, f, learner20, true, 0)
	receipts[1] = concurrentStep20(t, f, 1, bodies[1], `{"role":"parent","grade":4}`)
	if p := receipts[1]; p["experimentGroup"] != "full" || p["role"] != "parent" ||
		(p["grade"] != float64(3) && p["grade"] != float64(4)) {
		t.Fatalf("identity and default group not saved: %v", p)
	}
	dailyError(t, postStep20(f, learner20, "", 2, `{"bookId":"unavailable"}`), 400, "BAD_REQUEST")
	receipts[2] = concurrentStep20(t, f, 2, bodies[2])
	if receipts[2]["bookId"] != f.first.BookID {
		t.Fatalf("selected book = %v", receipts[2]["bookId"])
	}
	// Resume from the persisted cursor using a new service with the same database.
	restartOnboarding20(t, f)
	profile20(t, f, learner20, false, 2)
	receipts[3] = concurrentStep20(t, f, 3, bodies[3])
	if p := receipts[3]; p["trainerId"] != "green" || p["skinId"] != "knight" || p["nickname"] != "小林" {
		t.Fatalf("trainer and nickname not saved: %v", p)
	}
	for _, no := range []int{133, 205, 243, 9999} {
		dailyError(t, postStep20(f, learner20, "", 4, fmt.Sprintf(`{"cardNo":%d}`, no)), 400, "BAD_REQUEST")
	}
	if p := profile20(t, f, learner20, false, 3); p["activeSprite"] != nil {
		t.Fatalf("rejected choices produced an active sprite: %v", p)
	}
	receipts[4] = concurrentStep20(t, f, 4, bodies[4], `{"cardNo":129}`, `{"cardNo":130}`)
	starter, ok := receipts[4]["activeSprite"].(map[string]any)
	if !ok || starter["xp"] != float64(0) || starter["questions"] != float64(0) {
		t.Fatalf("initial active sprite = %v", starter)
	}
	s := start08(t, f, learner20, "onboarding")
	if len(s.Questions) != 3 {
		t.Fatalf("onboarding served %d questions", len(s.Questions))
	}
	save09(t, f, learner20, s, 3, answers09(s)...)
	// Finishing someone else's onboarding and merely saving one's own three
	// answers must not unlock the confirmation or ball grant.
	other := start08(t, f, learner20+1, "onboarding")
	settleSteps08(t, f, learner20+1, other, nil, "")
	dailyError(t, postStep20(f, learner20, "", 5, bodies[5]), 400, "BAD_REQUEST")
	dailyError(t, postStep20(f, learner20, "", 6, bodies[6]), 400, "BAD_REQUEST")
	profile20(t, f, learner20, false, 4)
	var settlement settlementJSON10
	spriteJSON05(t, postSettlement10(f.mux, learner20, s.SessionID), &settlement)
	settlement.expect(t, true, 30, 0)
	receipts[5] = concurrentStep20(t, f, 5, bodies[5])
	receipts[6] = concurrentStep20(t, f, 6, bodies[6])

	var list struct{ Sprites []map[string]any }
	spriteJSON05(t, spriteRequest05(f.mux, "GET", "/api/sprites", learner20, "", ""), &list)
	if len(list.Sprites) != 1 || list.Sprites[0]["spriteId"] != starter["spriteId"] ||
		list.Sprites[0]["speciesNo"] != starter["speciesNo"] || list.Sprites[0]["active"] != true ||
		list.Sprites[0]["xp"] != float64(30) || list.Sprites[0]["questions"] != float64(3) {
		t.Fatalf("completed collection = %v; first grant = %v", list, starter)
	}
	var balls map[string]int
	spriteJSON05(t, spriteRequest05(f.mux, "GET", "/api/balls", learner20, "", ""), &balls)
	if !reflect.DeepEqual(balls, map[string]int{"advanced": 2, "master": 0}) {
		t.Fatalf("completed balance = %v", balls)
	}
	var source, ledgerRows, correctLedgerRows, receiptCount int
	if err := f.db.QueryRow(context.Background(), `SELECT
		(SELECT count(*) FROM fp.fp_sprite WHERE user_id=$1 AND source_type='starter' AND source_ref=user_id::text),
		count(*), count(*) FILTER (WHERE idem_key='onboard:ball' AND ball_kind='advanced' AND delta=2 AND balance_after=2),
		(SELECT count(*) FROM fp.fp_onboarding_receipt WHERE user_id=$1)
		FROM fp.fp_asset_ledger WHERE user_id=$1`, learner20).Scan(&source, &ledgerRows, &correctLedgerRows, &receiptCount); err != nil {
		t.Fatal(err)
	}
	if source != 1 || ledgerRows != 1 || correctLedgerRows != 1 || receiptCount != 6 {
		t.Fatalf("starter, ledger, exact grant, step receipts = %d,%d,%d,%d", source, ledgerRows, correctLedgerRows, receiptCount)
	}

	expectDaily(t, spriteRequest05(f.mux, "PUT", "/api/profile", learner20, "", `{"nickname":"新名字"}`), false)
	for step := 1; step <= 6; step++ {
		replay := expectDaily(t, postStep20(f, learner20, "control", step, bodies[step]), false)
		if !reflect.DeepEqual(replay, receipts[step]) {
			t.Fatalf("step %d replay = %v, original = %v", step, replay, receipts[step])
		}
	}
	if p := profile20(t, f, learner20, false, 6); p["nickname"] != "新名字" {
		t.Fatal("an old receipt replay overwrote later settings")
	}
}

func Test20ControlSkipsAwardsAndKeepsLocalAssignment(t *testing.T) {
	f := settlementFixture10(t, nil)
	body := bodies20(f)
	first := expectDaily(t, postStep20(f, learner20, "control", 1, `{"grade":3}`), false)
	if first["role"] != "student" || first["experimentGroup"] != "control" {
		t.Fatalf("first control profile = %v", first)
	}
	for _, step := range []int{2, 3} {
		expectDaily(t, postStep20(f, learner20, "full", step, body[step]), false)
	}
	before := profile20(t, f, learner20, false, 4)
	if before["experimentGroup"] != "control" || before["activeSprite"] != nil {
		t.Fatalf("saved assignment or skipped starter = %v", before)
	}
	dailyError(t, postStep20(f, learner20, "full", 4, body[4]), 403, "FEATURE_NOT_AVAILABLE")
	dailyError(t, postStep20(f, learner20, "full", 5, body[5]), 400, "BAD_REQUEST")
	s := start08(t, f, learner20, "onboarding")
	settleSteps08(t, f, learner20, s, nil, "")
	var settled settlementJSON10
	spriteJSON05(t, postSettlement10(f.mux, learner20, s.SessionID), &settled)
	settled.expect(t, true, 0, 0)
	p := expectDaily(t, postStep20(f, learner20, "full", 5, body[5]), false)
	if final := profile20(t, f, learner20, false, 6); !reflect.DeepEqual(p, final) || p["activeSprite"] != nil {
		t.Fatalf("control completion = %v, stored = %v", p, final)
	}
	dailyError(t, postStep20(f, learner20, "", 6, body[6]), 403, "FEATURE_NOT_AVAILABLE")
	var sprites, dex, balances, ledger int
	if err := f.db.QueryRow(context.Background(), `SELECT
		(SELECT count(*) FROM fp.fp_sprite WHERE user_id=$1), (SELECT count(*) FROM fp.fp_sprite_dex WHERE user_id=$1),
		(SELECT count(*) FROM fp.fp_ball_balance WHERE user_id=$1), (SELECT count(*) FROM fp.fp_asset_ledger WHERE user_id=$1)`,
		learner20).Scan(&sprites, &dex, &balances, &ledger); err != nil {
		t.Fatal(err)
	}
	if sprites != 0 || dex != 0 || balances != 0 || ledger != 0 {
		t.Fatalf("control sprite, dex, inventory and ledger rows = %d,%d,%d,%d", sprites, dex, balances, ledger)
	}
}

func Test20OnboardingRequiresVerifiedAccountAndGroupsAreLocal(t *testing.T) {
	f := settlementFixture10(t, nil)
	body := `{"grade":3}`
	dailyError(t, postStep20(f, 0, "", 1, body), 401, "SESSION_INVALID")
	dailyError(t, postStep20(f, learner20, "unknown", 1, body), 400, "BAD_REQUEST")
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer fixture-20" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		fmt.Fprint(w, `{"user_id":21,"banned":false}`)
	}))
	defer upstream.Close()
	mux := dailyMux(t, "test", upstream.URL+"/verify", f.db)
	req := httptest.NewRequest("POST", "/api/onboarding/1", strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer fixture-20")
	req.Header.Set("X-User-Id", "20")
	req.Header.Set("X-Experiment-Group", "control")
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	profile := expectDaily(t, rec, false)
	if profile["experimentGroup"] != "full" || !reflect.DeepEqual(profile, profile20(t, f, 21, false, 1)) {
		t.Fatalf("verified account's first step = %v", profile)
	}
	profile20(t, f, learner20, true, 0)
}

func Test20EachCandidateIsSelectableAndRejectedFieldsDoNotAdvance(t *testing.T) {
	f := settlementFixture10(t, nil)
	body := bodies20(f)
	for _, no := range []int{129, 130, 132} {
		user := int64(no)
		for step, bad := range []string{`{"role":"student"}`, `{"bookId":"unpublished"}`,
			`{"trainerId":"green","skinId":"knight","nickname":"  "}`} {
			dailyError(t, postStep20(f, user, "", step+1, bad), 400, "BAD_REQUEST")
			profile20(t, f, user, step == 0, step)
			expectDaily(t, postStep20(f, user, "", step+1, body[step+1]), false)
		}
		p := expectDaily(t, postStep20(f, user, "", 4, fmt.Sprintf(`{"cardNo":%d}`, no)), false)
		active, ok := p["activeSprite"].(map[string]any)
		if !ok || active["speciesNo"] != float64(no) || active["level"] != float64(1) {
			t.Fatalf("selected candidate %d, got %v", no, p["activeSprite"])
		}
	}
}

func Test20FailedReceiptRollsBackAwardsAndInvalidRoundCanFinish(t *testing.T) {
	f := settlementFixture10(t, nil)
	body := bodies20(f)
	for step := 1; step <= 3; step++ {
		expectDaily(t, postStep20(f, learner20, "", step, body[step]), false)
	}
	// Fail the receipt write after the step's effect. The next attempt should
	// resume from the same cursor and be able to grant the original award.
	checkRollback := func(step int) {
		t.Helper()
		ctx := context.Background()
		before := profile20(t, f, learner20, false, step-1)
		if _, err := f.db.Exec(ctx, fmt.Sprintf(
			"ALTER TABLE fp.fp_onboarding_receipt ADD CONSTRAINT test20_fail_receipt CHECK (step <> %d)", step)); err != nil {
			t.Fatal(err)
		}
		dailyError(t, postStep20(f, learner20, "", step, body[step]), 503, "DEPENDENCY_UNAVAILABLE")
		after := profile20(t, f, learner20, false, step-1)
		if !reflect.DeepEqual(before, after) {
			t.Fatalf("failed step %d changed the profile", step)
		}
		if _, err := f.db.Exec(ctx, "ALTER TABLE fp.fp_onboarding_receipt DROP CONSTRAINT test20_fail_receipt"); err != nil {
			t.Fatal(err)
		}
	}
	checkRollback(4)
	var list struct{ Sprites []map[string]any }
	spriteJSON05(t, spriteRequest05(f.mux, "GET", "/api/sprites", learner20, "", ""), &list)
	if len(list.Sprites) != 0 {
		t.Fatalf("failed starter grant left %v", list)
	}
	expectDaily(t, postStep20(f, learner20, "", 4, body[4]), false)
	s := start08(t, f, learner20, "onboarding")
	steps := answers09(s)
	for i := range steps {
		steps[i].ElapsedMS = 100
	}
	save09(t, f, learner20, s, 3, steps...)
	f.now = f.now.Add(time.Second)
	var settlement settlementJSON10
	spriteJSON05(t, postSettlement10(f.mux, learner20, s.SessionID), &settlement)
	settlement.expect(t, false, 0, 0)
	expectDaily(t, postStep20(f, learner20, "", 5, body[5]), false)
	checkRollback(6)
	var balls map[string]int
	spriteJSON05(t, spriteRequest05(f.mux, "GET", "/api/balls", learner20, "", ""), &balls)
	if balls["advanced"] != 0 {
		t.Fatalf("failed ball grant left balance %v", balls)
	}
	expectDaily(t, postStep20(f, learner20, "", 6, body[6]), false)
	profile20(t, f, learner20, false, 6)
}

func Test20RulesReloadPreservesFirstGrantAndAppliesNewCandidatesAndBallCount(t *testing.T) {
	f := settlementFixture10(t, nil)
	api := restartOnboarding20(t, f)
	body := bodies20(f)
	setupTrainer := func(user int64) {
		t.Helper()
		for step := 1; step <= 3; step++ {
			expectDaily(t, postStep20(f, user, "", step, body[step]), false)
		}
	}
	setupTrainer(learner20)
	first := expectDaily(t, postStep20(f, learner20, "", 4, body[4]), false) // chose 132

	cfg := task03Fixture(t)
	cfg["version"], cfg["contentVersion"] = 2, f.a.Version
	tier := task03FreeTier(cfg)
	tier["starterCards"] = []int{129, 130, 133}
	tier["onboardingAdvancedBalls"] = 0
	task03Write(t, os.Getenv("FUN_PRACTICE_CONFIG"), cfg)
	if err := api.rules.Reload(); err != nil {
		t.Fatal(err)
	}
	replay := expectDaily(t, postStep20(f, learner20, "", 4, body[4]), false)
	if !reflect.DeepEqual(replay, first) {
		t.Fatalf("reloading candidates changed the existing grant: %v / %v", replay, first)
	}
	dailyError(t, postStep20(f, learner20, "", 4, `{"cardNo":136}`), 400, "BAD_REQUEST")

	const newUser = learner20 + 1
	setupTrainer(newUser)
	dailyError(t, postStep20(f, newUser, "", 4, body[4]), 400, "BAD_REQUEST")
	p := expectDaily(t, postStep20(f, newUser, "", 4, `{"cardNo":133}`), false)
	if sprite, _ := p["activeSprite"].(map[string]any); sprite["speciesNo"] != float64(133) {
		t.Fatalf("new candidate not assigned: %v", p)
	}
	settleSteps08(t, f, newUser, start08(t, f, newUser, "onboarding"), nil, "")
	for _, step := range []int{5, 6, 6} {
		expectDaily(t, postStep20(f, newUser, "", step, body[step]), false)
	}
	profile20(t, f, newUser, false, 6)
	var granted, balance int
	if err := f.db.QueryRow(context.Background(), `SELECT
		(SELECT count(*) FROM fp.fp_asset_ledger WHERE user_id=$1),
		(SELECT COALESCE(sum(balance),0) FROM fp.fp_ball_balance WHERE user_id=$1)`, newUser).Scan(&granted, &balance); err != nil {
		t.Fatal(err)
	}
	if granted != 0 || balance != 0 {
		t.Fatalf("zero configured balls produced %d ledger rows and balance %d", granted, balance)
	}
}
