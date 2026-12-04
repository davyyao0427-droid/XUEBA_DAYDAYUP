package asset

import (
	"context"
	"errors"
	"fmt"
	"math"
	"slices"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

func Test04BallChangesHaveMatchingLedger(t *testing.T) {
	pool := testPool04(t)
	userID := newUser04(t, pool)
	ctx := context.Background()
	at := time.Date(2026, 12, 3, 8, 0, 0, 0, time.UTC)
	type entry struct {
		kind, key, reason string
		delta, balance    int64
	}
	entries := []entry{
		{BallAdvanced, "onboard:ball", "starter", 4, 4},
		{BallMaster, "milestone:30", "milestone", 1, 1},
		{BallAdvanced, "capture:0", "capture", -1, 3},
	}
	err := pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		for _, e := range entries {
			got, err := ChangeBalls(ctx, tx, userID, e.kind, e.delta, e.reason, e.key, at)
			if err != nil || got != e.balance {
				return fmt.Errorf("%s = (%d, %v), want %d", e.key, got, err, e.balance)
			}
		}
		got, err := ChangeBalls(ctx, tx, userID, BallAdvanced, 4, "starter", "onboard:ball", at.Add(time.Hour))
		if err != nil || got != 4 {
			return fmt.Errorf("replay = (%d, %v), want original balance 4", got, err)
		}
		for _, e := range []entry{
			{kind: BallMaster, delta: 4, reason: "starter"},
			{kind: BallAdvanced, delta: 5, reason: "starter"},
			{kind: BallAdvanced, delta: 4, reason: "milestone"},
		} {
			if _, err := ChangeBalls(ctx, tx, userID, e.kind, e.delta, e.reason, "onboard:ball", at); !errors.Is(err, ErrBallKeyConflict) {
				return fmt.Errorf("conflicting reuse %+v: %v", e, err)
			}
		}
		for _, n := range []int64{-4, math.MinInt64} {
			if _, err := ChangeBalls(ctx, tx, userID, BallAdvanced, n, "capture", "too-many", at); !errors.Is(err, ErrInsufficientBalls) {
				return fmt.Errorf("overdraw %d: %v", n, err)
			}
		}
		return nil // Commit despite the rejected requests and check persisted state below.
	})
	if err != nil {
		t.Fatal(err)
	}
	rows, err := pool.Query(ctx, `SELECT ball_kind, idem_key, reason, delta, balance_after, created_at
		FROM fp.fp_asset_ledger WHERE user_id=$1 ORDER BY id`, userID)
	if err != nil {
		t.Fatal(err)
	}
	got, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (entry, error) {
		var e entry
		var createdAt time.Time
		err := row.Scan(&e.kind, &e.key, &e.reason, &e.delta, &e.balance, &createdAt)
		if err == nil && !createdAt.Equal(at) {
			err = fmt.Errorf("created_at = %s, want %s", createdAt, at)
		}
		return e, err
	})
	if err != nil || !slices.Equal(got, entries) {
		t.Fatalf("ledger = %+v, %v; want %+v", got, err, entries)
	}
	for kind, want := range map[string]int64{BallAdvanced: 3, BallMaster: 1} {
		var balance int64
		err := pool.QueryRow(ctx, "SELECT balance FROM fp.fp_ball_balance WHERE user_id=$1 AND ball_kind=$2",
			userID, kind).Scan(&balance)
		if err != nil || balance != want {
			t.Fatalf("%s balance = %d, %v; want %d", kind, balance, err, want)
		}
	}
}

func Test04BallConcurrentRetryAndOverdraft(t *testing.T) {
	pool := testPool04(t)
	userID := newUser04(t, pool)
	ctx := context.Background()
	at := time.Now()
	run := func(delta int64, keyFor func(int) string) []int64 {
		t.Helper()
		var results [10]int64
		concurrentTx04(t, pool, func(ctx context.Context, tx pgx.Tx, i int) error {
			balance, err := ChangeBalls(ctx, tx, userID, BallAdvanced, delta, "practice", keyFor(i), at)
			if errors.Is(err, ErrInsufficientBalls) {
				results[i] = -1
				return nil
			}
			results[i] = balance
			return err
		})
		var balances []int64
		for _, n := range results {
			if n >= 0 {
				balances = append(balances, n)
			}
		}
		slices.Sort(balances)
		return balances
	}
	replays := run(4, func(int) string { return "same-grant" })
	if len(replays) != 10 || replays[0] != 4 || replays[9] != 4 {
		t.Fatalf("concurrent grant balances = %v, want 10 replies of 4", replays)
	}
	spends := run(-1, func(i int) string { return fmt.Sprintf("capture:%d", i) })
	if !slices.Equal(spends, []int64{0, 1, 2, 3}) {
		t.Fatalf("successful debit balances = %v, want [0 1 2 3]", spends)
	}
	var count, net, balance int64
	err := pool.QueryRow(ctx, `SELECT count(*), sum(delta),
		(SELECT balance FROM fp.fp_ball_balance WHERE user_id=$1 AND ball_kind=$2)
		FROM fp.fp_asset_ledger WHERE user_id=$1`, userID, BallAdvanced).Scan(&count, &net, &balance)
	if err != nil || count != 5 || net != 0 || balance != 0 {
		t.Fatalf("ledger rows=%d, net=%d, balance=%d, err=%v; want 5, 0, 0", count, net, balance, err)
	}
}

func Test04BallCallerRollbackAndEmptyDebit(t *testing.T) {
	pool := testPool04(t)
	userID := newUser04(t, pool)
	ctx := context.Background()
	at := time.Now()
	rollback := errors.New("caller rolled back")
	err := pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		if _, err := ChangeBalls(ctx, tx, userID, BallMaster, 3, "milestone", "milestone:30", at); err != nil {
			return err
		}
		if _, err := ChangeBalls(ctx, tx, userID, BallMaster, -1, "capture", "capture:0", at); err != nil {
			return err
		}
		return rollback
	})
	if !errors.Is(err, rollback) {
		t.Fatal(err)
	}
	err = pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		if _, err := ChangeBalls(ctx, tx, userID, BallMaster, -1, "capture", "capture:0", at); !errors.Is(err, ErrInsufficientBalls) {
			return fmt.Errorf("first debit: %v", err)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	var balances, entries int
	err = pool.QueryRow(ctx, `SELECT (SELECT count(*) FROM fp.fp_ball_balance WHERE user_id=$1),
		(SELECT count(*) FROM fp.fp_asset_ledger WHERE user_id=$1)`, userID).Scan(&balances, &entries)
	if err != nil || balances != 0 || entries != 0 {
		t.Fatalf("rollback and first debit left balances=%d, ledger=%d, err=%v", balances, entries, err)
	}
}
