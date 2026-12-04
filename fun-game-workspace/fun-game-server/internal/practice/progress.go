package practice

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/clock"
)

type PlanPosition struct {
	UnitNo         int
	DayNo          int
	CompletedToday bool // Across all of this user's books.
	BookCompleted  bool
}

// ReadPlanPosition resolves the plan card for a published book. Reading a
// preview never creates a profile, initializes progress, or unlocks a day.
func ReadPlanPosition(ctx context.Context, tx pgx.Tx, userID int64, book content.TextbookCard, now time.Time) (PlanPosition, error) {
	var pos PlanPosition
	var lastUnit int
	var thisBookToday bool
	err := tx.QueryRow(ctx, `
		SELECT units.last_unit, COALESCE(p.unit_no,1), COALESCE(p.day_no,0),
		       COALESCE(p.last_completed_on = $4::date, false),
		       EXISTS (SELECT FROM fp.fp_plan_progress WHERE user_id=$1 AND last_completed_on=$4::date)
		FROM (SELECT max(unit_no) AS last_unit FROM fp.fp_unit
		      WHERE version=$3 AND book_id=$2 GROUP BY book_id) AS units
		LEFT JOIN fp.fp_plan_progress p ON p.user_id=$1 AND p.book_id=$2`,
		userID, book.BookID, book.Version, clock.Day(now)).
		Scan(&lastUnit, &pos.UnitNo, &pos.DayNo, &thisBookToday, &pos.CompletedToday)
	if err != nil {
		return PlanPosition{}, err
	}
	if pos.UnitNo > lastUnit || (pos.UnitNo == lastUnit && pos.DayNo == content.DaysPerUnit) {
		pos.UnitNo, pos.DayNo, pos.BookCompleted = lastUnit, content.DaysPerUnit, true
	} else if !thisBookToday {
		if pos.DayNo == content.DaysPerUnit {
			pos.UnitNo++
			pos.DayNo = 1
		} else {
			pos.DayNo++
		}
	}
	return pos, nil
}

// CompletePlanDay records a valid settlement in its caller's READ COMMITTED
// transaction. The query after taking the lock must see the previous writer.
// The book and requested day come from the session snapshot. A retry, a day
// other than the next one, or a second completion today returns false.
func CompletePlanDay(ctx context.Context, tx pgx.Tx, userID int64, book content.TextbookCard, unitNo, dayNo int, now time.Time) (bool, error) {
	// Use the same per-user transaction lock as asset settlement, even when
	// two different books are both being completed for the first time.
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", -userID); err != nil {
		return false, err
	}
	pos, err := ReadPlanPosition(ctx, tx, userID, book, now)
	if err != nil {
		return false, err
	}
	if pos.BookCompleted || pos.CompletedToday || pos.UnitNo != unitNo || pos.DayNo != dayNo {
		return false, nil
	}
	// An earlier settlement may have waited across midnight behind a newer
	// one. Never overwrite that newer date and re-open a completed day.
	tag, err := tx.Exec(ctx, `
		INSERT INTO fp.fp_plan_progress (user_id, book_id, version, unit_no, day_no, last_completed_on)
		SELECT $1,$2,$3,$4,$5,$6::date WHERE NOT EXISTS (
		    SELECT FROM fp.fp_plan_progress WHERE user_id=$1 AND last_completed_on >= $6::date)
		ON CONFLICT (user_id, book_id) DO UPDATE SET
		    version=EXCLUDED.version, unit_no=EXCLUDED.unit_no,
		    day_no=EXCLUDED.day_no, last_completed_on=EXCLUDED.last_completed_on`,
		userID, book.BookID, book.Version, unitNo, dayNo, clock.Day(now))
	return tag.RowsAffected() == 1, err
}
