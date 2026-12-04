package asset

import (
	"context"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

func Test04DexKeepsEarliestSightAndOwnership(t *testing.T) {
	ctx := context.Background()
	pool := testPool04(t)
	uid := newUser04(t, pool)
	at := time.Date(2026, 12, 3, 10, 0, 0, 0, time.UTC)
	later := at.Add(time.Hour)

	inTx04(t, pool, func(tx pgx.Tx) error { return MarkSeen(ctx, tx, uid, 129, at) })
	checkDex := func(wantSeen time.Time, wantOwned *time.Time) {
		t.Helper()
		var seen time.Time
		var owned *time.Time
		err := pool.QueryRow(ctx, `SELECT first_seen_at, first_owned_at FROM fp.fp_sprite_dex
			WHERE user_id=$1 AND species_no=129`, uid).Scan(&seen, &owned)
		if err != nil || !seen.Equal(wantSeen) || (owned == nil) != (wantOwned == nil) ||
			(owned != nil && !owned.Equal(*wantOwned)) {
			t.Fatalf("seen=%v owned=%v err=%v, want %v and %v", seen, owned, err, wantSeen, wantOwned)
		}
	}
	checkDex(at, nil)
	inTx04(t, pool, func(tx pgx.Tx) error { return MarkOwned(ctx, tx, uid, 129, later) })
	checkDex(at, &later)
	inTx04(t, pool, func(tx pgx.Tx) error {
		if err := MarkOwned(ctx, tx, uid, 129, later.Add(time.Hour)); err != nil {
			return err
		}
		return MarkSeen(ctx, tx, uid, 129, later.Add(2*time.Hour))
	})
	checkDex(at, &later)

	// An older acquisition may commit after a newer encounter.
	earlier := at.Add(-time.Hour)
	inTx04(t, pool, func(tx pgx.Tx) error { return MarkOwned(ctx, tx, uid, 129, earlier) })
	checkDex(earlier, &earlier)
}

func Test04ConcurrentPityAndResetAreScopedToUserAndSpecies(t *testing.T) {
	ctx := context.Background()
	pool := testPool04(t)
	uid, other := newUser04(t, pool), newUser04(t, pool)
	concurrentTx04(t, pool, func(ctx context.Context, tx pgx.Tx, _ int) error {
		misses, err := PityForUpdate(ctx, tx, uid, 129)
		if err != nil {
			return err
		}
		return SetPity(ctx, tx, uid, 129, misses+1)
	})
	check := func(userID int64, speciesNo int, want int64) {
		t.Helper()
		var got int64
		inTx04(t, pool, func(tx pgx.Tx) error {
			var err error
			got, err = PityForUpdate(ctx, tx, userID, speciesNo)
			return err
		})
		if got != want {
			t.Fatalf("user %d species %d misses=%d, want %d", userID, speciesNo, got, want)
		}
	}
	check(uid, 129, 10)
	check(uid, 130, 0)
	check(other, 129, 0)
	inTx04(t, pool, func(tx pgx.Tx) error {
		if err := SetPity(ctx, tx, other, 129, 5); err != nil {
			return err
		}
		return SetPity(ctx, tx, uid, 129, 0)
	})
	check(uid, 129, 0)
	check(other, 129, 5)
}
