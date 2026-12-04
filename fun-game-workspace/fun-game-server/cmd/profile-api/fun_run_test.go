package main

import (
	"context"
	"encoding/hex"
	"fmt"
	"net/http/httptest"
	"reflect"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"xueba.local/server/internal/asset"
	"xueba.local/server/internal/platform/clock"
)

const (
	permission13 = "/api/fun/permission"
	runs13       = "/api/fun/runs"
)

type encounter13 struct {
	Slot       int
	Kind       string
	CardNo     int
	Rarity     string
	Guaranteed bool
}

type run13 struct {
	RunID           string
	LevelMultiplier float64
	Encounters      []encounter13
	RulesVersion    int
}

func decodeRun13(t *testing.T, rec *httptest.ResponseRecorder) run13 {
	t.Helper()
	var run run13
	spriteJSON05(t, rec, &run)
	id, err := hex.DecodeString(run.RunID)
	if err != nil || len(id) != 16 || len(run.Encounters) != 3 {
		t.Fatalf("expected a 128-bit ID and three encounters, got %+v", run)
	}
	return run
}

func startRun13(t *testing.T, f *planFixture07, user int64) run13 {
	t.Helper()
	return decodeRun13(t, spriteRequest05(f.mux, "POST", runs13, user, "", ""))
}

func runCounts13(t *testing.T, f *planFixture07, user int64, wantTotal int, wantActive string) {
	t.Helper()
	var total, active int
	var activeID string
	err := f.db.QueryRow(context.Background(), `
		SELECT count(*), count(*) FILTER (WHERE ended_at IS NULL),
		       COALESCE(min(run_id) FILTER (WHERE ended_at IS NULL), '')
		FROM fp.fp_run WHERE user_id=$1`, user).Scan(&total, &active, &activeID)
	wantCount := 0
	if wantActive != "" {
		wantCount = 1
	}
	if err != nil || total != wantTotal || active != wantCount || activeID != wantActive {
		t.Fatalf("user %d: rows=%d active=%d id=%q err=%v, want %d / %d / %q",
			user, total, active, activeID, err, wantTotal, wantCount, wantActive)
	}
}

func Test13FunRoutesRequireSession(t *testing.T) {
	mux := dailyMux(t, "local", "", nil)
	dailyError(t, spriteRequest05(mux, "GET", permission13, 0, "", ""), 401, "SESSION_INVALID")
	dailyError(t, spriteRequest05(mux, "POST", runs13, 0, "", ""), 401, "SESSION_INVALID")
}

func Test13PermissionAndControlGroup(t *testing.T) {
	f := settlementFixture10(t, nil)
	var permission struct{ Allowed bool }
	spriteJSON05(t, spriteRequest05(f.mux, "GET", permission13, learner10, "", ""), &permission)
	if !permission.Allowed {
		t.Fatal("full user should have permission before choosing a sprite")
	}
	control := learner10 + 1
	for _, header := range []string{"control", "full"} {
		if header == "full" {
			expectDaily(t, spriteRequest05(f.mux, "PUT", "/api/profile", control, "control", `{"nickname":"对照"}`), false)
		}
		dailyError(t, spriteRequest05(f.mux, "GET", permission13, control, header, ""), 403, "FEATURE_NOT_AVAILABLE")
		dailyError(t, spriteRequest05(f.mux, "POST", runs13, control, header, "{}"), 403, "FEATURE_NOT_AVAILABLE")
	}
	runCounts13(t, f, control, 0, "")
	runCounts13(t, f, learner10, 0, "")
}

func Test13StartRequiresLiveSelectedSprite(t *testing.T) {
	f := settlementFixture10(t, nil)
	reject := func() {
		t.Helper()
		dailyError(t, spriteRequest05(f.mux, "POST", runs13, learner10, "", ""), 400, "BAD_REQUEST")
		runCounts13(t, f, learner10, 0, "")
	}
	reject()
	expectDaily(t, spriteRequest05(f.mux, "PUT", "/api/profile", learner10, "", `{"nickname":"测试"}`), false)
	reject()
	ctx := context.Background()
	tx := begin05(t, f.db)
	id := grant05(t, tx, learner10, 130, "consumed", f.now)
	if err := asset.ConsumeSprite(ctx, tx, learner10, id); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	// Model a stale selection while retaining the database's ownership constraint.
	if _, err := f.db.Exec(ctx, "UPDATE fp.fp_practice_profile SET active_sprite=$2 WHERE user_id=$1", learner10, id); err != nil {
		t.Fatal(err)
	}
	reject()
	activeSprite10(t, f, "valid", 0)
	if !startRun13(t, f, learner10).Encounters[0].Guaranteed {
		t.Fatal("rejected starts consumed the first-run guarantee")
	}
}

func Test13SnapshotSurvivesLevelChangeAndSpriteSwitch(t *testing.T) {
	cfg := task03Fixture(t)
	cfg["version"] = 13
	task03FreeTier(cfg)["levelMultiplierStep"] = 0.25
	f := settlementFixture10(t, cfg)
	oldSprite := activeSprite10(t, f, "first", 100)
	first := startRun13(t, f, learner10)
	if first.LevelMultiplier != 1.25 || first.RulesVersion != 13 {
		t.Fatalf("level 2 using configured rules: %+v", first)
	}
	catalog := map[int]string{}
	for _, row := range cfg["cards"].([]any) {
		card := row.(map[string]any)
		catalog[int(card["no"].(float64))] = card["rarity"].(string)
	}
	for i, e := range first.Encounters {
		kind := []string{"cage", "cage", "guard"}[i]
		validRarity := e.Rarity == "SR" || kind == "guard" && e.Rarity == "SSR" || kind == "cage" && e.Rarity == "R"
		if e.Slot != i || e.Kind != kind || !validRarity || catalog[e.CardNo] != e.Rarity || e.Guaranteed != (i == 0) {
			t.Fatalf("unexpected first-run encounter at index %d: %+v", i, e)
		}
	}
	tx := begin05(t, f.db)
	ctx := context.Background()
	if _, err := asset.AddExperience(ctx, tx, learner10, oldSprite, 200, []int{100, 200, 300}); err != nil {
		t.Fatal(err)
	}
	nextSprite := grant05(t, tx, learner10, 205, "next", f.now)
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	selectSprite10(t, f, nextSprite)
	second := decodeRun13(t, spriteRequest05(f.mux, "POST", runs13, learner10, "", "{}"))
	if second.RunID == first.RunID || second.LevelMultiplier != 1 {
		t.Fatalf("new run uses the newly selected level 1 sprite: %+v", second)
	}
	for _, e := range second.Encounters {
		if e.Guaranteed {
			t.Fatalf("repeated start marked another guaranteed slot: %+v", e)
		}
	}
	for _, sample := range []struct {
		run       run13
		no, level int
		beginner  bool
	}{{first, 129, 2, true}, {second, 205, 1, false}} {
		var no, level, version int
		var beginner bool
		var encounters []encounter13
		err := f.db.QueryRow(ctx, `SELECT species_no, level, rules_version, first_run, encounters
			FROM fp.fp_run WHERE run_id=$1 AND user_id=$2`, sample.run.RunID, learner10).Scan(&no, &level, &version, &beginner, &encounters)
		if err != nil || no != sample.no || level != sample.level || version != 13 || beginner != sample.beginner || !reflect.DeepEqual(encounters, sample.run.Encounters) {
			t.Fatalf("saved run %s: card=%d level=%d rules=%d first=%t encounters=%v err=%v", sample.run.RunID, no, level, version, beginner, encounters, err)
		}
	}
	runCounts13(t, f, learner10, 2, second.RunID)
}

func checkFunDay13(t *testing.T, f *planFixture07, day string, wantCount int, wantTime time.Duration) {
	t.Helper()
	var count int
	var ms int64
	err := f.db.QueryRow(context.Background(), `SELECT COALESCE(sum(fun_run_count), 0), COALESCE(sum(fun_ms), 0)
		FROM fp.fp_user_daily WHERE user_id=$1 AND day=$2`, learner10, day).Scan(&count, &ms)
	if err != nil || count != wantCount || ms != wantTime.Milliseconds() {
		t.Fatalf("daily stats for %s: count=%d time=%dms err=%v, want %d / %dms", day, count, ms, err, wantCount, wantTime.Milliseconds())
	}
}

func Test13ReplacementClosesOnceAndCapsAtTwentyMinutes(t *testing.T) {
	f := settlementFixture10(t, nil)
	activeSprite10(t, f, "one", 0)
	f.now = time.Date(2026, 6, 8, 15, 35, 0, 0, time.UTC) // 23:35 in Shanghai
	begin := f.now
	first := startRun13(t, f, learner10)
	f.now = f.now.Add(40 * time.Minute)
	second := startRun13(t, f, learner10)
	f.now = f.now.Add(75 * time.Second)
	last := startRun13(t, f, learner10)
	for _, row := range []struct {
		id  string
		end time.Time
	}{{first.RunID, begin.Add(20 * time.Minute)}, {second.RunID, f.now}} {
		var end time.Time
		err := f.db.QueryRow(context.Background(), "SELECT ended_at FROM fp.fp_run WHERE run_id=$1", row.id).Scan(&end)
		if err != nil || !row.end.Equal(end) {
			t.Fatalf("replaced run %s ended at %s, err=%v, want %s", row.id, end, err, row.end)
		}
	}
	runCounts13(t, f, learner10, 3, last.RunID)
	checkFunDay13(t, f, clock.Day(begin), 1, 20*time.Minute)
	checkFunDay13(t, f, clock.Day(f.now), 1, 75*time.Second)
}

func Test13ConcurrentStartsLeaveOnlyLatestPerUser(t *testing.T) {
	f := settlementFixture10(t, nil)
	// A start waiting on the account lock must see the preceding commit even
	// when the deployment defaults to a transaction-wide snapshot.
	dbName := pgx.Identifier{f.db.Config().ConnConfig.Database}.Sanitize()
	if _, err := f.db.Exec(context.Background(), "ALTER DATABASE "+dbName+" SET default_transaction_isolation='repeatable read'"); err != nil {
		t.Fatal(err)
	}
	f.db.Reset()
	activeSprite10(t, f, "concurrent", 0)
	ctx := context.Background()
	tx := begin05(t, f.db)
	other := learner10 + 1
	otherSprite := grant05(t, tx, other, 130, "other", f.now)
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	var selection struct{ SpriteID string }
	spriteJSON05(t, spriteRequest05(f.mux, "PUT", "/api/sprites/active", other, "", fmt.Sprintf(`{"spriteId":%q}`, otherSprite)), &selection)
	otherRun := startRun13(t, f, other)
	const n = 10
	gate := make(chan struct{})
	results := make(chan *httptest.ResponseRecorder, n)
	for i := 0; i < n; i++ {
		go func() {
			<-gate
			results <- spriteRequest05(f.mux, "POST", runs13, learner10, "", "{}")
		}()
	}
	close(gate)
	ids := map[string]bool{}
	first := 0
	for i := 0; i < n; i++ {
		run := decodeRun13(t, <-results)
		ids[run.RunID] = true
		if run.Encounters[0].Guaranteed {
			first++
		}
	}
	if len(ids) != n || first != 1 || !otherRun.Encounters[0].Guaranteed {
		t.Fatalf("%d concurrent IDs, %d first runs; other user's first slot %+v", len(ids), first, otherRun.Encounters[0])
	}
	var active string
	if err := f.db.QueryRow(ctx, "SELECT run_id FROM fp.fp_run WHERE user_id=$1 AND ended_at IS NULL", learner10).Scan(&active); err != nil || !ids[active] {
		t.Fatalf("active run %q was not returned by any start: %v", active, err)
	}
	runCounts13(t, f, learner10, n, active)
	checkFunDay13(t, f, clock.Day(f.now), n-1, 0)
	latest := startRun13(t, f, learner10)
	runCounts13(t, f, learner10, n+1, latest.RunID)
	runCounts13(t, f, other, 1, otherRun.RunID)
}

func Test13FailedReplacementPreservesOldRunAndStatistics(t *testing.T) {
	f := settlementFixture10(t, nil)
	activeSprite10(t, f, "rollback", 0)
	old := startRun13(t, f, learner10)
	f.now = f.now.Add(90 * time.Second)
	ctx := context.Background()
	// The old row can close, but the final insert must fail.
	if _, err := f.db.Exec(ctx, `ALTER TABLE fp.fp_run ADD CONSTRAINT reject_open_13 CHECK (ended_at IS NOT NULL) NOT VALID`); err != nil {
		t.Fatal(err)
	}
	dailyError(t, spriteRequest05(f.mux, "POST", runs13, learner10, "", ""), 503, "DEPENDENCY_UNAVAILABLE")
	runCounts13(t, f, learner10, 1, old.RunID)
	checkFunDay13(t, f, clock.Day(f.now), 0, 0)
	if _, err := f.db.Exec(ctx, "ALTER TABLE fp.fp_run DROP CONSTRAINT reject_open_13"); err != nil {
		t.Fatal(err)
	}
	retry := startRun13(t, f, learner10)
	runCounts13(t, f, learner10, 2, retry.RunID)
	checkFunDay13(t, f, clock.Day(f.now), 1, 90*time.Second)
}

func Test13ClientCannotChooseEncountersOrReplaceRunWithInvalidBody(t *testing.T) {
	f := settlementFixture10(t, nil)
	activeSprite10(t, f, "server-owned", 0)
	old := startRun13(t, f, learner10)
	f.now = f.now.Add(time.Minute)
	for _, sample := range []struct{ name, body string }{
		{"seed", `{"seed":1234}`},
		{"encounters", `{"encounters":[{"slot":0,"cardNo":243,"guaranteed":true}]}`},
		{"trailing_json", `{}{}`},
	} {
		t.Run(sample.name, func(t *testing.T) {
			dailyError(t, spriteRequest05(f.mux, "POST", runs13, learner10, "", sample.body), 400, "BAD_REQUEST")
			runCounts13(t, f, learner10, 1, old.RunID)
			checkFunDay13(t, f, clock.Day(f.now), 0, 0)
		})
	}
}
