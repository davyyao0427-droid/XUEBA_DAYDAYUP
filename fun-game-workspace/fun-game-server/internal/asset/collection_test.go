package asset

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

func collectionUser05(t *testing.T, pool *pgxpool.Pool) int64 {
	t.Helper()
	uid := newUser04(t, pool)
	t.Cleanup(func() {
		if _, err := pool.Exec(context.Background(), "DELETE FROM fp.fp_practice_profile WHERE user_id=$1", uid); err != nil {
			t.Error(err)
		}
	})
	return uid
}

func Test05ConcurrentSelectionAndConsumption(t *testing.T) {
	pool := testPool04(t)
	for _, tc := range []struct {
		name       string
		first      func(context.Context, pgx.Tx, int64, string) error
		second     func(context.Context, pgx.Tx, int64, string) error
		wantStatus string
		wantActive bool
	}{
		{"select_first", SetActiveSprite, ConsumeSprite, "normal", true},
		{"consume_first", ConsumeSprite, SetActiveSprite, "consumed", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			uid := collectionUser05(t, pool)
			id := starter04(t, pool, uid)
			ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
			defer cancel()

			first, err := pool.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer first.Rollback(ctx)
			if err := tc.first(ctx, first, uid, id); err != nil {
				t.Fatal(err)
			}
			second, err := pool.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			firstPID, secondPID := first.Conn().PgConn().PID(), second.Conn().PgConn().PID()
			result := make(chan error, 1)
			go func() {
				err := tc.second(ctx, second, uid, id)
				_ = second.Rollback(ctx)
				result <- err
			}()
			// Release the first write only once the second has actually reached
			// the conflicting lock. This exercises the post-wait validity check.
			for {
				var waiting bool
				err := pool.QueryRow(ctx, "SELECT $1::int = ANY(pg_blocking_pids($2))", firstPID, secondPID).Scan(&waiting)
				if err != nil {
					t.Fatal(err)
				}
				if waiting {
					break
				}
				select {
				case err := <-result:
					t.Fatalf("second operation returned before the first committed: %v", err)
				case <-time.After(5 * time.Millisecond):
				}
			}
			if err := first.Commit(ctx); err != nil {
				t.Fatal(err)
			}
			if err := <-result; !errors.Is(err, ErrSpriteUnavailable) {
				t.Fatalf("second operation returned %v, want ErrSpriteUnavailable", err)
			}
			var status string
			var selected bool
			err = pool.QueryRow(ctx, `SELECT s.status, EXISTS (
				SELECT 1 FROM fp.fp_practice_profile p WHERE p.user_id=s.user_id AND p.active_sprite=s.sprite_id)
				FROM fp.fp_sprite s WHERE s.sprite_id=$1`, id).Scan(&status, &selected)
			if err != nil || status != tc.wantStatus || selected != tc.wantActive {
				t.Fatalf("status=%q selected=%v err=%v, want %q/%v", status, selected, err, tc.wantStatus, tc.wantActive)
			}
		})
	}
}

func Test05SetActiveRespectsPersistedControlGroupAtWrite(t *testing.T) {
	ctx := context.Background()
	pool := testPool04(t)
	uid := collectionUser05(t, pool)
	id := starter04(t, pool, uid)
	if _, err := pool.Exec(ctx, `INSERT INTO fp.fp_practice_profile(user_id, experiment_group) VALUES ($1, 'control')`, uid); err != nil {
		t.Fatal(err)
	}
	err := (Collection{DB: pool}).SetActive(ctx, uid, id)
	if !errors.Is(err, ErrFeatureNotAvailable) {
		t.Fatalf("control group selection returned %v", err)
	}
	var active *string
	if err := pool.QueryRow(ctx, "SELECT active_sprite FROM fp.fp_practice_profile WHERE user_id=$1", uid).Scan(&active); err != nil || active != nil {
		t.Fatalf("active=%v err=%v, want empty", active, err)
	}
}

func Test05RepeatableReadCannotConsumeNewlySelectedSprite(t *testing.T) {
	ctx := context.Background()
	pool := testPool04(t)
	uid := collectionUser05(t, pool)
	id := starter04(t, pool, uid)
	tx, err := pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead})
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)

	var profileExists bool
	err = tx.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM fp.fp_practice_profile WHERE user_id=$1)", uid).Scan(&profileExists)
	if err != nil || profileExists {
		t.Fatalf("expected a snapshot before first selection: profileExists=%v err=%v", profileExists, err)
	}
	if err := (Collection{DB: pool}).SetActive(ctx, uid, id); err != nil {
		t.Fatal(err)
	}
	err = ConsumeSprite(ctx, tx, uid, id)
	if err == nil {
		if err = tx.Commit(ctx); err == nil {
			t.Fatal("old snapshot committed consumption of the active sprite")
		}
	}
	var dbErr *pgconn.PgError
	if !errors.Is(err, ErrSpriteUnavailable) && !(errors.As(err, &dbErr) && dbErr.Code == "40001") {
		t.Fatalf("want unavailable sprite or serialization conflict, got %v", err)
	}
	owned, err := (Collection{DB: pool}).ListSprites(ctx, uid)
	if err != nil || len(owned) != 1 || owned[0].SpriteID != id || !owned[0].Active {
		t.Fatalf("selected sprite after stale consumption: %+v err=%v", owned, err)
	}
}
