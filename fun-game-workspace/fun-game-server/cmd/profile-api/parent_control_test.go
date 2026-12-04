package main

import (
	"context"
	"reflect"
	"testing"
	"time"
)

const controlPath17 = "/api/parent/control"

func control17(t *testing.T, f *planFixture07, method, body string) map[string]any {
	t.Helper()
	var settings map[string]any
	spriteJSON05(t, spriteRequest05(f.mux, method, controlPath17, learner10, "", body), &settings)
	return settings
}

// Exercise both public endpoints against the same account and server clock.
func gate17(t *testing.T, f *planFixture07, reason string) run13 {
	t.Helper()
	var permission struct {
		Allowed *bool
		Reason  string
	}
	spriteJSON05(t, spriteRequest05(f.mux, "GET", permission13, learner10, "", ""), &permission)
	if permission.Allowed == nil || *permission.Allowed != (reason == "") || permission.Reason != reason {
		t.Fatalf("at %s: permission %v (allowed %v), want reason %q", f.now, permission, permission.Allowed, reason)
	}
	start := spriteRequest05(f.mux, "POST", runs13, learner10, "", "{}")
	if reason != "" {
		dailyError(t, start, 403, reason)
		return run13{}
	}
	return decodeRun13(t, start)
}

func Test17ParentControlRequiresSession(t *testing.T) {
	mux := dailyMux(t, "local", "", nil)
	for _, method := range []string{"GET", "PUT"} {
		dailyError(t, spriteRequest05(mux, method, controlPath17, 0, "", "{}"), 401, "SESSION_INVALID")
	}
}

func Test17DefaultAllowsAndWeekdayModeUsesShanghaiCalendar(t *testing.T) {
	f := settlementFixture10(t, nil)
	activeSprite10(t, f, "weekday", 0)
	defaults := control17(t, f, "GET", "")
	if defaults["learningMode"] != "free" || defaults["funDailyMinutes"] != float64(0) ||
		defaults["appDailyMinutes"] != float64(0) || defaults["allowedWindow"] != nil ||
		defaults["separateWeekend"] != false || defaults["studyBeforePlay"] != false {
		t.Fatalf("new account settings = %v", defaults)
	}
	f.now = time.Date(2026, 6, 9, 16, 1, 0, 0, time.UTC) // Wednesday 00:01 in Shanghai.
	first := gate17(t, f, "")
	f.now = f.now.Add(20 * time.Minute)
	checkReceipt15(t, postFinish15(f, first.RunID, learner10, "", `{"won":true}`), "true", 20*time.Minute)
	// Still Wednesday, already played 20 minutes, and has never finished a plan.
	gate17(t, f, "")
	control17(t, f, "PUT", `{"learningMode":"weekdayStudy"}`)
	gate17(t, f, "STRICT_DAY")
	f.now = time.Date(2026, 6, 12, 16, 1, 0, 0, time.UTC) // Friday UTC, Saturday locally.
	gate17(t, f, "")
}

func Test17CustomWindowsAndSeparateWeekend(t *testing.T) {
	f := settlementFixture10(t, nil)
	activeSprite10(t, f, "windows", 0)
	control17(t, f, "PUT", `{"learningMode":"custom","allowedWindow":{"start":"16:00","end":"18:00"},"separateWeekend":true,"weekend":{"allowedWindow":{"start":"22:00","end":"03:00"}}}`)
	for _, sample := range []struct {
		name              string
		day, hour, minute int // UTC
		reason            string
	}{
		{"before_weekday_open", 10, 7, 59, "OUT_OF_WINDOW"},
		{"weekday_open", 10, 8, 0, ""},
		{"weekday_last_minute", 10, 9, 59, ""},
		{"weekday_end", 10, 10, 0, "OUT_OF_WINDOW"},
		{"weekday_hours_on_saturday", 13, 8, 30, "OUT_OF_WINDOW"},
		{"weekend_overnight_open", 13, 14, 0, ""},
		{"sunday_before_end", 13, 18, 59, ""},
		{"sunday_end", 13, 19, 0, "OUT_OF_WINDOW"},
	} {
		t.Run(sample.name, func(t *testing.T) {
			f.now = time.Date(2026, 6, sample.day, sample.hour, sample.minute, 0, 0, time.UTC)
			gate17(t, f, sample.reason)
		})
	}
	// With the switch off even Sunday uses the ordinary window.
	control17(t, f, "PUT", `{"learningMode":"custom","allowedWindow":{"start":"16:00","end":"18:00"},"separateWeekend":false,"weekend":{"allowedWindow":{"start":"22:00","end":"03:00"}}}`)
	f.now = time.Date(2026, 6, 14, 8, 0, 0, 0, time.UTC)
	gate17(t, f, "")
}

func Test17QuotaCountsSettledAndOpenRunsWithoutClosingOnDenial(t *testing.T) {
	f := settlementFixture10(t, nil)
	activeSprite10(t, f, "quota", 0)
	// Saturday has an independent 15-minute limit; the weekday limit is 60.
	control17(t, f, "PUT", `{"learningMode":"custom","funDailyMinutes":60,"separateWeekend":true,"weekend":{"funDailyMinutes":15}}`)
	f.now = time.Date(2026, 6, 13, 7, 0, 0, 0, time.UTC)
	first := gate17(t, f, "")
	f.now = f.now.Add(10 * time.Minute)
	checkReceipt15(t, postFinish15(f, first.RunID, learner10, "", `{"won":false}`), "false", 10*time.Minute)
	gate17(t, f, "")
	f.now = f.now.Add(5*time.Minute - time.Millisecond)
	last := gate17(t, f, "")
	f.now = f.now.Add(time.Millisecond)
	gate17(t, f, "FUN_TIME_USED_UP")
	runCounts13(t, f, learner10, 3, last.RunID)
	checkFunDay13(t, f, "2026-06-13", 2, 15*time.Minute-time.Millisecond)
	checkReceipt15(t, postFinish15(f, last.RunID, learner10, "", `{"won":null}`), "null", time.Millisecond)
	gate17(t, f, "FUN_TIME_USED_UP")
	checkFunDay13(t, f, "2026-06-13", 3, 15*time.Minute)
	f.now = time.Date(2026, 6, 13, 16, 0, 0, 0, time.UTC)
	gate17(t, f, "")
}

func Test17UnreportedTimeoutUsesEffectiveSettlementDay(t *testing.T) {
	f := settlementFixture10(t, nil)
	activeSprite10(t, f, "midnight", 0)
	control17(t, f, "PUT", `{"learningMode":"custom","funDailyMinutes":15}`)
	f.now = time.Date(2026, 6, 10, 15, 35, 0, 0, time.UTC) // Shanghai 23:35; timeout at 23:55.
	gate17(t, f, "")
	f.now = f.now.Add(40 * time.Minute)
	gate17(t, f, "")
	checkFunDay13(t, f, "2026-06-10", 1, 20*time.Minute)
	checkFunDay13(t, f, "2026-06-11", 0, 0)
}

func Test17StudyFirstFollowsTodayPlanSettlement(t *testing.T) {
	f := settlementFixture10(t, nil)
	activeSprite10(t, f, "study", 0)
	control17(t, f, "PUT", `{"learningMode":"custom","studyBeforePlay":true}`)
	gate17(t, f, "STUDY_FIRST")
	settle10(t, f, saveRound10(t, f, "dailyPk", 50)).fields(t, settlementJSON10{"valid": false, "checkedIn": false})
	gate17(t, f, "STUDY_FIRST")
	settle10(t, f, saveRound10(t, f, "dailyPk", 2000)).fields(t, settlementJSON10{"valid": true, "checkedIn": true})
	gate17(t, f, "")
	f.now = time.Date(2026, 6, 8, 16, 0, 0, 0, time.UTC)
	gate17(t, f, "STUDY_FIRST")
}

func Test17RestrictionsAllowActiveRunCaptureFinishAndRetry(t *testing.T) {
	f, run := setupRun14(t, 0)
	f.now = f.now.Add(time.Minute)
	control17(t, f, "PUT", `{"learningMode":"weekdayStudy"}`)
	gate17(t, f, "STRICT_DAY")
	runCounts13(t, f, learner10, 1, run.RunID)
	catch := receiptFrom14(t, postCapture14(f, run.RunID, learner10, "", normal14))
	if !catch.Hit || catch.SpriteID == "" {
		t.Fatalf("active run lost its first guaranteed capture: %+v", catch)
	}
	for _, body := range []string{`{"won":true}`, `{"won":false}`} {
		checkReceipt15(t, postFinish15(f, run.RunID, learner10, "", body), "true", time.Minute,
			finishSprite15{catch.SpriteID, run.Encounters[0].CardNo})
	}
	gate17(t, f, "STRICT_DAY")
	checkFunDay13(t, f, "2026-06-08", 1, time.Minute)
}

func Test17EverySaveIsAuditedAndAuditFailureRollsBackSettings(t *testing.T) {
	f := settlementFixture10(t, nil)
	ctx := context.Background()
	defaults := control17(t, f, "GET", "")
	const custom = `{"learningMode":"custom","funDailyMinutes":15,"studyBeforePlay":true,"appDailyMinutes":90}`
	saved := control17(t, f, "PUT", custom)
	if saved["learningMode"] != "custom" || saved["funDailyMinutes"] != float64(15) ||
		saved["studyBeforePlay"] != true || saved["appDailyMinutes"] != float64(90) {
		t.Fatalf("PUT did not persist requested settings: %v", saved)
	}
	initialTime := f.now
	f.now = f.now.Add(time.Minute)
	control17(t, f, "PUT", custom)
	latest := control17(t, f, "PUT", `{"learningMode":"weekdayStudy"}`)
	if latest["learningMode"] != "weekdayStudy" || latest["appDailyMinutes"] != float64(0) {
		t.Fatalf("replacement settings = %v", latest)
	}
	if _, err := f.db.Exec(ctx, `ALTER TABLE fp.fp_parent_control_log ADD CONSTRAINT reject_audit_17 CHECK (false) NOT VALID`); err != nil {
		t.Fatal(err)
	}
	dailyError(t, spriteRequest05(f.mux, "PUT", controlPath17, learner10, "", custom), 503, "DEPENDENCY_UNAVAILABLE")
	if got := control17(t, f, "GET", ""); !reflect.DeepEqual(got, latest) {
		t.Fatalf("failed save changed settings to %v", got)
	}
	rows, err := f.db.Query(ctx, `SELECT before_settings, after_settings, changed_at FROM fp.fp_parent_control_log WHERE user_id=$1 ORDER BY id`, learner10)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	history := []map[string]any{defaults, saved, saved, latest}
	count := 0
	for rows.Next() {
		var before, after map[string]any
		var changed time.Time
		if err := rows.Scan(&before, &after, &changed); err != nil {
			t.Fatal(err)
		}
		wantTime := f.now
		if count == 0 {
			wantTime = initialTime
		}
		if count+1 >= len(history) || !reflect.DeepEqual(before, history[count]) || !reflect.DeepEqual(after, history[count+1]) || !changed.Equal(wantTime) {
			t.Fatalf("unexpected audit row %d: %v -> %v at %v", count, before, after, changed)
		}
		count++
	}
	if rows.Err() != nil || count != 3 {
		t.Fatalf("audit count=%d, error=%v; want three successful PUTs", count, rows.Err())
	}
	var other map[string]any
	spriteJSON05(t, spriteRequest05(f.mux, "GET", controlPath17, learner10+1, "", ""), &other)
	if !reflect.DeepEqual(other, defaults) {
		t.Fatalf("other account got %v, want defaults", other)
	}
}

func Test17SettingsValidateConfiguredOptionsAndWindows(t *testing.T) {
	cfg := task03Fixture(t)
	options := task03FreeTier(cfg)["parentOptions"].(map[string]any)
	options["learningModes"] = []string{"free", "custom"}
	options["funDailyMinutes"] = []int{0, 17}
	options["appDailyMinutes"] = []int{0, 75}
	options["studyBeforePlay"] = []bool{false}
	options["separateWeekend"] = []bool{false}
	f := settlementFixture10(t, cfg)
	saved := control17(t, f, "PUT", `{"learningMode":"custom","funDailyMinutes":17,"appDailyMinutes":75}`)
	for _, sample := range []struct{ name, body string }{
		{"mode", `{"learningMode":"weekdayStudy"}`},
		{"daily_limit", `{"learningMode":"custom","funDailyMinutes":15}`},
		{"app_limit", `{"learningMode":"custom","appDailyMinutes":30}`},
		{"weekend_toggle", `{"learningMode":"custom","separateWeekend":true}`},
		{"study_toggle", `{"learningMode":"custom","studyBeforePlay":true}`},
		{"missing_window_end", `{"learningMode":"custom","allowedWindow":{"start":"15:00"}}`},
		{"invalid_hour", `{"learningMode":"custom","allowedWindow":{"start":"27:00","end":"16:00"}}`},
		{"zero_length_window", `{"learningMode":"custom","allowedWindow":{"start":"15:00","end":"15:00"}}`},
		{"unknown_key", `{"learningMode":"free","userId":99}`},
		{"trailing_json", `{"learningMode":"free"}{}`},
	} {
		t.Run(sample.name, func(t *testing.T) {
			dailyError(t, spriteRequest05(f.mux, "PUT", controlPath17, learner10, "", sample.body), 400, "BAD_REQUEST")
		})
	}
	if got := control17(t, f, "GET", ""); !reflect.DeepEqual(got, saved) {
		t.Fatalf("invalid PUT changed saved settings to %v", got)
	}
	var count int
	err := f.db.QueryRow(context.Background(), `SELECT count(*) FROM fp.fp_parent_control_log WHERE user_id=$1`, learner10).Scan(&count)
	if err != nil || count != 1 {
		t.Fatalf("audit rows=%d err=%v, want one", count, err)
	}
}
