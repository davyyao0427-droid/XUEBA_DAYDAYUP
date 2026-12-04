package parent

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/platform/httpsrv"
)

// CheckFunStart evaluates a prospective new run at the server's Shanghai time.
// A parent restriction returns its API reason code; storage errors propagate.
func CheckFunStart(ctx context.Context, tx pgx.Tx, uid int64, now time.Time) error {
	control, err := Read(ctx, tx, uid)
	if err != nil {
		return err
	}
	weekend := now.Weekday() == time.Saturday || now.Weekday() == time.Sunday
	if control.LearningMode == "weekdayStudy" && !weekend {
		return httpsrv.CodeStrictDay
	}
	if control.LearningMode != "custom" {
		return nil
	}

	settings := control.DaySettings
	if weekend && control.SeparateWeekend {
		settings = control.Weekend
	}
	if w := settings.AllowedWindow; w != nil && !w.contains(now.Format("15:04")) {
		return httpsrv.CodeOutOfWindow
	}
	if settings.FunDailyMinutes == 0 && !settings.StudyBeforePlay {
		return nil
	}

	// Reopening would settle the active run, including an expired run awaiting
	// cleanup. Read both contributions in one snapshot: cleanup can transfer
	// the pending time into the daily total independently of the user's lock.
	var usedMS int64
	var completed bool
	err = tx.QueryRow(ctx, `
		WITH pending AS (
			SELECT started_at, GREATEST(started_at, LEAST($3::timestamptz, expires_at)) AS effective_end
			FROM fp.fp_run WHERE user_id=$1 AND ended_at IS NULL
		)
		SELECT COALESCE((SELECT fun_ms FROM fp.fp_user_daily WHERE user_id=$1 AND day=$2::date), 0)
		     + COALESCE((SELECT trunc(extract(epoch FROM effective_end - started_at) * 1000)::bigint
		                 FROM pending WHERE (effective_end AT TIME ZONE 'Asia/Shanghai')::date=$2::date), 0),
		       EXISTS (SELECT FROM fp.fp_plan_progress WHERE user_id=$1 AND last_completed_on=$2::date)`,
		uid, clock.Day(now), now).Scan(&usedMS, &completed)
	if err != nil {
		return err
	}
	if settings.FunDailyMinutes > 0 && usedMS >= int64(settings.FunDailyMinutes)*time.Minute.Milliseconds() {
		return httpsrv.CodeFunTimeUsedUp
	}
	if settings.StudyBeforePlay && !completed {
		return httpsrv.CodeStudyFirst
	}
	return nil
}

// HH:MM values are validated and zero-padded on write. A window is
// start-inclusive and end-exclusive, including when it spans midnight.
func (w Window) contains(hhmm string) bool {
	if w.Start > w.End {
		return hhmm >= w.Start || hhmm < w.End
	}
	return hhmm >= w.Start && hhmm < w.End
}
