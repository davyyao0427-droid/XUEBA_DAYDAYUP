package funrun

import (
	"context"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"xueba.local/server/internal/asset"
	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/testdb"
)

type captureFixture14 struct {
	db    *pgxpool.Pool
	rules *content.Store
	now   time.Time
	clock clock.Clock
}

func newCaptureFixture14(t *testing.T, users ...int64) *captureFixture14 {
	t.Helper()
	f := &captureFixture14{db: testdb.New(t), now: time.Date(2026, 6, 2, 8, 0, 0, 0, time.UTC)}
	f.clock = clock.New(func() time.Time { return f.now })
	var err error
	f.rules, err = content.OpenConfig("../../config/gameplay/practice.v1.json")
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	for _, uid := range users {
		err := pgx.BeginFunc(ctx, f.db, func(tx pgx.Tx) error {
			spriteID, err := asset.GrantSprite(ctx, tx, uid, 174, "starter", strconv.FormatInt(uid, 10), f.now)
			if err != nil {
				return err
			}
			return asset.SetActiveSprite(ctx, tx, uid, spriteID)
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	return f
}

func (f *captureFixture14) start(t *testing.T, uid int64) string {
	t.Helper()
	ctx := context.Background()
	run, err := startRun(ctx, f.db, uid, f.rules, f.clock)
	if err != nil {
		t.Fatal(err)
	}
	// Keep the actual opening and first-run marker. Fix the three targets so
	// repeated attempts can exercise the same species across independent runs.
	run.Encounters[0].CardNo, run.Encounters[0].Rarity = 129, "R"
	run.Encounters[1].CardNo, run.Encounters[1].Rarity = 205, "SR"
	run.Encounters[2].CardNo, run.Encounters[2].Rarity = 243, "SSR"
	if _, err := f.db.Exec(ctx, "UPDATE fp.fp_run SET encounters=$2 WHERE run_id=$1", run.RunID, run.Encounters); err != nil {
		t.Fatal(err)
	}
	f.now = f.now.Add(time.Minute)
	return run.RunID
}

func (f *captureFixture14) throw(t *testing.T, uid int64, run string, slot int, ball string, roll float64) captureResult {
	t.Helper()
	got, err := capture(context.Background(), f.db, uid, run, slot, ball, f.rules, f.clock,
		func() (float64, error) { return roll, nil })
	if err != nil {
		t.Fatal(err)
	}
	if got.Slot != slot || got.BallKind != ball || got.Roll != roll {
		t.Fatalf("slot %d, %s, roll %.6f: got %+v", slot, ball, roll, got)
	}
	return got
}

func (f *captureFixture14) wantMisses(t *testing.T, uid int64, card, want int) {
	t.Helper()
	var got int
	err := f.db.QueryRow(context.Background(),
		"SELECT misses FROM fp.fp_capture_pity WHERE user_id=$1 AND species_no=$2", uid, card).Scan(&got)
	if err != nil || got != want {
		t.Fatalf("user %d card %d misses = %d, err=%v, want %d", uid, card, got, err, want)
	}
}

func Test14TenthMissThenEleventhGuaranteedPerUserAndCard(t *testing.T) {
	const user, other, highRoll = 61, 62, 0.9999
	f := newCaptureFixture14(t, user, other)
	ctx := context.Background()
	for i := 1; i <= 10; i++ {
		run := f.start(t, user)
		result := f.throw(t, user, run, 1, "normal", highRoll)
		if result.Hit || result.Pity || result.SpriteID != nil {
			t.Fatalf("attempt %d must miss: %+v", i, result)
		}
		f.wantMisses(t, user, 205, i)
	}
	var seenOnly bool
	err := f.db.QueryRow(ctx, `SELECT first_seen_at IS NOT NULL AND first_owned_at IS NULL
		FROM fp.fp_sprite_dex WHERE user_id=$1 AND species_no=205`, user).Scan(&seenOnly)
	if err != nil || !seenOnly {
		t.Fatalf("missed card should be seen but not owned, seenOnly=%t err=%v", seenOnly, err)
	}

	run := f.start(t, user)
	otherRun := f.start(t, other)
	otherCard := f.throw(t, user, run, 2, "normal", highRoll)
	otherUser := f.throw(t, other, otherRun, 1, "normal", highRoll)
	if otherCard.Hit || otherCard.Pity || otherUser.Hit || otherUser.Pity {
		t.Fatalf("pity leaked to another card or user: %+v %+v", otherCard, otherUser)
	}
	result := f.throw(t, user, run, 1, "normal", highRoll)
	if !result.Hit || !result.Pity || result.Probability != 1 || result.SpriteID == nil {
		t.Fatalf("attempt 11 should be a guaranteed hit: %+v", result)
	}
	var granted bool
	err = f.db.QueryRow(ctx, `SELECT EXISTS (
		SELECT FROM fp.fp_run_capture c JOIN fp.fp_sprite s USING(sprite_id)
		JOIN fp.fp_sprite_dex d USING(user_id,species_no)
		WHERE c.run_id=$1 AND c.slot=1 AND c.pity AND c.hit AND c.probability=1 AND c.roll=$2
		  AND s.user_id=$3 AND s.species_no=205 AND s.sprite_id=$4 AND s.source_type='capture'
		  AND s.source_ref=$1 || ':1' AND d.first_owned_at IS NOT NULL)`,
		run, highRoll, user, *result.SpriteID).Scan(&granted)
	if err != nil || !granted {
		t.Fatalf("11th capture audit, grant or dex missing, err=%v", err)
	}
	f.wantMisses(t, user, 205, 0)
	f.wantMisses(t, user, 243, 1)
	f.wantMisses(t, other, 205, 1)
	if next := f.throw(t, user, f.start(t, user), 1, "normal", highRoll); next.Hit || next.Pity {
		t.Fatalf("attempt 12 still guaranteed: %+v", next)
	}
	f.wantMisses(t, user, 205, 1)
	var balances, ledger int
	err = f.db.QueryRow(ctx, `SELECT (SELECT count(*) FROM fp.fp_ball_balance),
		(SELECT count(*) FROM fp.fp_asset_ledger)`).Scan(&balances, &ledger)
	if err != nil || balances != 0 || ledger != 0 {
		t.Fatalf("normal balls changed inventory: balances=%d ledger=%d err=%v", balances, ledger, err)
	}
}

func Test14NewPlayerGuaranteeOnlyFirstRunSlotZero(t *testing.T) {
	const uid, roll = 14, 0.9999
	f := newCaptureFixture14(t, uid)
	first := f.start(t, uid)
	hit := f.throw(t, uid, first, 0, "normal", roll)
	if !hit.Hit || hit.Pity || hit.Probability != 1 || hit.SpriteID == nil {
		t.Fatalf("new-player slot 0 guarantee: %+v", hit)
	}
	for _, slot := range []int{1, 2} {
		if got := f.throw(t, uid, first, slot, "normal", roll); got.Hit || got.Pity {
			t.Fatalf("unexpected guarantee for first-run slot %d: %+v", slot, got)
		}
	}
	if got := f.throw(t, uid, f.start(t, uid), 0, "normal", roll); got.Hit || got.Pity {
		t.Fatalf("second run reused first-run guarantee: %+v", got)
	}
}

func Test14CaptureProbabilitiesAndRollBoundary(t *testing.T) {
	const uid = 14
	f := newCaptureFixture14(t, uid)
	f.start(t, uid) // Exercise the ordinary R probability in slot 0 below.
	ctx := context.Background()
	err := pgx.BeginFunc(ctx, f.db, func(tx pgx.Tx) error {
		for _, kind := range []string{asset.BallAdvanced, asset.BallMaster} {
			if _, err := asset.ChangeBalls(ctx, tx, uid, kind, 3, "event", kind, f.now); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name       string
		slot       int
		ball       string
		prob, roll float64
		hit        bool
	}{
		{"R_equal", 0, "normal", .45, .45, false},
		{"R_just_below", 0, "normal", .45, math.Nextafter(.45, 0), true},
		{"R_advanced", 0, "advanced", .675, .67, true},
		{"R_master_upper_clamp", 0, "master", .95, .96, false},
		{"SR_normal", 1, "normal", .30, .31, false},
		{"SR_advanced", 1, "advanced", .45, .44, true},
		{"SR_master", 1, "master", .75, .74, true},
		{"SSR_normal", 2, "normal", .15, .16, false},
		{"SSR_advanced", 2, "advanced", .225, .224, true},
		{"SSR_master", 2, "master", .375, .374, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := f.throw(t, uid, f.start(t, uid), tc.slot, tc.ball, tc.roll)
			if math.Abs(got.Probability-tc.prob) > 1e-12 || got.Hit != tc.hit || got.Pity || (got.SpriteID != nil) != tc.hit {
				t.Fatalf("want probability %.4f hit=%t, got %+v", tc.prob, tc.hit, got)
			}
		})
	}
}

func Test14ProbabilityUsesConfiguredFloor(t *testing.T) {
	const uid = 14
	f := newCaptureFixture14(t, uid)
	cfg := *f.rules.Snapshot()
	tier := cfg.Tiers["free"]
	tier.Capture.Base.SSR = .01 // Below the published 0.05 floor.
	cfg.Tiers = map[string]content.Tier{"free": tier}
	data, err := json.Marshal(cfg)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "rules.json")
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	f.rules, err = content.OpenConfig(path)
	if err != nil {
		t.Fatal(err)
	}
	got := f.throw(t, uid, f.start(t, uid), 2, "normal", .04)
	if got.Probability != .05 || !got.Hit || got.Pity {
		t.Fatalf("adjusted SSR base must clamp to floor before drawing: %+v", got)
	}
}
