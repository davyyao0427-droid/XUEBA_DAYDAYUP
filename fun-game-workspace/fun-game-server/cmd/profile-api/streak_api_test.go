package main

import (
	"context"
	"net/http"
	"reflect"
	"testing"
	"time"

	"xueba.local/server/internal/content"
)

type calendarDay11 struct {
	Date      string
	CheckedIn bool
}

type streakMilestone11 struct {
	content.Milestone
	Claimed bool
}

type streakView11 struct {
	ConsecutiveDays, TotalDays int
	Week                       []calendarDay11
	Milestones                 []streakMilestone11
}

func getStreak11(t *testing.T, f *planFixture07, uid int64, group string) streakView11 {
	t.Helper()
	rec := spriteRequest05(f.mux, "GET", "/api/streak", uid, group, "")
	var view streakView11
	spriteJSON05(t, rec, &view)
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control = %q", got)
	}
	return view
}

func Test11StreakRequiresSession(t *testing.T) {
	mux := dailyMux(t, "local", "", nil)
	dailyError(t, spriteRequest05(mux, "GET", "/api/streak", 0, "", ""), http.StatusUnauthorized, "SESSION_INVALID")
}

func Test11StreakReadsShanghaiCalendarAndConfiguredClaims(t *testing.T) {
	cfg := task03Fixture(t)
	task03FreeTier(cfg)["milestones"].([]any)[1].(map[string]any)["advancedBalls"] = 9
	f := settlementFixture10(t, cfg)
	f.now = time.Date(2026, 6, 7, 15, 59, 0, 0, time.UTC) // Sunday 23:59 in Shanghai.
	const user = 11
	ctx := context.Background()
	if _, err := f.db.Exec(ctx, `INSERT INTO fp.fp_streak (user_id, consecutive_days, total_days, last_checkin, claimed_milestones)
		VALUES (11, 2, 7, '2026-06-07', '{3,7}')`); err != nil {
		t.Fatal(err)
	}
	if _, err := f.db.Exec(ctx, `INSERT INTO fp.fp_user_daily (user_id, day, plan_completed)
		VALUES (11, '2026-05-31', true), (11, '2026-06-01', true), (11, '2026-06-05', false),
		       (11, '2026-06-06', true), (11, '2026-06-07', true), (12, '2026-06-04', true)`); err != nil {
		t.Fatal(err)
	}

	view := getStreak11(t, f, user, "")
	wantWeek := []calendarDay11{
		{"2026-06-01", true}, {"2026-06-02", false}, {"2026-06-03", false}, {"2026-06-04", false},
		{"2026-06-05", false}, {"2026-06-06", true}, {"2026-06-07", true},
	}
	wantMilestones := []streakMilestone11{
		{content.Milestone{Day: 3, AdvancedBalls: 3}, true},
		{content.Milestone{Day: 7, AdvancedBalls: 9, CardNo: 205}, true},
		{content.Milestone{Day: 14, AdvancedBalls: 8}, false},
		{content.Milestone{Day: 30, MasterBalls: 1, CardNo: 243}, false},
	}
	if view.ConsecutiveDays != 2 || view.TotalDays != 7 || !reflect.DeepEqual(view.Week, wantWeek) ||
		!reflect.DeepEqual(view.Milestones, wantMilestones) {
		t.Fatalf("Sunday streak = %+v", view)
	}

	f.now = f.now.Add(2 * time.Minute) // Monday 00:01, still Sunday in UTC.
	wantWeek = []calendarDay11{
		{"2026-06-08", false}, {"2026-06-09", false}, {"2026-06-10", false}, {"2026-06-11", false},
		{"2026-06-12", false}, {"2026-06-13", false}, {"2026-06-14", false},
	}
	for _, wantConsecutive := range []int{2, 0} {
		view = getStreak11(t, f, user, "")
		if view.ConsecutiveDays != wantConsecutive || view.TotalDays != 7 || !reflect.DeepEqual(view.Week, wantWeek) ||
			!reflect.DeepEqual(view.Milestones, wantMilestones) {
			t.Fatalf("streak at %s = %+v", f.now, view)
		}
		f.now = f.now.AddDate(0, 0, 1)
	}
}

func Test11StreakNewUserAndSavedControlGroup(t *testing.T) {
	f := settlementFixture10(t, nil)
	const user = 11
	fresh := getStreak11(t, f, user, "")
	if fresh.ConsecutiveDays != 0 || fresh.TotalDays != 0 || len(fresh.Week) != 7 || len(fresh.Milestones) != 4 {
		t.Fatalf("new account = %+v", fresh)
	}
	for _, day := range fresh.Week {
		if day.CheckedIn {
			t.Fatalf("new account has a check-in: %+v", day)
		}
	}
	for _, milestone := range fresh.Milestones {
		if milestone.Claimed {
			t.Fatalf("new account has a claim: %+v", milestone)
		}
	}
	// The persisted control group takes precedence over a later local header.
	expectDaily(t, spriteRequest05(f.mux, "PUT", "/api/profile", user, "control", `{"nickname":"对照"}`), false)
	saved := getStreak11(t, f, user, "full")
	if saved.Milestones == nil || len(saved.Milestones) != 0 || !reflect.DeepEqual(saved.Week, fresh.Week) {
		t.Fatalf("control group = %+v", saved)
	}
	var rows int
	if err := f.db.QueryRow(context.Background(), "SELECT count(*) FROM fp.fp_streak WHERE user_id=$1", user).Scan(&rows); err != nil || rows != 0 {
		t.Fatalf("GET created %d streak rows: %v", rows, err)
	}
}
