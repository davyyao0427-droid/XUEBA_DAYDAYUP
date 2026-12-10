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
	_, _, err := FunStayLimit(ctx, tx, uid, now)
	return err
}

// FunStayLimit checks the same admission rules for the forest and plaza.
// On admission it returns the remaining milliseconds and the reason to leave.
// Zero with an empty reason means the account has no stay limit.
func FunStayLimit(ctx context.Context, tx pgx.Tx, uid int64, now time.Time) (int64, httpsrv.ErrorCode, error) {
	control, err := Read(ctx, tx, uid)
	if err != nil {
		return 0, "", err
	}
	weekend := now.Weekday() == time.Saturday || now.Weekday() == time.Sunday
	if control.LearningMode == "weekdayStudy" && !weekend {
		return 0, "", httpsrv.CodeStrictDay
	}
	if control.LearningMode != "custom" {
		return 0, "", nil
	}

	settings := control.DaySettings
	if weekend && control.SeparateWeekend {
		settings = control.Weekend
	}
	var stayMS int64
	var reason httpsrv.ErrorCode
	if w := settings.AllowedWindow; w != nil {
		if !w.contains(now.Format("15:04")) {
			return 0, "", httpsrv.CodeOutOfWindow
		}
		end, err := time.ParseInLocation("2006-01-02 15:04", now.Format(time.DateOnly)+" "+w.End, now.Location())
		if err != nil {
			return 0, "", err
		}
		if !end.After(now) {
			end = end.AddDate(0, 0, 1) // window spans midnight
		}
		stayMS = max(1, end.Sub(now).Milliseconds())
		reason = httpsrv.CodeOutOfWindow
	}
	if settings.FunDailyMinutes == 0 && !settings.StudyBeforePlay {
		return stayMS, reason, nil
	}

	// Reopening would settle the active run, including an expired run awaiting
	// cleanup. Read all contributions in one snapshot: cleanup can transfer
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
		                 FROM pending WHERE (effective_end AT TIME ZONE 'Asia/Shanghai')::date=$2::date), 0)
		     + COALESCE((SELECT sum(LEAST(120000, GREATEST(0,
		                   trunc(extract(epoch FROM $3::timestamptz - created_at) * 1000)::bigint - counted_ms)))
		                 FROM fp.fp_plaza_session
		                 WHERE user_id=$1 AND status='reserved' AND ended_at IS NULL
		                   AND COALESCE(last_reported_at, created_at) >= $3::timestamptz - interval '2 hours'), 0),
		       EXISTS (SELECT FROM fp.fp_plan_progress WHERE user_id=$1 AND last_completed_on=$2::date)`,
		uid, clock.Day(now), now).Scan(&usedMS, &completed)
	if err != nil {
		return 0, "", err
	}
	if settings.FunDailyMinutes > 0 {
		remaining := int64(settings.FunDailyMinutes)*time.Minute.Milliseconds() - usedMS
		if remaining <= 0 {
			return 0, "", httpsrv.CodeFunTimeUsedUp
		}
		if stayMS == 0 || remaining < stayMS {
			stayMS, reason = remaining, httpsrv.CodeFunTimeUsedUp
		}
	}
	if settings.StudyBeforePlay && !completed {
		return 0, "", httpsrv.CodeStudyFirst
	}
	return stayMS, reason, nil
}

// HH:MM values are validated and zero-padded on write. A window is
// start-inclusive and end-exclusive, including when it spans midnight.
func (w Window) contains(hhmm string) bool {
	if w.Start > w.End {
		return hhmm >= w.Start || hhmm < w.End
	}
	return hhmm >= w.Start && hhmm < w.End
}
