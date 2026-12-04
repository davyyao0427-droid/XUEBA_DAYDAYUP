package practice

import (
	"context"

	"github.com/jackc/pgx/v5"
)

// The account lock held by settlement serializes the first clear of each
// level with new sessions, including rounds in other books on the same day.
func completeVocabLevel(ctx context.Context, tx pgx.Tx, s settlingSession) (bool, error) {
	var n int
	err := tx.QueryRow(ctx, `SELECT COALESCE((SELECT completed_levels FROM fp.fp_vocab_progress
		WHERE user_id=$1 AND book_id=$2 AND unit_id=$3),0)`, s.userID, s.BookID, s.UnitID).Scan(&n)
	if err != nil || s.LevelNo <= n {
		return false, err
	}
	if s.LevelNo != n+1 {
		return false, errInvalidProgress
	}
	_, err = tx.Exec(ctx, `INSERT INTO fp.fp_vocab_progress (user_id,book_id,unit_id,completed_levels)
		VALUES ($1,$2,$3,$4) ON CONFLICT (user_id,book_id,unit_id)
		DO UPDATE SET completed_levels=EXCLUDED.completed_levels`, s.userID, s.BookID, s.UnitID, s.LevelNo)
	return err == nil, err
}
