package asset

import (
	"context"
	"crypto/rand"
	"math"
	"math/big"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func testPool04(t *testing.T) *pgxpool.Pool {
	t.Helper()
	dsn := os.Getenv("FUN_PROFILE_TEST_PG_DSN")
	if dsn == "" {
		t.Skip("requires isolated migrated PostgreSQL")
	}
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal("invalid test database configuration")
	}
	cfg.MaxConns = 12 // Ten independent transactions meet at the concurrent grant barrier.
	pool, err := pgxpool.NewWithConfig(context.Background(), cfg)
	if err != nil {
		t.Fatal("cannot open test database")
	}
	t.Cleanup(pool.Close)
	return pool
}

func newUser04(t *testing.T, pool *pgxpool.Pool) int64 {
	t.Helper()
	n, err := rand.Int(rand.Reader, big.NewInt(math.MaxInt64))
	if err != nil {
		t.Fatal(err)
	}
	userID := n.Int64() + 1
	t.Cleanup(func() {
		ctx := context.Background()
		err := pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
			for _, table := range []string{"fp_asset_ledger", "fp_ball_balance", "fp_capture_pity", "fp_sprite_dex", "fp_sprite"} {
				if _, err := tx.Exec(ctx, "DELETE FROM fp."+table+" WHERE user_id=$1", userID); err != nil {
					return err
				}
			}
			return nil
		})
		if err != nil {
			t.Error(err)
		}
	})
	return userID
}

func inTx04(t *testing.T, pool *pgxpool.Pool, f func(pgx.Tx) error) {
	t.Helper()
	if err := pgx.BeginFunc(context.Background(), pool, f); err != nil {
		t.Fatal(err)
	}
}

// Start the operations only once all ten database transactions are open.
func concurrentTx04(t *testing.T, pool *pgxpool.Pool, f func(context.Context, pgx.Tx, int) error) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	var txs [10]pgx.Tx
	for i := range txs {
		tx, err := pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(ctx)
		txs[i] = tx
	}
	start := make(chan struct{})
	done := make(chan error, len(txs))
	for i, tx := range txs {
		go func() {
			<-start
			if err := f(ctx, tx, i); err != nil {
				tx.Rollback(ctx)
				done <- err
				return
			}
			done <- tx.Commit(ctx)
		}()
	}
	close(start)
	for range txs {
		if err := <-done; err != nil {
			t.Error(err)
		}
	}
	if t.Failed() {
		t.FailNow()
	}
}
