package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"xueba.local/server/internal/asset"
	"xueba.local/server/internal/testdb"
)

const owner16 int64 = 16

type exchangeRequest16 struct {
	Materials []string `json:"materialSpriteIds"`
	Target    int      `json:"targetCardNo"`
}

type exchangeReceipt16 struct {
	SpriteID string
	CardNo   int
}

func postExchange16(mux *http.ServeMux, user int64, key string, body exchangeRequest16) *httptest.ResponseRecorder {
	b, err := json.Marshal(body)
	if err != nil {
		panic(err)
	}
	req := httptest.NewRequest("POST", "/api/sprites/exchange", bytes.NewReader(b))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-User-Id", strconv.FormatInt(user, 10))
	if key != "" {
		req.Header.Set("Idempotency-Key", key)
	}
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	return rec
}

func markSeen16(t *testing.T, tx pgx.Tx, uid int64, target int) {
	t.Helper()
	if err := asset.MarkSeen(context.Background(), tx, uid, target, time.Now()); err != nil {
		t.Fatal(err)
	}
}

// Start with exactly one extra specimen of each material species.
// Mixing species of the same rarity is a valid exchange.
func seedExchange16(t *testing.T, db *pgxpool.Pool, uid int64, species []int, target int) (exchangeRequest16, []string) {
	t.Helper()
	tx := begin05(t, db)
	b := exchangeRequest16{Target: target}
	reserve := map[int]bool{}
	var kept []string
	for i, no := range species {
		if !reserve[no] {
			kept = append(kept, grant05(t, tx, uid, no, fmt.Sprintf("reserve-%d", no), time.Now()))
			reserve[no] = true
		}
		b.Materials = append(b.Materials, grant05(t, tx, uid, no, fmt.Sprintf("material-%d", i), time.Now()))
	}
	markSeen16(t, tx, uid, target)
	if err := tx.Commit(context.Background()); err != nil {
		t.Fatal(err)
	}
	return b, kept
}

// Snapshot both accounts' complete assets to detect partial consumption,
// ownership changes, or a write to the wrong user's materials.
func exchangeState16(t *testing.T, db *pgxpool.Pool) string {
	t.Helper()
	var state string
	err := db.QueryRow(context.Background(), `SELECT jsonb_build_array(
		(SELECT jsonb_agg(to_jsonb(s) ORDER BY sprite_id) FROM fp.fp_sprite s),
		(SELECT jsonb_agg(to_jsonb(d) ORDER BY user_id, species_no) FROM fp.fp_sprite_dex d),
		(SELECT jsonb_agg(to_jsonb(p) ORDER BY user_id) FROM fp.fp_practice_profile p))::text`).Scan(&state)
	if err != nil {
		t.Fatal(err)
	}
	return state
}

func unchangedExchange16(t *testing.T, db *pgxpool.Pool, before string) {
	t.Helper()
	if got := exchangeState16(t, db); got != before {
		t.Fatalf("assets after request = %s; before = %s", got, before)
	}
}

func checkExchange16(t *testing.T, db *pgxpool.Pool, uid int64, key string, body exchangeRequest16, kept []string, rec *httptest.ResponseRecorder) exchangeReceipt16 {
	t.Helper()
	var reply exchangeReceipt16
	spriteJSON05(t, rec, &reply)
	if len(reply.SpriteID) != 32 || reply.CardNo != body.Target {
		t.Fatalf("unexpected receipt %+v for target %d", reply, body.Target)
	}
	var spent, remaining, awarded, owned int
	err := db.QueryRow(context.Background(), `SELECT
		count(*) FILTER (WHERE sprite_id=ANY($2) AND status='consumed'),
		count(*) FILTER (WHERE sprite_id=ANY($3) AND status='normal'),
		count(*) FILTER (WHERE source_type='exchange'),
		count(*) FILTER (WHERE sprite_id=$4 AND source_type='exchange' AND source_ref=$5
			AND species_no=$6 AND status='normal' AND level=1 AND xp=0 AND EXISTS
			(SELECT 1 FROM fp.fp_sprite_dex WHERE user_id=$1 AND species_no=$6 AND first_owned_at IS NOT NULL))
		FROM fp.fp_sprite WHERE user_id=$1`, uid, body.Materials, kept, reply.SpriteID, key, body.Target).
		Scan(&spent, &remaining, &awarded, &owned)
	if err != nil || spent != len(body.Materials) || remaining != len(kept) || awarded != 1 || owned != 1 {
		t.Fatalf("spent=%d kept=%d exchange grants=%d matching owned target=%d err=%v", spent, remaining, awarded, owned, err)
	}
	return reply
}

func Test16ExchangeRatiosAndMixedMaterialSpecies(t *testing.T) {
	for _, tc := range []struct {
		name    string
		species []int
		target  int
	}{
		{"R_3", []int{129, 130, 130}, 132},
		{"SR_4", []int{205, 205, 208, 208}, 209},
		{"SSR_5", []int{243, 245, 243, 245, 243}, 246},
		{"configured_R_2", []int{129, 130}, 132},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if tc.name == "configured_R_2" {
				cfg := task03Fixture(t)
				task03FreeTier(cfg)["exchangeRatio"].(map[string]any)["R"] = 2
				path := filepath.Join(t.TempDir(), "exchange.json")
				task03Write(t, path, cfg)
				t.Setenv("FUN_PRACTICE_CONFIG", path)
			}
			db, mux, uid, _ := spriteFixture05(t)
			body, kept := seedExchange16(t, db, uid, tc.species, tc.target)
			key := fmt.Sprintf("exchange-%d", uid)
			checkExchange16(t, db, uid, key, body, kept, postExchange16(mux, uid, key, body))
		})
	}
}

func Test16EachInvalidExchangeConditionReturnsItsOwnCode(t *testing.T) {
	db := testdb.New(t)
	mux := dailyMux(t, "local", "", db)
	body, _ := seedExchange16(t, db, owner16, []int{129, 129, 130}, 132)
	ctx := context.Background()
	tx := begin05(t, db)
	grant := func(no int, name string) string { return grant05(t, tx, owner16, no, name, time.Now()) }
	other := grant05(t, tx, owner16+1, 129, "foreign", time.Now())
	used := grant(129, "consumed")
	if err := asset.ConsumeSprite(ctx, tx, owner16, used); err != nil {
		t.Fatal(err)
	}
	highLevel, hasXP, active := grant(129, "level2"), grant(129, "xp1"), grant(129, "active")
	if _, err := asset.AddExperience(ctx, tx, owner16, highLevel, 100, []int{100, 200}); err != nil {
		t.Fatal(err)
	}
	if _, err := asset.AddExperience(ctx, tx, owner16, hasXP, 1, []int{100, 200}); err != nil {
		t.Fatal(err)
	}
	if err := asset.SetActiveSprite(ctx, tx, owner16, active); err != nil {
		t.Fatal(err)
	}
	rare := grant(205, "sr-material")
	grant(205, "sr-reserve")
	markSeen16(t, tx, owner16, 208)
	// Both live copies appear in the request; a historical consumed duplicate
	// must not satisfy the requirement to keep one of this species.
	last1, last2, historical := grant(133, "last1"), grant(133, "last2"), grant(133, "historical")
	if err := asset.ConsumeSprite(ctx, tx, owner16, historical); err != nil {
		t.Fatal(err)
	}
	markSeen16(t, tx, owner16+1, 136)
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	before := exchangeState16(t, db)
	a, b, c := body.Materials[0], body.Materials[1], body.Materials[2]
	for _, tc := range []struct {
		name, code string
		ids        []string
		target     int
	}{
		{"foreign", "MATERIAL_NOT_OWNED", []string{a, b, other}, 132},
		{"missing", "MATERIAL_NOT_OWNED", []string{a, b, strings.Repeat("0", 32)}, 132},
		{"consumed", "MATERIAL_CONSUMED", []string{a, b, used}, 132},
		{"level_2_xp_0", "MATERIAL_LEVEL", []string{a, b, highLevel}, 132},
		{"level_1_xp_1", "MATERIAL_XP", []string{a, b, hasXP}, 132},
		{"active", "MATERIAL_ACTIVE", []string{a, b, active}, 132},
		{"mixed_rarities", "MATERIAL_RARITY", []string{a, b, rare}, 132},
		{"too_few", "MATERIAL_COUNT", []string{a, b}, 132},
		{"too_many", "MATERIAL_COUNT", []string{a, b, c, last1}, 132},
		{"repeated_id", "MATERIAL_COUNT", []string{a, a, c}, 132},
		{"no_materials", "MATERIAL_COUNT", []string{}, 132},
		{"last_of_one_species", "MATERIAL_LAST_COPY", []string{a, last1, last2}, 132},
		{"target_rarity", "TARGET_RARITY", body.Materials, 208},
		{"unseen_by_owner", "TARGET_UNSEEN", body.Materials, 136},
		{"already_owned", "TARGET_OWNED", body.Materials, 130},
		{"unknown_target", "BAD_REQUEST", body.Materials, 999},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dailyError(t, postExchange16(mux, owner16, "refused", exchangeRequest16{tc.ids, tc.target}), 400, tc.code)
			unchangedExchange16(t, db, before)
		})
	}
	dailyError(t, postExchange16(mux, owner16, "", body), 400, "BAD_REQUEST")
	unchangedExchange16(t, db, before)
}

func Test16ExchangeRequiresSessionAndFullGroup(t *testing.T) {
	db := testdb.New(t)
	mux := dailyMux(t, "local", "", db)
	body, _ := seedExchange16(t, db, owner16, []int{129, 129, 129}, 130)
	expectDaily(t, spriteRequest05(mux, "PUT", "/api/profile", owner16, "control", `{"nickname":"测试"}`), false)
	before := exchangeState16(t, db)
	dailyError(t, postExchange16(mux, 0, "first", body), 401, "SESSION_INVALID")
	dailyError(t, postExchange16(mux, owner16, "first", body), 403, "FEATURE_NOT_AVAILABLE")
	unchangedExchange16(t, db, before)
}

func Test16ExchangeRetryReturnsOriginalGrantAfterRestart(t *testing.T) {
	db := testdb.New(t)
	mux := dailyMux(t, "local", "", db)
	body, kept := seedExchange16(t, db, owner16, []int{129, 129, 129}, 130)
	const key = "retry"
	first := checkExchange16(t, db, owner16, key, body, kept, postExchange16(mux, owner16, key, body))
	tx := begin05(t, db)
	if err := asset.ConsumeSprite(context.Background(), tx, owner16, first.SpriteID); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(context.Background()); err != nil {
		t.Fatal(err)
	}
	mux = dailyMux(t, "local", "", db)
	before := exchangeState16(t, db)
	slices.Reverse(body.Materials)
	var replay exchangeReceipt16
	spriteJSON05(t, postExchange16(mux, owner16, key, body), &replay)
	if replay != first {
		t.Fatalf("replay returned %+v, first grant %+v", replay, first)
	}
	body.Target = 132
	dailyError(t, postExchange16(mux, owner16, key, body), 409, "IDEMPOTENCY_CONFLICT")
	body.Target = first.CardNo
	dailyError(t, postExchange16(mux, owner16+1, key, body), 409, "IDEMPOTENCY_CONFLICT")
	unchangedExchange16(t, db, before)
}

type exchangeAttempt16 struct {
	key  string
	body exchangeRequest16
	rec  *httptest.ResponseRecorder
}

func concurrentExchanges16(t *testing.T, db *pgxpool.Pool, mux *http.ServeMux, first, second exchangeAttempt16) (exchangeAttempt16, exchangeAttempt16) {
	t.Helper()
	requests := [2]exchangeAttempt16{first, second}
	// Hold a material row until both HTTP requests are waiting in PostgreSQL.
	// This proves the attempts overlapped even when Go schedules them serially.
	blocker := begin05(t, db)
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	if _, err := blocker.Exec(ctx, "SELECT sprite_id FROM fp.fp_sprite WHERE sprite_id=$1 FOR UPDATE", first.body.Materials[0]); err != nil {
		t.Fatal(err)
	}
	results := make(chan exchangeAttempt16, len(requests))
	for _, a := range requests {
		go func() {
			a.rec = postExchange16(mux, owner16, a.key, a.body)
			results <- a
		}()
	}
	for {
		var waiting int
		err := db.QueryRow(ctx, `SELECT count(*) FROM pg_stat_activity
			WHERE datname=current_database() AND wait_event_type='Lock'`).Scan(&waiting)
		if err != nil {
			t.Errorf("waiting for both exchange transactions: %v", err)
			break
		}
		if waiting == len(requests) {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	if err := blocker.Rollback(context.Background()); err != nil {
		t.Fatal(err)
	}
	return <-results, <-results
}

func Test16ConcurrentSameKeyReturnsSameGrant(t *testing.T) {
	db := testdb.New(t)
	mux := dailyMux(t, "local", "", db)
	body, kept := seedExchange16(t, db, owner16, []int{129, 129, 129}, 130)
	request := exchangeAttempt16{key: "in-flight", body: body}
	left, right := concurrentExchanges16(t, db, mux, request, request)
	first := checkExchange16(t, db, owner16, request.key, body, kept, left.rec)
	var retry exchangeReceipt16
	spriteJSON05(t, right.rec, &retry)
	if retry != first {
		t.Fatalf("concurrent retry returned %+v, first receipt %+v", retry, first)
	}
}

func Test16ConcurrentExchangesCompetingForMaterialsGrantExactlyOneTarget(t *testing.T) {
	db := testdb.New(t)
	mux := dailyMux(t, "local", "", db)
	body, kept := seedExchange16(t, db, owner16, []int{129, 129, 129}, 130)
	tx := begin05(t, db)
	markSeen16(t, tx, owner16, 132)
	if err := tx.Commit(context.Background()); err != nil {
		t.Fatal(err)
	}
	left, right := concurrentExchanges16(t, db, mux,
		exchangeAttempt16{key: "first", body: body},
		exchangeAttempt16{key: "second", body: exchangeRequest16{body.Materials, 132}})
	if left.rec.Code != http.StatusOK {
		left, right = right, left
	}
	checkExchange16(t, db, owner16, left.key, left.body, kept, left.rec)
	dailyError(t, right.rec, 400, "MATERIAL_CONSUMED")
	var owned bool
	if err := db.QueryRow(context.Background(), `SELECT first_owned_at IS NOT NULL FROM fp.fp_sprite_dex WHERE user_id=$1 AND species_no=$2`, owner16, right.body.Target).Scan(&owned); err != nil || owned {
		t.Fatalf("losing target changed from seen to owned: %t, err=%v", owned, err)
	}
}

func Test16FailedExchangeGrantRollsBackAndKeyCanRetry(t *testing.T) {
	db := testdb.New(t)
	mux := dailyMux(t, "local", "", db)
	body, kept := seedExchange16(t, db, owner16, []int{129, 129, 129}, 130)
	ctx := context.Background()
	before := exchangeState16(t, db)
	// The grant cannot be inserted after the eligible materials are consumed.
	if _, err := db.Exec(ctx, "ALTER TABLE fp.fp_sprite ADD CONSTRAINT fail_exchange16 CHECK (source_type <> 'exchange')"); err != nil {
		t.Fatal(err)
	}
	dailyError(t, postExchange16(mux, owner16, "retry", body), 503, "DEPENDENCY_UNAVAILABLE")
	unchangedExchange16(t, db, before)
	if _, err := db.Exec(ctx, "ALTER TABLE fp.fp_sprite DROP CONSTRAINT fail_exchange16"); err != nil {
		t.Fatal(err)
	}
	checkExchange16(t, db, owner16, "retry", body, kept, postExchange16(mux, owner16, "retry", body))
}
