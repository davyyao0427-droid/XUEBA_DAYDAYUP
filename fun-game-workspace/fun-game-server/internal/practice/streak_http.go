package practice

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/platform/httpsrv"
	"xueba.local/server/internal/profile"
)

type checkInDay struct {
	Date      string `json:"date"`
	CheckedIn bool   `json:"checkedIn"`
}

type milestoneStatus struct {
	content.Milestone
	Claimed bool `json:"claimed"`
}

type streakResponse struct {
	ConsecutiveDays int               `json:"consecutiveDays"`
	TotalDays       int               `json:"totalDays"`
	Week            [7]checkInDay     `json:"week"`
	Milestones      []milestoneStatus `json:"milestones"`
}

func streakHandler(db *pgxpool.Pool, rules *content.Store, serverClock clock.Clock, sessions profile.DailySessionVerifier, local bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		uid, group, code := profile.DailyIdentity(r, sessions, local)
		if code != "" {
			httpsrv.WriteError(w, r, code)
			return
		}
		view, err := readStreak(r.Context(), db, uid, group, rules.Snapshot().Tiers["free"].Milestones, serverClock.Now())
		if err != nil {
			httpsrv.WriteError(w, r, httpsrv.CodeDependencyUnavailable)
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_ = json.NewEncoder(w).Encode(view)
	}
}

func readStreak(ctx context.Context, db *pgxpool.Pool, uid int64, group string, milestones []content.Milestone, now time.Time) (streakResponse, error) {
	// The injected server clock returns Shanghai time. Use Monday as day zero.
	daysSinceMonday := (int(now.Weekday()) + 6) % 7
	monday := now.AddDate(0, 0, -daysSinceMonday)
	view := streakResponse{Milestones: []milestoneStatus{}}
	var claimed, checkedDays []int
	// A single snapshot keeps the badge, calendar and totals consistent if a
	// settlement commits during this read. A new account needs no database row.
	err := db.QueryRow(ctx, `SELECT
		CASE WHEN s.last_checkin >= $2::date - 1 THEN s.consecutive_days ELSE 0 END,
		COALESCE(s.total_days, 0), s.claimed_milestones, COALESCE(p.experiment_group, $4),
		ARRAY(SELECT day - $3::date FROM fp.fp_user_daily
		      WHERE user_id=$1 AND plan_completed AND day BETWEEN $3::date AND $2::date)
		FROM (VALUES ($1::bigint)) AS account(user_id)
		LEFT JOIN fp.fp_streak s USING (user_id)
		LEFT JOIN fp.fp_practice_profile p USING (user_id)`,
		uid, clock.Day(now), clock.Day(monday), group).Scan(&view.ConsecutiveDays, &view.TotalDays, &claimed, &group, &checkedDays)
	if err != nil {
		return streakResponse{}, err
	}
	for i := range view.Week {
		view.Week[i] = checkInDay{
			Date:      clock.Day(monday.AddDate(0, 0, i)),
			CheckedIn: slices.Contains(checkedDays, i),
		}
	}
	if group != profile.ControlGroup {
		for _, reward := range milestones {
			view.Milestones = append(view.Milestones, milestoneStatus{Milestone: reward, Claimed: slices.Contains(claimed, reward.Day)})
		}
	}
	return view, nil
}
