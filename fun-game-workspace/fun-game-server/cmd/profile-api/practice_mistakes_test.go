package main

import (
	"context"
	"slices"
	"testing"
	"time"

	"xueba.local/server/deploy/postgres"
)

func checkMistake11(t *testing.T, f *planFixture07, kind, itemID string, wrong int, lastCorrect bool, lastWrong time.Time) {
	t.Helper()
	var count int
	var correct bool
	var at *time.Time
	err := f.db.QueryRow(context.Background(), `SELECT wrong_count, last_correct, last_wrong_at
		FROM fp.fp_mistake WHERE user_id=$1 AND item_type=$2 AND item_id=$3`,
		learner10, kind, itemID).Scan(&count, &correct, &at)
	if err != nil {
		t.Fatal(err)
	}
	if count != wrong || correct != lastCorrect || (at == nil) != lastWrong.IsZero() || (at != nil && !at.Equal(lastWrong)) {
		t.Fatalf("%s %s: got %d errors, latest correct %t, last error %v; want %d, %t, %v",
			kind, itemID, count, correct, at, wrong, lastCorrect, lastWrong)
	}
}

func Test11MistakesFollowAttemptOrderAcrossRetriesInvalidAndValidReplays(t *testing.T) {
	f := settlementFixture10(t, nil)
	s := start08(t, f, learner10, "dailyPk")
	steps := answers09(s)
	right, wrong := true, false
	for i := range steps {
		if steps[i].IsCorrect != nil {
			steps[i].IsCorrect = &right
		}
	}
	// The example day's first graded word and last sentence are both missed.
	// The same word is missed again in a repeat, then corrected.
	word, otherWord, sentence := steps[5].ItemID, steps[6].ItemID, steps[19].ItemID
	steps[5].IsCorrect, steps[19].IsCorrect = &wrong, &wrong
	for _, answer := range []*bool{&wrong, &right} {
		repeat := steps[5]
		repeat.StepNo, repeat.IsRepeat, repeat.IsCorrect = len(steps)+1, true, answer
		steps = append(steps, repeat)
	}
	slices.Reverse(steps) // Upload order differs from play order.
	f.now = f.now.Add(time.Minute)
	save09(t, f, learner10, s, len(s.Questions), steps...)
	settle10(t, f, s).fields(t, settlementJSON10{"valid": true})
	first := f.now
	original := func() {
		t.Helper()
		checkMistake11(t, f, "word", word, 2, true, first)
		checkMistake11(t, f, "word", otherWord, 0, true, time.Time{})
		checkMistake11(t, f, "sentence", sentence, 1, false, first)
	}
	original()

	f.now = f.now.Add(time.Minute)
	settle10(t, f, s) // Receipt retry cannot count any attempt twice.
	original()
	fast := saveRound10(t, f, "replayPk", 40)
	settle10(t, f, fast).fields(t, settlementJSON10{"valid": false})
	original()

	replay := start08(t, f, learner10, "replayPk")
	steps = answers09(replay)
	for i := range steps {
		if steps[i].IsCorrect != nil {
			steps[i].IsCorrect = &right
		}
	}
	index := slices.IndexFunc(steps, func(a answer09) bool { return a.ItemID == word && a.IsCorrect != nil })
	if index < 0 {
		t.Fatal("expected the day-one word in the replay")
	}
	steps[index].IsCorrect = &wrong
	// A last wrong repeat makes the word eligible for priority in the next replay.
	repeat := steps[index]
	repeat.StepNo, repeat.IsRepeat, repeat.IsCorrect = len(steps)+1, true, &wrong
	steps = append(steps, repeat)
	f.now = f.now.Add(time.Minute)
	save09(t, f, learner10, replay, len(replay.Questions), steps...)
	settle10(t, f, replay).fields(t, settlementJSON10{"valid": true})
	checkMistake11(t, f, "word", word, 4, false, f.now)
	checkMistake11(t, f, "sentence", sentence, 1, true, first)
	next := start08(t, f, learner10, "replayPk")
	if next.Questions[5]["itemId"] != word {
		t.Fatal("next replay did not prioritize the latest missed word in the first graded word question")
	}
}

func Test11UpgradeBackfillsOnlyValidGradedHistory(t *testing.T) {
	f := settlementFixture10(t, nil)
	session := start08(t, f, learner10, "dailyPk")
	steps := answers09(session)
	right, wrong := true, false
	for i := range steps {
		if steps[i].IsCorrect != nil {
			steps[i].IsCorrect = &right
		}
	}
	steps[5].IsCorrect = &wrong
	repeat := steps[5]
	repeat.StepNo, repeat.IsRepeat, repeat.IsCorrect = len(steps)+1, true, &right
	save09(t, f, learner10, session, len(steps), append(steps, repeat)...)
	validAt := f.now.Add(time.Minute)
	f.now = validAt
	invalid := saveRound10(t, f, "onboarding", 40)

	ctx := context.Background()
	conn, err := f.db.Acquire(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Release()
	var latest int
	if err := conn.QueryRow(ctx, "SELECT max(version) FROM fp.schema_migrations").Scan(&latest); err != nil {
		t.Fatal(err)
	}
	for version := latest; version > 10; version-- {
		if _, err := postgres.Run(ctx, conn.Conn(), "down"); err != nil {
			t.Fatal(err)
		}
	}
	// Migration 010 stored receipts and detailed answers but had no mistake
	// or check-in tables. A later fast round must leave the valid results intact.
	if _, err := conn.Exec(ctx, `UPDATE fp.fp_practice_session SET status='settled',
		settled_at=$2, settlement_result='{"valid":true,"checkedIn":false}' WHERE session_id=$1`,
		session.SessionID, validAt); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(ctx, `UPDATE fp.fp_practice_session SET status='settled',
		settled_at=$2, settlement_result='{"valid":false,"checkedIn":false}' WHERE session_id=$1`,
		invalid.SessionID, f.now); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(ctx, "UPDATE fp.fp_practice_step SET is_correct=false WHERE session_id=$1", invalid.SessionID); err != nil {
		t.Fatal(err)
	}
	for _, want := range []int{latest - 10, 0} {
		changed, err := postgres.Run(ctx, conn.Conn(), "up")
		if err != nil || len(changed) != want {
			t.Fatalf("upgrade changed %v, want %d changes: %v", changed, want, err)
		}
		checkMistake11(t, f, "word", steps[5].ItemID, 1, true, validAt)
		var wrongCount, tracked, expected int
		if err := conn.QueryRow(ctx, `SELECT sum(wrong_count), count(*),
			(SELECT count(DISTINCT (item_type,item_id)) FROM fp.fp_practice_step
			 WHERE session_id=$1 AND is_correct IS NOT NULL)
			FROM fp.fp_mistake WHERE user_id=$2`, session.SessionID, learner10).Scan(&wrongCount, &tracked, &expected); err != nil {
			t.Fatal(err)
		}
		if wrongCount != 1 || tracked != expected {
			t.Fatalf("backfill tracked %d items and %d mistakes; want %d items and one mistake", tracked, wrongCount, expected)
		}
	}
	history := settle10(t, f, session)
	history.fields(t, settlementJSON10{"valid": true, "checkedIn": false})
	checkProgress11(t, f, 0, 0, "")
}
