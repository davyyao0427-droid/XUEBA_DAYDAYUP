package main

import (
	"context"
	"fmt"
	"net/http/httptest"
	"reflect"
	"slices"
	"testing"
	"time"

	"xueba.local/server/internal/platform/clock"
)

// Check the account counters against the actual marked calendar dates. Invalid
// or replay rounds can create daily statistics without creating a check-in.
func checkProgress11(t *testing.T, f *planFixture07, consecutive, total int, last string, claims ...int) {
	t.Helper()
	var streakDays, totalDays, markedDays int
	var lastDate string
	var claimed []int
	err := f.db.QueryRow(context.Background(), `SELECT
		COALESCE(s.consecutive_days,0), COALESCE(s.total_days,0), COALESCE(to_char(s.last_checkin,'YYYY-MM-DD'),''),
		s.claimed_milestones, (SELECT count(*) FROM fp.fp_user_daily WHERE user_id=$1 AND plan_completed)
		FROM (VALUES ($1::bigint)) AS account(user_id) LEFT JOIN fp.fp_streak s USING (user_id)`, learner10).
		Scan(&streakDays, &totalDays, &lastDate, &claimed, &markedDays)
	if err != nil {
		t.Fatal(err)
	}
	if streakDays != consecutive || totalDays != total || markedDays != total || lastDate != last || !slices.Equal(claimed, claims) {
		t.Fatalf("streak=%d total=%d calendar marks=%d last=%q claims=%v, want %d, %d marks, %q and %v",
			streakDays, totalDays, markedDays, lastDate, claimed, consecutive, total, last, claims)
	}
}

func Test11OnlyValidDailyPKChecksInOnceAcrossRoundsAndBooks(t *testing.T) {
	f := newPlanFixture07(t)
	f.now = f.now.Add(30 * time.Second) // 23:59:30 in Shanghai.
	beforeMidnight := clock.Day(f.now)
	f.selectBook(t, learner10, f.first.BookID)
	onboarding := settle10(t, f, saveRound10(t, f, "onboarding", 1500))
	onboarding.fields(t, settlementJSON10{"valid": true, "checkedIn": false})
	invalid := settle10(t, f, saveRound10(t, f, "dailyPk", 50))
	invalid.fields(t, settlementJSON10{"valid": false, "checkedIn": false, "milestoneRewards": []any{}})
	checkProgress11(t, f, 0, 0, "")
	f.expectDay(t, learner10, f.first, 1, 1, false)
	s := saveRound10(t, f, "dailyPk", 1500)
	// The plan credited at settlement is the issued book even if a parent
	// switches the selected book while this session is active.
	f.selectBook(t, learner10, f.second.BookID)
	r := settle10(t, f, s)
	r.fields(t, settlementJSON10{"valid": true, "checkedIn": true, "milestoneRewards": []any{}})
	f.expectDay(t, learner10, f.second, 1, 1, true)
	dailyError(t, startRequest08(f.mux, learner10, "dailyPk"), 400, "BAD_REQUEST")
	f.selectBook(t, learner10, f.first.BookID)
	f.expectDay(t, learner10, f.first, 1, 1, true)
	replay := settle10(t, f, saveRound10(t, f, "replayPk", 1500))
	replay.fields(t, settlementJSON10{"valid": true, "checkedIn": false, "milestoneRewards": []any{}})
	if again := settle10(t, f, s); !reflect.DeepEqual(r, again) {
		t.Fatalf("retry after replay returned changed receipt: %v", again)
	}
	checkProgress11(t, f, 1, 1, clock.Day(f.now))
	var previousDayMarked bool
	if err := f.db.QueryRow(context.Background(), "SELECT plan_completed FROM fp.fp_user_daily WHERE user_id=$1 AND day=$2::date", learner10, beforeMidnight).Scan(&previousDayMarked); err != nil || previousDayMarked || clock.Day(f.now) == beforeMidnight {
		t.Fatalf("midnight settlement charged the start date %s: marked=%t, err=%v", beforeMidnight, previousDayMarked, err)
	}
	f.now = f.now.AddDate(0, 0, 1)
	f.expectDay(t, learner10, f.first, 1, 2, false)
	f.selectBook(t, learner10, f.second.BookID)
	f.expectDay(t, learner10, f.second, 1, 1, false)
}

func Test11LegacyDailyRewardUsedStillAllowsFirstPlanCheckIn(t *testing.T) {
	f := settlementFixture10(t, nil)
	id := activeSprite10(t, f, "prior-day-reward", 100)
	// Version 010 had already paid today's daily PK reward. Its daily row
	// survives migration with no completed plan or calendar mark.
	day := clock.Day(f.now)
	if _, err := f.db.Exec(context.Background(), `INSERT INTO fp.fp_user_daily
		(user_id, day, xp_earned, daily_pk_count, study_ms) VALUES ($1,$2::date,100,1,40000)`, learner10, day); err != nil {
		t.Fatal(err)
	}
	s := saveRound10(t, f, "dailyPk", 1500)
	r := settle10(t, f, s)
	r.expect(t, true, 0, 0)
	r.fields(t, settlementJSON10{"checkedIn": true})
	if retry := settle10(t, f, s); !reflect.DeepEqual(retry, r) {
		t.Fatalf("retry changed legacy-account receipt: %v", retry)
	}
	f.expectDay(t, learner10, f.first, 1, 1, true)
	checkProgress11(t, f, 1, 1, day)
	checkDay10(t, f, day, counters10{xp: 100, daily: 2, studyMS: 70000})
	checkSprite10(t, f, id, 2, 0, 20)
	checkBalls10(t, f, 0, 0)
}

func Test11MissingTwoDatesKeepsPlanAndRestartsOnlyConsecutiveDays(t *testing.T) {
	f := settlementFixture10(t, nil)
	for day := 1; day <= 2; day++ {
		f.expectDay(t, learner10, f.first, 1, day, false)
		settle10(t, f, saveRound10(t, f, "dailyPk", 1500)).fields(t, settlementJSON10{"checkedIn": true})
		checkProgress11(t, f, day, day, clock.Day(f.now))
		f.now = f.now.AddDate(0, 0, 1)
	}
	for range 2 {
		f.expectDay(t, learner10, f.first, 1, 3, false)
		f.now = f.now.AddDate(0, 0, 1)
	}
	f.expectDay(t, learner10, f.first, 1, 3, false)
	r := settle10(t, f, saveRound10(t, f, "dailyPk", 1500))
	r.fields(t, settlementJSON10{"checkedIn": true, "milestoneRewards": []any{milestone11(3, 3, 0, 0)}})
	checkProgress11(t, f, 1, 3, clock.Day(f.now), 3)
	checkBalls10(t, f, 9, 4)

	view := getStreak11(t, f, learner10, "")
	wantWeek := []calendarDay11{
		{"2026-06-08", true}, {"2026-06-09", true}, {"2026-06-10", false}, {"2026-06-11", false},
		{"2026-06-12", true}, {"2026-06-13", false}, {"2026-06-14", false},
	}
	if view.ConsecutiveDays != 1 || view.TotalDays != 3 || !slices.Equal(view.Week, wantWeek) || len(view.Milestones) != 4 {
		t.Fatalf("streak query after returning on Friday: %+v", view)
	}
	for _, m := range view.Milestones {
		if m.Claimed != (m.Day == 3) {
			t.Fatalf("unexpected claim after three completed days: %+v", m)
		}
	}
	if m := view.Milestones[0]; m.Day != 3 || m.AdvancedBalls != 3 || !m.Claimed {
		t.Fatalf("query does not show today's three-ball milestone: %+v", m)
	}
}

func milestone11(day, advanced, master, card int) map[string]any {
	return map[string]any{"day": float64(day), "advancedBalls": float64(advanced),
		"masterBalls": float64(master), "cardNo": float64(card)}
}

func concurrentSettlement11(t *testing.T, f *planFixture07, s session08) settlementJSON10 {
	t.Helper()
	const requests = 10
	start := make(chan struct{})
	replies := make(chan *httptest.ResponseRecorder, requests)
	for range requests {
		go func() {
			<-start
			replies <- postSettlement10(f.mux, learner10, s.SessionID)
		}()
	}
	close(start)
	var original settlementJSON10
	for range requests {
		var r settlementJSON10
		spriteJSON05(t, <-replies, &r)
		if original == nil {
			original = r
		} else if !reflect.DeepEqual(r, original) {
			t.Fatalf("concurrent milestone settlements disagree: %v / %v", r, original)
		}
	}
	return original
}

// Follow the shipped K34 thresholds with 30 actual daily PK sessions. Each
// example book has two five-day units. No prior progress or asset is seeded.
func Test11FiveDayUnitsAndAllFourMilestonesGrantOnce(t *testing.T) {
	f := settlementFixture10(t, nil, "second-book", "third-book")
	books := []string{f.first.BookID, "second-book", "third-book"}
	milestones := map[int]map[string]any{
		3: milestone11(3, 3, 0, 0), 7: milestone11(7, 5, 0, 205),
		14: milestone11(14, 8, 0, 0), 30: milestone11(30, 0, 1, 243),
	}
	var claimed []int
	for day := 1; day <= 30; day++ {
		book := f.first
		book.BookID = books[(day-1)/10]
		if day%10 == 1 {
			f.selectBook(t, learner10, book.BookID)
		}
		unit, planDay := (day-1)%10/5+1, (day-1)%5+1
		f.expectDay(t, learner10, book, unit, planDay, false)
		s := saveRound10(t, f, "dailyPk", 1500)
		if s.BookID != book.BookID || s.UnitID != book.Units[unit-1].UnitID || s.DayNo != planDay {
			t.Fatalf("day %d issued %s/%s/%d, want %s/%s/%d", day, s.BookID, s.UnitID, s.DayNo, book.BookID, book.Units[unit-1].UnitID, planDay)
		}
		var r settlementJSON10
		if day == 7 {
			// Both a ball grant and a sprite grant race on the same milestone.
			r = concurrentSettlement11(t, f, s)
		} else {
			r = settle10(t, f, s)
		}
		want := []any{}
		if award, ok := milestones[day]; ok {
			want = append(want, award)
			claimed = append(claimed, day)
		}
		r.fields(t, settlementJSON10{"valid": true, "checkedIn": true, "milestoneRewards": want})
		checkProgress11(t, f, day, day, clock.Day(f.now), claimed...)
		if day%10 == 0 {
			p := f.getPlan(t, learner10, "")
			if !p.BookCompleted || !p.CompletedToday {
				t.Fatalf("finished %s on day %d, got plan %+v", book.BookID, day, p)
			}
		}
		f.now = f.now.AddDate(0, 0, 1)
	}
	// Sixty daily balls plus 3+5+8 milestone balls; one ledger entry for
	// every daily grant and exactly one entry per granted milestone ball type.
	for _, want := range []struct {
		kind             string
		balance, entries int
	}{{"advanced", 76, 33}, {"master", 1, 1}} {
		var balance, delta, entries int
		err := f.db.QueryRow(context.Background(), `SELECT balance,
			(SELECT sum(delta) FROM fp.fp_asset_ledger WHERE user_id=$1 AND ball_kind=$2),
			(SELECT count(*) FROM fp.fp_asset_ledger WHERE user_id=$1 AND ball_kind=$2)
			FROM fp.fp_ball_balance WHERE user_id=$1 AND ball_kind=$2`, learner10, want.kind).Scan(&balance, &delta, &entries)
		if err != nil || balance != want.balance || delta != want.balance || entries != want.entries {
			t.Fatalf("%s balance=%d ledger total=%d entries=%d, want %d and %d entries: %v",
				want.kind, balance, delta, entries, want.balance, want.entries, err)
		}
	}
	var cards []int
	err := f.db.QueryRow(context.Background(), `SELECT array_agg(species_no ORDER BY species_no)
		FROM fp.fp_sprite WHERE user_id=$1 AND source_type='milestone' AND status='normal'`, learner10).Scan(&cards)
	if err != nil || !slices.Equal(cards, []int{205, 243}) {
		t.Fatalf("milestone sprites = %v, want one SR 205 and one SSR 243: %v", cards, err)
	}
}

func Test11ControlAdvancesThroughSpriteMilestoneWithoutAssets(t *testing.T) {
	f := settlementFixture10(t, nil)
	expectDaily(t, spriteRequest05(f.mux, "PUT", "/api/profile", learner10, "control", `{"nickname":"对照"}`), false)
	for day := 1; day <= 7; day++ {
		r := settle10(t, f, saveRound10(t, f, "dailyPk", 1500))
		r.expect(t, true, 0, 0)
		r.fields(t, settlementJSON10{"checkedIn": true, "milestoneRewards": []any{}})
		checkProgress11(t, f, day, day, clock.Day(f.now))
		f.now = f.now.AddDate(0, 0, 1)
	}
	checkBalls10(t, f, 0, 0)
	var sprites int
	if err := f.db.QueryRow(context.Background(), "SELECT count(*) FROM fp.fp_sprite WHERE user_id=$1", learner10).Scan(&sprites); err != nil || sprites != 0 {
		t.Fatalf("control account received %d sprites: %v", sprites, err)
	}
	f.expectDay(t, learner10, f.first, 2, 3, false)
}

func Test11LateFailureRollsBackPlanCheckInAndMilestoneTogether(t *testing.T) {
	cfg := task03Fixture(t)
	// Move the sprite milestone to day one to exercise a rollback of every
	// kind of award inside the same transaction.
	task03FreeTier(cfg)["milestones"] = []map[string]int{{"day": 1, "advancedBalls": 5, "masterBalls": 0, "cardNo": 205}}
	f := settlementFixture10(t, cfg)
	s := saveRound10(t, f, "dailyPk", 1500)
	ctx := context.Background()
	if _, err := f.db.Exec(ctx, `ALTER TABLE fp.fp_practice_session ADD CONSTRAINT fail_test11 CHECK (status <> 'settled')`); err != nil {
		t.Fatal(err)
	}
	dailyError(t, postSettlement10(f.mux, learner10, s.SessionID), 503, "DEPENDENCY_UNAVAILABLE")
	f.expectDay(t, learner10, f.first, 1, 1, false)
	checkProgress11(t, f, 0, 0, "")
	checkBalls10(t, f, 0, 0)
	for _, table := range []string{"fp_plan_progress", "fp_sprite", "fp_sprite_dex", "fp_user_daily", "fp_mistake"} {
		var n int
		if err := f.db.QueryRow(ctx, fmt.Sprintf("SELECT count(*) FROM fp.%s WHERE user_id=$1", table), learner10).Scan(&n); err != nil || n != 0 {
			t.Fatalf("failed settlement left %d rows in %s: %v", n, table, err)
		}
	}
	if _, err := f.db.Exec(ctx, "ALTER TABLE fp.fp_practice_session DROP CONSTRAINT fail_test11"); err != nil {
		t.Fatal(err)
	}
	r := settle10(t, f, s)
	r.fields(t, settlementJSON10{"valid": true, "checkedIn": true, "milestoneRewards": []any{milestone11(1, 5, 0, 205)}})
	checkProgress11(t, f, 1, 1, clock.Day(f.now), 1)
	checkBalls10(t, f, 7, 2)
}
