package asset

import (
	"context"
	"encoding/hex"
	"errors"
	"math"
	"strconv"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"xueba.local/server/internal/content"
)

func starter04(t *testing.T, pool *pgxpool.Pool, userID int64) string {
	t.Helper()
	var spriteID string
	inTx04(t, pool, func(tx pgx.Tx) error {
		var err error
		spriteID, err = GrantSprite(context.Background(), tx, userID, 129, "starter", strconv.FormatInt(userID, 10), time.Now())
		return err
	})
	return spriteID
}

func levelCosts04(t *testing.T) []int {
	t.Helper()
	store, err := content.OpenConfig("../../config/gameplay/practice.v1.json")
	if err != nil {
		t.Fatal(err)
	}
	return store.Snapshot().Tiers["free"].LevelXP
}

func Test04TenConcurrentSpriteGrantsFromOneSource(t *testing.T) {
	pool := testPool04(t)
	uid := newUser04(t, pool)
	ref := strconv.FormatInt(uid, 10)
	at := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	var ids [10]string
	concurrentTx04(t, pool, func(ctx context.Context, tx pgx.Tx, i int) error {
		var err error
		ids[i], err = GrantSprite(ctx, tx, uid, 129, "starter", ref, at)
		return err
	})
	raw, err := hex.DecodeString(ids[0])
	if err != nil || len(raw) != 16 {
		t.Fatalf("invalid sprite ID %q", ids[0])
	}
	for _, got := range ids {
		if got != ids[0] {
			t.Fatalf("one source returned two IDs: %q, %q", ids[0], got)
		}
	}
	ctx := context.Background()
	var count, matching int
	err = pool.QueryRow(ctx, `SELECT count(*), count(*) FILTER (WHERE sprite_id=$1 AND
		user_id=$2 AND species_no=129 AND level=1 AND xp=0 AND questions=0 AND status='normal' AND obtained_at=$3)
		FROM fp.fp_sprite WHERE source_type='starter' AND source_ref=$4`, ids[0], uid, at, ref).Scan(&count, &matching)
	if err != nil || count != 1 || matching != 1 {
		t.Fatalf("source has %d rows, %d match the original grant, err=%v", count, matching, err)
	}
}

func Test04ExperienceCrossesLevelsAndStopsAtCap(t *testing.T) {
	ctx := context.Background()
	pool := testPool04(t)
	costs := levelCosts04(t)
	for _, tc := range []struct {
		name        string
		prior, give int64
		want        ExperienceResult
	}{
		{"one_below_threshold", 0, 99, ExperienceResult{LevelBefore: 1, XPBefore: 0, Level: 1, XP: 99, Granted: 99}},
		{"cross_three_levels_and_keep_remainder", 99, 602, ExperienceResult{LevelBefore: 1, XPBefore: 99, Level: 4, XP: 101, Granted: 602}},
		{"exact_next_level", 701, 299, ExperienceResult{LevelBefore: 4, XPBefore: 101, Level: 5, Granted: 299}},
		{"one_below_cap", 1000, 3499, ExperienceResult{LevelBefore: 5, XPBefore: 0, Level: 9, XP: 899, Granted: 3499}},
		{"truncate_excess_at_cap", 4499, math.MaxInt64, ExperienceResult{LevelBefore: 9, XPBefore: 899, Level: 10, Granted: 1, MaxLevel: true}},
		{"already_at_cap", 4500, 100, ExperienceResult{LevelBefore: 10, XPBefore: 0, Level: 10, MaxLevel: true}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			uid := newUser04(t, pool)
			id := starter04(t, pool, uid)
			inTx04(t, pool, func(tx pgx.Tx) error {
				_, err := AddExperience(ctx, tx, uid, id, tc.prior, costs)
				return err
			})
			var got ExperienceResult
			inTx04(t, pool, func(tx pgx.Tx) error {
				var err error
				got, err = AddExperience(ctx, tx, uid, id, tc.give, costs)
				return err
			})
			if got != tc.want {
				t.Fatalf("experience result %+v, want %+v", got, tc.want)
			}
			var level int
			var xp int64
			err := pool.QueryRow(ctx, "SELECT level, xp FROM fp.fp_sprite WHERE sprite_id=$1", id).Scan(&level, &xp)
			if err != nil || level != tc.want.Level || xp != tc.want.XP {
				t.Fatalf("stored level=%d xp=%d, err=%v; want %+v", level, xp, err, tc.want)
			}
		})
	}
}

func Test04ReloadedLevelCostsCarrySavedExperience(t *testing.T) {
	ctx := context.Background()
	pool := testPool04(t)
	uid := newUser04(t, pool)
	id := starter04(t, pool, uid)
	costs := levelCosts04(t)
	inTx04(t, pool, func(tx pgx.Tx) error {
		_, err := AddExperience(ctx, tx, uid, id, 99, costs)
		return err
	})
	var got ExperienceResult
	inTx04(t, pool, func(tx pgx.Tx) error {
		var err error
		got, err = AddExperience(ctx, tx, uid, id, 1, []int{25, 50, 200})
		return err
	})
	if want := (ExperienceResult{LevelBefore: 1, XPBefore: 99, Level: 3, XP: 25, Granted: 1}); got != want {
		t.Fatalf("after costs decreased: got %+v, want %+v", got, want)
	}
}

func Test04ConcurrentExperienceAndQuestions(t *testing.T) {
	pool := testPool04(t)
	uid := newUser04(t, pool)
	id := starter04(t, pool, uid)
	costs := levelCosts04(t)
	concurrentTx04(t, pool, func(ctx context.Context, tx pgx.Tx, _ int) error {
		if _, err := AddExperience(ctx, tx, uid, id, 150, costs); err != nil {
			return err
		}
		return AddQuestions(ctx, tx, uid, id, 3)
	})
	var level, xp, questions int
	err := pool.QueryRow(context.Background(), `SELECT level, xp, questions FROM fp.fp_sprite WHERE sprite_id=$1`, id).
		Scan(&level, &xp, &questions)
	if err != nil || level != 6 || xp != 0 || questions != 30 {
		t.Fatalf("wanted level 6, 0 XP, 30 questions; got %d/%d/%d, err=%v", level, xp, questions, err)
	}
}

func Test04SpriteOwnershipConsumptionAndGrantReplay(t *testing.T) {
	ctx := context.Background()
	pool := testPool04(t)
	uid, other := newUser04(t, pool), newUser04(t, pool)
	id := starter04(t, pool, uid)
	ref := strconv.FormatInt(uid, 10)
	costs := levelCosts04(t)
	inTx04(t, pool, func(tx pgx.Tx) error {
		for _, grant := range []struct {
			userID int64
			no     int
		}{{uid, 130}, {other, 129}} {
			got, err := GrantSprite(ctx, tx, grant.userID, grant.no, "starter", ref, time.Now())
			if !errors.Is(err, ErrSpriteSourceConflict) || got != "" {
				t.Fatalf("conflicting grant returned %q, %v", got, err)
			}
		}
		if err := ConsumeSprite(ctx, tx, other, id); !errors.Is(err, ErrSpriteUnavailable) {
			t.Fatalf("another user consumed sprite: %v", err)
		}
		if err := AddQuestions(ctx, tx, other, id, 7); !errors.Is(err, ErrSpriteUnavailable) {
			t.Fatalf("another user added questions: %v", err)
		}
		if _, err := AddExperience(ctx, tx, other, id, 8, costs); !errors.Is(err, ErrSpriteUnavailable) {
			t.Fatalf("another user added XP: %v", err)
		}
		if err := ConsumeSprite(ctx, tx, uid, id); err != nil {
			return err
		}
		got, err := GrantSprite(ctx, tx, uid, 129, "starter", ref, time.Now())
		if err != nil || got != id {
			t.Fatalf("replayed consumed grant returned %q, %v", got, err)
		}
		if err := AddQuestions(ctx, tx, uid, id, 1); !errors.Is(err, ErrSpriteUnavailable) {
			t.Fatalf("added questions to consumed sprite: %v", err)
		}
		if _, err := AddExperience(ctx, tx, uid, id, 1, costs); !errors.Is(err, ErrSpriteUnavailable) {
			t.Fatalf("granted XP to consumed sprite: %v", err)
		}
		if err := ConsumeSprite(ctx, tx, uid, id); !errors.Is(err, ErrSpriteUnavailable) {
			t.Fatalf("consumed sprite twice: %v", err)
		}
		var status string
		var xp, questions int64
		if err := tx.QueryRow(ctx, "SELECT status, xp, questions FROM fp.fp_sprite WHERE sprite_id=$1", id).
			Scan(&status, &xp, &questions); err != nil {
			return err
		}
		if status != "consumed" || xp != 0 || questions != 0 {
			t.Fatalf("after consumption and retries, got %s/%d/%d", status, xp, questions)
		}
		return nil
	})
}
