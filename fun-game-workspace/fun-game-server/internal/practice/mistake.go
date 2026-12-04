package practice

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

// The settlement transaction holds the account and session locks and has
// validated every step. Repeats have their own step numbers in play order.
func recordMistakes(ctx context.Context, tx pgx.Tx, uid int64, sessionID string, at time.Time) error {
	_, err := tx.Exec(ctx, `
		WITH answers AS (
			SELECT DISTINCT ON (item_type, item_id) item_type, item_id, is_correct,
			       count(*) FILTER (WHERE NOT is_correct) OVER (PARTITION BY item_type, item_id) AS wrong
			FROM fp.fp_practice_step WHERE session_id=$2 AND is_correct IS NOT NULL
			ORDER BY item_type, item_id, step_no DESC
		)
		INSERT INTO fp.fp_mistake AS m (user_id, item_type, item_id, wrong_count, last_wrong_at, last_correct)
		SELECT $1, item_type, item_id, wrong, CASE WHEN wrong > 0 THEN $3::timestamptz END, is_correct
		FROM answers
		ON CONFLICT (user_id, item_type, item_id) DO UPDATE SET
		    wrong_count = m.wrong_count + EXCLUDED.wrong_count,
		    last_wrong_at = COALESCE(EXCLUDED.last_wrong_at, m.last_wrong_at),
		    last_correct = EXCLUDED.last_correct`, uid, sessionID, at)
	return err
}
