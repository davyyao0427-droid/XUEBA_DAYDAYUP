package funrun

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"xueba.local/server/internal/platform/clock"
)

type capturedSprite struct {
	SpriteID string `json:"spriteId"`
	CardNo   int    `json:"cardNo"`
}

type finishResult struct {
	Won       *bool            `json:"won"`
	ElapsedMS int64            `json:"elapsedMs"`
	Sprites   []capturedSprite `json:"sprites"`
}

// Each caller selects and locks open runs first. Only rows actually closed
// by this statement contribute to the day containing their effective end.
const settleSelectedRuns = `
	, closed AS (
		UPDATE fp.fp_run r SET ended_at=GREATEST(r.started_at, LEAST($1, r.expires_at)), won=$2
		FROM selected WHERE r.run_id=selected.run_id AND r.ended_at IS NULL
		RETURNING r.user_id, r.started_at, r.ended_at
	)
	INSERT INTO fp.fp_user_daily AS d (user_id,day,fun_ms,fun_run_count)
	SELECT user_id, (ended_at AT TIME ZONE 'Asia/Shanghai')::date,
		trunc(extract(epoch FROM ended_at - started_at) * 1000)::bigint, 1
	FROM closed ORDER BY user_id
	ON CONFLICT (user_id,day) DO UPDATE SET
		fun_ms=d.fun_ms+EXCLUDED.fun_ms, fun_run_count=d.fun_run_count+EXCLUDED.fun_run_count`

// A replacement closes the user's current run (nil runID). A finish report
// always supplies the specific run ID, including when replaying an old run.
func closeAccountRun(ctx context.Context, tx pgx.Tx, uid int64, runID *string, now time.Time, won *bool) error {
	const selected = `WITH selected AS (
		SELECT run_id FROM fp.fp_run WHERE user_id=$3 AND ended_at IS NULL
		AND ($4::text IS NULL OR run_id=$4) FOR UPDATE
	)`
	_, err := tx.Exec(ctx, selected+settleSelectedRuns, now, won, uid, runID)
	return err
}

func finishRun(ctx context.Context, db *pgxpool.Pool, uid int64, runID string, won *bool, serverClock clock.Clock) (finishResult, error) {
	var receipt finishResult
	err := pgx.BeginTxFunc(ctx, db, pgx.TxOptions{IsoLevel: pgx.ReadCommitted}, func(tx pgx.Tx) error {
		// Sample server time after preceding captures and starts for this user.
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", -uid); err != nil {
			return err
		}
		if err := closeAccountRun(ctx, tx, uid, &runID, serverClock.Now(), won); err != nil {
			return err
		}
		var start, end time.Time
		err := tx.QueryRow(ctx, `SELECT won, started_at, ended_at FROM fp.fp_run
			WHERE user_id=$1 AND run_id=$2`, uid, runID).Scan(&receipt.Won, &start, &end)
		if err != nil {
			return err
		}
		receipt.ElapsedMS = end.Sub(start).Milliseconds()
		rows, err := tx.Query(ctx, `SELECT c.sprite_id, s.species_no FROM fp.fp_run_capture c
			JOIN fp.fp_sprite s ON s.sprite_id=c.sprite_id
			WHERE c.run_id=$1 AND c.hit ORDER BY c.slot`, runID)
		if err != nil {
			return err
		}
		receipt.Sprites, err = pgx.CollectRows(rows, pgx.RowToStructByPos[capturedSprite])
		return err
	})
	return receipt, err
}

// CloseExpired closes all runs due as of this invocation, using the deadlines
// saved at start. It returns the number committed, including on a later error.
func CloseExpired(ctx context.Context, db *pgxpool.Pool, serverClock clock.Clock) (int64, error) {
	const batchSize = 128
	const selected = `WITH selected AS (
		SELECT run_id FROM fp.fp_run WHERE ended_at IS NULL AND expires_at <= $1
		ORDER BY user_id LIMIT $3 FOR UPDATE
	)`
	cutoff := serverClock.Now()
	var total int64
	for {
		var count int64
		err := pgx.BeginTxFunc(ctx, db, pgx.TxOptions{IsoLevel: pgx.ReadCommitted}, func(tx pgx.Tx) error {
			tag, err := tx.Exec(ctx, selected+settleSelectedRuns, cutoff, nil, batchSize)
			count = tag.RowsAffected()
			return err
		})
		if err != nil {
			return total, err
		}
		total += count
		if count < batchSize {
			return total, nil
		}
	}
}
