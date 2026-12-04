package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"xueba.local/server/internal/asset"
)

var spriteRoutes05 = []struct{ method, path string }{
	{"GET", "/api/sprites"},
	{"PUT", "/api/sprites/active"},
	{"GET", "/api/sprites/dex"},
	{"GET", "/api/balls"},
}

func spriteRequest05(mux *http.ServeMux, method, path string, user int64, group, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if user != 0 {
		req.Header.Set("X-User-Id", strconv.FormatInt(user, 10))
	}
	if group != "" {
		req.Header.Set("X-Experiment-Group", group)
	}
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	return rec
}

func spriteJSON05(t *testing.T, rec *httptest.ResponseRecorder, dest any) {
	t.Helper()
	if rec.Code != http.StatusOK {
		t.Fatalf("unexpected %d: %s", rec.Code, rec.Body)
	}
	if err := json.Unmarshal(rec.Body.Bytes(), dest); err != nil {
		t.Fatal(err)
	}
}

func spriteFixture05(t *testing.T) (*pgxpool.Pool, *http.ServeMux, int64, int64) {
	t.Helper()
	dsn := os.Getenv("FUN_PROFILE_TEST_PG_DSN")
	if dsn == "" {
		t.Skip("requires isolated migrated PostgreSQL")
	}
	db, err := pgxpool.New(context.Background(), dsn)
	if err != nil {
		t.Fatal("invalid test database configuration")
	}
	t.Cleanup(db.Close)
	owner := time.Now().UnixNano()
	other := owner + 1
	t.Cleanup(func() {
		for _, table := range []string{"fp_practice_profile", "fp_asset_ledger", "fp_ball_balance", "fp_sprite_dex", "fp_sprite"} {
			if _, err := db.Exec(context.Background(), "DELETE FROM fp."+table+" WHERE user_id IN ($1, $2)", owner, other); err != nil {
				t.Error(err)
			}
		}
	})
	return db, dailyMux(t, "local", "", db), owner, other
}

func grant05(t *testing.T, tx pgx.Tx, user int64, no int, ref string, at time.Time) string {
	t.Helper()
	id, err := asset.GrantSprite(context.Background(), tx, user, no, "capture", fmt.Sprintf("05:%d:%s", user, ref), at)
	if err != nil {
		t.Fatal(err)
	}
	return id
}

func Test05SpriteRoutesRequireSession(t *testing.T) {
	mux := dailyMux(t, "local", "", nil)
	for _, route := range spriteRoutes05 {
		t.Run(route.path, func(t *testing.T) {
			dailyError(t, spriteRequest05(mux, route.method, route.path, 0, "full", ""), 401, "SESSION_INVALID")
		})
	}
}

func Test05ControlGroupCannotUseSpriteRoutes(t *testing.T) {
	_, mux, user, _ := spriteFixture05(t)
	// Before persistence the local group selects the preview. After the first
	// save the database decides access even if the header claims the full group.
	for _, group := range []string{"control", "full"} {
		if group == "full" {
			expectDaily(t, spriteRequest05(mux, "PUT", "/api/profile", user, "control", `{"nickname":"测试"}`), false)
		}
		for _, route := range spriteRoutes05 {
			t.Run(group+route.path, func(t *testing.T) {
				dailyError(t, spriteRequest05(mux, route.method, route.path, user, group, ""), 403, "FEATURE_NOT_AVAILABLE")
			})
		}
	}
	p := expectDaily(t, spriteRequest05(mux, "GET", "/api/profile", user, "full", ""), false)
	if p["experimentGroup"] != "control" {
		t.Fatalf("saved group changed: %v", p)
	}
}

func begin05(t *testing.T, db *pgxpool.Pool) pgx.Tx {
	t.Helper()
	tx, err := db.Begin(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(context.Background()) })
	return tx
}

func Test05ActiveSpriteAndCollection(t *testing.T) {
	db, mux, user, other := spriteFixture05(t)
	ctx := context.Background()
	at := time.Date(2026, 8, 1, 9, 10, 11, 0, time.UTC)
	expectDaily(t, spriteRequest05(mux, "PUT", "/api/profile", user, "", `{"nickname":"测试"}`), false)
	tx := begin05(t, db)
	first := grant05(t, tx, user, 129, "first", at)
	second := grant05(t, tx, user, 129, "second", at.Add(time.Hour))
	consumed := grant05(t, tx, user, 130, "consumed", at)
	foreign := grant05(t, tx, other, 132, "foreign", at)
	if err := asset.ConsumeSprite(ctx, tx, user, consumed); err != nil {
		t.Fatal(err)
	}
	if _, err := asset.AddExperience(ctx, tx, user, second, 125, []int{100, 200}); err != nil {
		t.Fatal(err)
	}
	if err := asset.AddQuestions(ctx, tx, user, second, 9); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	// The persisted full group also wins when a later local header says control.
	setActive := func(id string) *httptest.ResponseRecorder {
		return spriteRequest05(mux, "PUT", "/api/sprites/active", user, "control", fmt.Sprintf(`{"spriteId":%q}`, id))
	}
	for _, id := range []string{first, second} {
		var reply struct{ SpriteID string }
		spriteJSON05(t, setActive(id), &reply)
		if reply.SpriteID != id {
			t.Fatalf("selected %q, want %q", reply.SpriteID, id)
		}
		p := expectDaily(t, spriteRequest05(mux, "GET", "/api/profile", user, "", ""), false)
		active, _ := p["activeSprite"].(map[string]any)
		if active["spriteId"] != id {
			t.Fatalf("profile hasn't switched to %s: %v", id, p)
		}
	}
	for name, id := range map[string]string{"foreign": foreign, "consumed": consumed, "missing": strings.Repeat("0", 32)} {
		t.Run(name, func(t *testing.T) { dailyError(t, setActive(id), 400, "BAD_REQUEST") })
	}
	// Keep the candidate different from the active ID so a partial update is observable.
	validFirst := fmt.Sprintf(`{"spriteId":%q}`, first)
	for name, body := range map[string]string{
		"empty_body":    "",
		"empty_id":      `{"spriteId":""}`,
		"nul_in_id":     fmt.Sprintf(`{"spriteId":"%s\u0000"}`, first[:31]),
		"unknown_field": fmt.Sprintf(`{"spriteId":%q,"other":true}`, first),
		"multiple_json": validFirst + `{}`,
		"oversize":      validFirst + strings.Repeat(" ", 2048),
	} {
		t.Run(name, func(t *testing.T) {
			dailyError(t, spriteRequest05(mux, "PUT", "/api/sprites/active", user, "", body), 400, "BAD_REQUEST")
		})
	}
	p := expectDaily(t, spriteRequest05(mux, "GET", "/api/profile", user, "", ""), false)
	wantSummary := map[string]any{
		"spriteId": second, "speciesNo": float64(129),
		"level": float64(2), "xp": float64(25), "questions": float64(9),
	}
	if !reflect.DeepEqual(p["activeSprite"], wantSummary) {
		t.Fatalf("after refused switch, active summary = %v, want %v", p["activeSprite"], wantSummary)
	}
	var list struct{ Sprites []map[string]any }
	spriteJSON05(t, spriteRequest05(mux, "GET", "/api/sprites", user, "", ""), &list)
	if len(list.Sprites) != 2 {
		t.Fatalf("want just two owned normal individuals; got %v", list.Sprites)
	}
	found := map[string]bool{}
	for _, row := range list.Sprites {
		id, _ := row["spriteId"].(string)
		if (id != first && id != second) || found[id] {
			t.Fatalf("unexpected or duplicate individual %q", id)
		}
		found[id] = true
		want := map[string]any{
			"speciesNo": float64(129), "sourceType": "capture", "name": "金角甲", "skillName": "金属利刃", "rarity": "R", "attribute": "钢",
			"active": id == second, "level": float64(1), "xp": float64(0), "questions": float64(0),
			"xpToNextLevel": float64(100), "levelMultiplier": float64(1),
		}
		obtained := at
		if id == second {
			want["level"], want["xp"], want["questions"] = float64(2), float64(25), float64(9)
			want["xpToNextLevel"], want["levelMultiplier"] = float64(200), 1.08
			obtained = at.Add(time.Hour)
		}
		for key, value := range want {
			if row[key] != value {
				t.Errorf("%s.%s = %v, want %v", id, key, row[key], value)
			}
		}
		if _, present := row["stats"]; present {
			t.Errorf("unconfigured base statistics appeared in sprite %s", id)
		}
		stamp, _ := row["obtainedAt"].(string)
		when, err := time.Parse(time.RFC3339Nano, stamp)
		if err != nil || !when.Equal(obtained) {
			t.Errorf("%s.obtainedAt = %q, want %v", id, stamp, obtained)
		}
	}
}

func Test05SpriteStatsUseConfiguredRarityAndLevel(t *testing.T) {
	base := map[string]map[string]float64{
		"R":   {"testA": 8, "testB": 16, "testC": 24, "testD": 32},
		"SR":  {"testA": 10, "testB": 20, "testC": 30, "testD": 40},
		"SSR": {"testA": 12, "testB": 24, "testC": 36, "testD": 48},
	}
	cfg := task03Fixture(t)
	tier := task03FreeTier(cfg)
	tier["baseStats"], tier["levelMultiplierStep"] = base, 0.25
	path := filepath.Join(t.TempDir(), "practice.json")
	task03Write(t, path, cfg)
	t.Setenv("FUN_PRACTICE_CONFIG", path)
	db, mux, user, _ := spriteFixture05(t)
	ctx := context.Background()
	tx := begin05(t, db)
	want := map[string]map[string]float64{}
	for _, sample := range []struct {
		rarity     string
		no         int
		xp         int64
		multiplier float64
	}{{"R", 129, 0, 1}, {"SR", 205, 100, 1.25}, {"SSR", 243, 300, 1.5}} {
		id := grant05(t, tx, user, sample.no, sample.rarity, time.Now())
		if _, err := asset.AddExperience(ctx, tx, user, id, sample.xp, []int{100, 200, 300}); err != nil {
			t.Fatal(err)
		}
		want[id] = map[string]float64{}
		for dimension, value := range base[sample.rarity] {
			want[id][dimension] = value * sample.multiplier
		}
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	var list struct {
		Sprites []struct {
			SpriteID string
			Stats    map[string]float64
		}
	}
	spriteJSON05(t, spriteRequest05(mux, "GET", "/api/sprites", user, "", ""), &list)
	if len(list.Sprites) != len(want) {
		t.Fatalf("want %d sprites, got %d", len(want), len(list.Sprites))
	}
	for _, sprite := range list.Sprites {
		expected, ok := want[sprite.SpriteID]
		if !ok || !reflect.DeepEqual(sprite.Stats, expected) {
			t.Fatalf("sprite %s stats = %v, want %v", sprite.SpriteID, sprite.Stats, expected)
		}
		delete(want, sprite.SpriteID)
	}
}

func Test05EmptyCollectionAndBallBalances(t *testing.T) {
	ctx := context.Background()
	db, mux, user, other := spriteFixture05(t)
	var list struct{ Sprites []json.RawMessage }
	spriteJSON05(t, spriteRequest05(mux, "GET", "/api/sprites", user, "", ""), &list)
	if list.Sprites == nil || len(list.Sprites) != 0 {
		t.Fatalf("new collection must be []: %v", list)
	}
	checkBalls := func(wantAdvanced, wantMaster int64) {
		t.Helper()
		var balls map[string]int64
		spriteJSON05(t, spriteRequest05(mux, "GET", "/api/balls", user, "", ""), &balls)
		if !reflect.DeepEqual(balls, map[string]int64{"advanced": wantAdvanced, "master": wantMaster}) {
			t.Fatalf("balls = %v, want advanced=%d master=%d", balls, wantAdvanced, wantMaster)
		}
	}
	checkBalls(0, 0)
	profile := expectDaily(t, spriteRequest05(mux, "GET", "/api/profile", user, "", ""), true)
	if active, present := profile["activeSprite"]; !present || active != nil {
		t.Fatalf("new profile activeSprite = %v, present=%t", active, present)
	}
	tx := begin05(t, db)
	for _, credit := range []struct {
		user   int64
		kind   string
		amount int64
	}{{user, "advanced", 7}, {user, "master", 2}, {other, "master", 10}} {
		if _, err := asset.ChangeBalls(ctx, tx, credit.user, credit.kind, credit.amount, "test05", credit.kind, time.Now()); err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	checkBalls(7, 2)
}

func Test05DexStatesAndSpeciesProgress(t *testing.T) {
	db, mux, user, other := spriteFixture05(t)
	ctx := context.Background()
	tx := begin05(t, db)
	at := time.Now()
	grant05(t, tx, user, 129, "owned-1", at)
	grant05(t, tx, user, 129, "owned-2", at)
	if err := asset.MarkSeen(ctx, tx, user, 130, at); err != nil {
		t.Fatal(err)
	}
	// Seeing or owning a card on another account cannot reveal it here.
	grant05(t, tx, other, 132, "other", at)
	last := grant05(t, tx, user, 133, "last", at)
	if err := asset.ConsumeSprite(ctx, tx, user, last); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}

	var dex struct {
		Cards        []map[string]any
		Owned, Total int
	}
	spriteJSON05(t, spriteRequest05(mux, "GET", "/api/sprites/dex", user, "", ""), &dex)
	// The full catalog is a read-only view even with existing assets and no profile.
	expectDaily(t, spriteRequest05(mux, "GET", "/api/profile", user, "", ""), true)
	catalog := task03Fixture(t)["cards"].([]any)
	if dex.Owned != 1 || dex.Total != 96 || len(dex.Cards) != 96 || len(catalog) != 96 {
		t.Fatalf("collection progress = %d/%d for %d cards", dex.Owned, dex.Total, len(dex.Cards))
	}
	byNumber := map[int]map[string]any{}
	for _, card := range dex.Cards {
		no, ok := card["no"].(float64)
		if !ok || byNumber[int(no)] != nil {
			t.Fatalf("invalid or duplicate card number: %v", card)
		}
		byNumber[int(no)] = card
	}
	for _, source := range catalog {
		wantCard := source.(map[string]any)
		no := int(wantCard["no"].(float64))
		card := byNumber[no]
		for _, key := range []string{"name", "rarity", "attribute", "introduction"} {
			if card[key] != wantCard[key] {
				t.Errorf("card %d.%s = %v, want %v", no, key, card[key], wantCard[key])
			}
		}
		state := "unseen"
		switch no {
		case 129:
			state = "owned"
		case 130, 133:
			state = "seen"
		}
		if card["state"] != state {
			t.Errorf("card %d = %v, want %s", no, card["state"], state)
		}
	}
}

func Test05DexCaptureDisclosure(t *testing.T) {
	for _, custom := range []bool{false, true} {
		name := "defaults"
		if custom {
			name = "changed_config"
		}
		t.Run(name, func(t *testing.T) {
			cfg := task03Fixture(t)
			want := task03FreeTier(cfg)["capture"].(map[string]any)
			if custom {
				want["base"] = map[string]any{"R": 0.5, "SR": 0.35, "SSR": 0.12}
				want["ballMultiplier"] = map[string]any{"normal": 1.1, "advanced": 1.7, "master": 2.7}
				want["minProbability"], want["maxProbability"], want["pityMisses"] = 0.04, 0.92, float64(7)
				path := filepath.Join(t.TempDir(), "practice.json")
				task03Write(t, path, cfg)
				t.Setenv("FUN_PRACTICE_CONFIG", path)
			}
			_, mux, user, _ := spriteFixture05(t)
			var dex struct{ Capture map[string]any }
			spriteJSON05(t, spriteRequest05(mux, "GET", "/api/sprites/dex", user, "", ""), &dex)
			var public struct{ Capture map[string]any }
			spriteJSON05(t, spriteRequest05(mux, "GET", "/api/config", user, "", ""), &public)
			if !reflect.DeepEqual(public.Capture, want) {
				t.Fatalf("public capture config = %v, want %v", public.Capture, want)
			}
			for _, key := range []string{"base", "ballMultiplier", "minProbability", "maxProbability", "pityMisses"} {
				if !reflect.DeepEqual(dex.Capture[key], want[key]) {
					t.Errorf("capture.%s = %v, want %v", key, dex.Capture[key], want[key])
				}
			}
			rule, _ := dex.Capture["pityRule"].(string)
			for _, word := range []string{"同一用户", "同一卡种", "连续", fmt.Sprint(want["pityMisses"]), "未中", "下一次必中", "命中后", "清零"} {
				if !strings.Contains(rule, word) {
					t.Errorf("capture rule %q missing %q", rule, word)
				}
			}
		})
	}
}

func Test14DexShowsCurrentUsersPityBeforeNextThrow(t *testing.T) {
	cfg := task03Fixture(t)
	captureRules := task03FreeTier(cfg)["capture"].(map[string]any)
	captureRules["minProbability"], captureRules["maxProbability"] = 0, 0
	f := settlementFixture10(t, cfg)
	activeSprite10(t, f, "dex-progress", 0)
	run := startRun13(t, f, learner10)
	cardNo := run.Encounters[2].CardNo // Guard cannot match the active R card.
	check := func(user int64, state string, misses int) {
		t.Helper()
		var dex struct {
			Cards []struct {
				No         int
				State      string
				PityMisses *int
			}
		}
		spriteJSON05(t, spriteRequest05(f.mux, "GET", "/api/sprites/dex", user, "", ""), &dex)
		for _, card := range dex.Cards {
			if card.No == cardNo {
				if card.State != state || card.PityMisses == nil || *card.PityMisses != misses {
					t.Fatalf("card %d: got %+v, want %s with %d misses", cardNo, card, state, misses)
				}
				return
			}
		}
		t.Fatalf("missing guard species %d", cardNo)
	}
	check(learner10, "unseen", 0)
	f.now = f.now.Add(time.Minute)
	path := runs13 + "/" + run.RunID + "/captures"
	for range 2 {
		var result struct{ Hit *bool }
		spriteJSON05(t, spriteRequest05(f.mux, "POST", path, learner10, "", `{"slot":2,"ballKind":"normal"}`), &result)
		if result.Hit == nil || *result.Hit {
			t.Fatalf("expected a recorded miss, got %+v", result)
		}
		check(learner10, "seen", 1)
	}
	check(learner10+1, "unseen", 0)
}
