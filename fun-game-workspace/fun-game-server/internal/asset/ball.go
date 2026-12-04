package asset

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

const (
	BallAdvanced = "advanced"
	BallMaster   = "master"
)

var (
	ErrInsufficientBalls = errors.New("insufficient ball balance")
	ErrBallKeyConflict   = errors.New("ball idempotency key already used for another change")
)

// ChangeBalls applies a signed change in the caller's transaction and returns the
// resulting balance. A retry with the same key and change returns its original balance.
func ChangeBalls(ctx context.Context, tx pgx.Tx, userID int64, kind string, delta int64, reason, idemKey string, at time.Time) (int64, error) {
	if userID <= 0 || (kind != BallAdvanced && kind != BallMaster) || delta == 0 ||
		strings.TrimSpace(reason) == "" || strings.TrimSpace(idemKey) == "" || at.IsZero() {
		return 0, errors.New("invalid ball change")
	}

	// The key belongs to the user across both ball kinds. A transaction lock on
	// the negative user ID also works for a first change with no balance row yet.
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", -userID); err != nil {
		return 0, err
	}
	var previousKind, previousReason string
	var previousDelta, balance int64
	err := tx.QueryRow(ctx, `SELECT ball_kind, delta, reason, balance_after FROM fp.fp_asset_ledger
		WHERE user_id = $1 AND idem_key = $2`, userID, idemKey).Scan(&previousKind, &previousDelta, &previousReason, &balance)
	switch {
	case err == nil:
		if previousKind != kind || previousDelta != delta || previousReason != reason {
			return 0, ErrBallKeyConflict
		}
		return balance, nil
	case !errors.Is(err, pgx.ErrNoRows):
		return 0, err
	}

	// Make the balance write and its ledger entry one PostgreSQL statement.
	const credit = `INSERT INTO fp.fp_ball_balance AS b (user_id, ball_kind, balance)
		VALUES ($1, $2, $3) ON CONFLICT (user_id, ball_kind)
		DO UPDATE SET balance = b.balance + EXCLUDED.balance RETURNING balance`
	const debit = `UPDATE fp.fp_ball_balance SET balance = balance + $3
		WHERE user_id = $1 AND ball_kind = $2 AND balance + $3 >= 0 RETURNING balance`
	const record = `INSERT INTO fp.fp_asset_ledger
		(user_id, ball_kind, delta, reason, idem_key, balance_after, created_at)
		SELECT $1, $2, $3, $4, $5, balance, $6 FROM changed RETURNING balance_after`

	change := credit
	if delta < 0 {
		change = debit
	}
	err = tx.QueryRow(ctx, "WITH changed AS ("+change+") "+record,
		userID, kind, delta, reason, idemKey, at).Scan(&balance)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, ErrInsufficientBalls
	}
	return balance, err
}
