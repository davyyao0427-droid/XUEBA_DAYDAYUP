package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"testing"
	"time"

	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/platform/httpsrv"
)

type answer09 struct {
	StepNo     int    `json:"stepNo"`
	QuestionID string `json:"questionId"`
	Type       string `json:"type"`
	ItemID     string `json:"itemId"`
	IsCorrect  *bool  `json:"isCorrect"`
	ElapsedMS  int    `json:"elapsedMs"`
	IsRepeat   bool   `json:"isRepeat"`
}

type session09 struct {
	session08
	NextStepNo int `json:"nextStepNo"`
}

func start09(t *testing.T, f *planFixture07, user int64) session09 {
	t.Helper()
	var s session09
	spriteJSON05(t, startRequest08(f.mux, user, "dailyPk"), &s)
	return s
}

func answers09(s session08) []answer09 {
	answers := make([]answer09, len(s.Questions))
	for i, q := range s.Questions {
		a := answer09{StepNo: i + 1, QuestionID: q["questionId"].(string), Type: q["type"].(string),
			ItemID: q["itemId"].(string), ElapsedMS: 1500 + i}
		if a.Type != "PK-T1" {
			correct := i%2 == 0
			a.IsCorrect = &correct
		}
		answers[i] = a
	}
	return answers
}

func progressBody09(t *testing.T, steps []answer09) string {
	t.Helper()
	b, err := json.Marshal(map[string]any{"steps": steps})
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func put09(f *planFixture07, uid int64, id, body string) *httptest.ResponseRecorder {
	return spriteRequest05(f.mux, "PUT", sessionsPath08+"/"+id+"/progress", uid, "", body)
}

func save09(t *testing.T, f *planFixture07, user int64, s session08, want int, steps ...answer09) int {
	t.Helper()
	var result struct {
		CompletedSteps *int
		NextStepNo     int
	}
	spriteJSON05(t, put09(f, user, s.SessionID, progressBody09(t, steps)), &result)
	if result.CompletedSteps == nil || *result.CompletedSteps != want {
		t.Fatalf("progress response did not report %d completed steps: %+v", want, result)
	}
	if result.NextStepNo < 1 {
		t.Fatalf("progress response has invalid next step number: %d", result.NextStepNo)
	}
	return result.NextStepNo
}

// Compare every recorded field to the request, including NULL versus false
// for correctness. An unexpected extra row also fails the comparison.
func checkSaved09(t *testing.T, f *planFixture07, s session08, want ...answer09) {
	t.Helper()
	rows, err := f.db.Query(context.Background(), `SELECT step_no, question_id, question_type, item_type,
		item_id, is_correct, elapsed_ms, is_repeat FROM fp.fp_practice_step WHERE session_id=$1 ORDER BY step_no`, s.SessionID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var got []answer09
	for rows.Next() {
		var a answer09
		var itemType string
		if err := rows.Scan(&a.StepNo, &a.QuestionID, &a.Type, &itemType, &a.ItemID, &a.IsCorrect, &a.ElapsedMS, &a.IsRepeat); err != nil {
			t.Fatal(err)
		}
		wantItemType := "word"
		if a.Type == "PK-T6" || a.Type == "PK-T7" {
			wantItemType = "sentence"
		}
		if itemType != wantItemType {
			t.Fatalf("step %d has item type %s, want %s", a.StepNo, itemType, wantItemType)
		}
		got = append(got, a)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	if len(got) != len(want) {
		t.Fatalf("stored step count = %d, want %d", len(got), len(want))
	}
	for i := range got {
		if !reflect.DeepEqual(got[i], want[i]) {
			t.Fatalf("stored row at step %d differs from its submitted result", want[i].StepNo)
		}
	}
}

func Test09ProgressRequiresSession(t *testing.T) {
	mux := dailyMux(t, "local", "", nil)
	dailyError(t, spriteRequest05(mux, "PUT", sessionsPath08+"/00000000000000000000000000000009/progress", 0, "", `{"steps":[]}`), 401, "SESSION_INVALID")
}

func Test09ResumeAfterSingleSavesAndRepeat(t *testing.T) {
	f := newPlanFixture07(t)
	const user = 9
	initial := start09(t, f, user)
	if initial.NextStepNo != 1 || initial.CompletedSteps != 0 {
		t.Fatalf("new session: next attempt = %d, completed = %d", initial.NextStepNo, initial.CompletedSteps)
	}
	s := initial.session08
	steps := answers09(s)
	if steps[5].IsCorrect == nil || *steps[5].IsCorrect {
		t.Fatal("fixture requires a wrong graded answer at step six")
	}
	for i := 0; i < 6; i++ {
		save09(t, f, user, s, i+1, steps[i])
	}
	repeat := steps[5]
	correct := true
	repeat.StepNo, repeat.IsRepeat, repeat.IsCorrect, repeat.ElapsedMS = 7, true, &correct, 2800
	save09(t, f, user, s, 6, repeat, repeat)
	save09(t, f, user, s, 6, repeat)
	next := steps[6]
	next.StepNo = 8
	save09(t, f, user, s, 7, next)
	checkSaved09(t, f, s, append(slices.Clone(steps[:6]), repeat, next)...)

	// Simulate re-entry through a fresh API instance sharing the persistent store.
	api := testAPI(t)
	api.clock = clock.New(func() time.Time { return f.now })
	f.mux = http.NewServeMux()
	if err := api.setup(&httpsrv.Server{Mux: f.mux}, f.db, nil); err != nil {
		t.Fatal(err)
	}
	s.CompletedSteps = 7
	resumed := start09(t, f, user)
	if resumed.NextStepNo != 9 {
		t.Fatalf("resumed after eight attempts: next step number = %d, want 9", resumed.NextStepNo)
	}
	if !reflect.DeepEqual(s, resumed.session08) {
		t.Fatal("re-entering changed the session snapshot or failed to restore its exact base-step cursor")
	}
	next = steps[7]
	next.StepNo = resumed.NextStepNo
	save09(t, f, user, s, 8, next)
}

func Test09OutOfOrderDuplicateStepsCloseOnlyContiguousGaps(t *testing.T) {
	f := newPlanFixture07(t)
	const user = 9
	s := start08(t, f, user, "dailyPk")
	steps := answers09(s)
	save09(t, f, user, s, 0, steps[4], steps[2], steps[2])
	if got := start09(t, f, user); got.CompletedSteps != 0 || got.NextStepNo != 1 {
		t.Fatalf("resume skipped a missing first step: completed = %d, next = %d", got.CompletedSteps, got.NextStepNo)
	}
	save09(t, f, user, s, 1, steps[0])
	save09(t, f, user, s, 1, steps[4], steps[3], steps[0])
	if got := start09(t, f, user); got.CompletedSteps != 1 || got.NextStepNo != 2 {
		t.Fatalf("resume skipped a gap at step two: completed = %d, next = %d", got.CompletedSteps, got.NextStepNo)
	}
	save09(t, f, user, s, 5, steps[1])
	save09(t, f, user, s, 5, steps[:5]...)
	checkSaved09(t, f, s, steps[:5]...)
	if got := start08(t, f, user, "dailyPk"); got.CompletedSteps != 5 || got.SessionID != s.SessionID {
		t.Fatal("filling the gap failed to resume after the fifth step")
	}
}

func Test09TwentyStepOfflineUploadAndReverseRetry(t *testing.T) {
	f := newPlanFixture07(t)
	const user = 9
	s := start08(t, f, user, "dailyPk")
	steps := answers09(s)
	if len(steps) != 20 {
		t.Fatalf("offline fixture issued %d questions", len(steps))
	}
	reverse := slices.Clone(steps)
	slices.Reverse(reverse)
	save09(t, f, user, s, 20, reverse...)
	checkSaved09(t, f, s, steps...)
	save09(t, f, user, s, 20, steps...)
	checkSaved09(t, f, s, steps...)
	if got := start08(t, f, user, "dailyPk"); got.CompletedSteps != 20 || got.SessionID != s.SessionID {
		t.Fatal("full upload did not leave the same active session ready for settlement")
	}
	var ledger, plans int
	if err := f.db.QueryRow(context.Background(), `SELECT
		(SELECT count(*) FROM fp.fp_asset_ledger WHERE user_id=$1),
		(SELECT count(*) FROM fp.fp_plan_progress WHERE user_id=$1)`, int64(user)).Scan(&ledger, &plans); err != nil || ledger != 0 || plans != 0 {
		t.Fatalf("progress upload changed reward or plan state: ledger=%d plans=%d err=%v", ledger, plans, err)
	}
}

func Test09ConcurrentOverlappingBatchesKeepEveryStepOnce(t *testing.T) {
	f := newPlanFixture07(t)
	const user = 9
	s := start08(t, f, user, "dailyPk")
	steps := answers09(s)
	first, last := progressBody09(t, steps[:12]), progressBody09(t, steps[8:])
	batches := []string{first, last, last, first}
	start := make(chan struct{})
	results := make(chan *httptest.ResponseRecorder, len(batches))
	for _, body := range batches {
		go func() {
			<-start
			results <- put09(f, user, s.SessionID, body)
		}()
	}
	close(start)
	for range batches {
		result := <-results
		if result.Code != 200 {
			t.Fatalf("overlapping save returned %d: %s", result.Code, result.Body)
		}
	}
	if got := start08(t, f, user, "dailyPk"); got.CompletedSteps != len(steps) {
		t.Fatalf("overlapping saves lost progress: got %d", got.CompletedSteps)
	}
	checkSaved09(t, f, s, steps...)
}

func Test09RejectOtherUsersAndClosedSessions(t *testing.T) {
	f := newPlanFixture07(t)
	const owner = 9
	s := start08(t, f, owner, "dailyPk")
	steps := answers09(s)
	save09(t, f, owner, s, 1, steps[0])
	next := progressBody09(t, steps[1:2])
	dailyError(t, put09(f, owner+1, s.SessionID, next), 400, "BAD_REQUEST")
	checkSaved09(t, f, s, steps[0])
	if _, err := f.db.Exec(context.Background(), `UPDATE fp.fp_practice_session
		SET status='settled', settled_at=$2 WHERE session_id=$1`, s.SessionID, f.now); err != nil {
		t.Fatal(err)
	}
	dailyError(t, put09(f, owner, s.SessionID, next), 400, "BAD_REQUEST")
	dailyError(t, put09(f, owner, s.SessionID, progressBody09(t, steps[:1])), 400, "BAD_REQUEST")
	checkSaved09(t, f, s, steps[0])
	var cursor int
	if err := f.db.QueryRow(context.Background(), "SELECT completed_steps FROM fp.fp_practice_session WHERE session_id=$1", s.SessionID).Scan(&cursor); err != nil || cursor != 1 {
		t.Fatalf("rejected save changed saved cursor: %d, %v", cursor, err)
	}

	old := start08(t, f, owner+1, "dailyPk")
	f.now = f.now.AddDate(0, 0, 1)
	fresh := start08(t, f, owner+1, "dailyPk")
	if fresh.SessionID == old.SessionID || fresh.CompletedSteps != 0 {
		t.Fatal("expected a fresh session after midnight")
	}
	dailyError(t, put09(f, owner+1, old.SessionID, progressBody09(t, answers09(old)[:1])), 400, "BAD_REQUEST")
	checkSaved09(t, f, old)
}

func Test09ConflictingOrInvalidBatchLeavesSavedStepsIntact(t *testing.T) {
	f := newPlanFixture07(t)
	const user = 9
	s := start08(t, f, user, "onboarding")
	steps := answers09(s)
	save09(t, f, user, s, 1, steps[0])
	conflict := steps[0]
	conflict.ElapsedMS++
	batchConflict := steps[1]
	batchConflict.ElapsedMS++
	wrongType := steps[2]
	wrongType.Type = "PK-T4"
	wrongItem := steps[2]
	wrongItem.ItemID += "-mismatch"
	unknownRepeat := steps[2]
	unknownRepeat.IsRepeat, unknownRepeat.QuestionID = true, "unissued"
	for _, test := range []struct {
		name string
		bad  answer09
	}{
		{"changed retry", conflict},
		{"conflicting new step number in same batch", batchConflict},
		{"wrong snapshot type", wrongType},
		{"wrong knowledge point", wrongItem},
		{"repeat of unissued question", unknownRepeat},
	} {
		t.Run(test.name, func(t *testing.T) {
			dailyError(t, put09(f, user, s.SessionID, progressBody09(t, []answer09{steps[1], test.bad})), 400, "BAD_REQUEST")
			checkSaved09(t, f, s, steps[0])
			if got := start08(t, f, user, "onboarding"); got.CompletedSteps != 1 {
				t.Fatalf("rejected batch advanced cursor to %d", got.CompletedSteps)
			}
		})
	}
	save09(t, f, user, s, 3, steps...)
	checkSaved09(t, f, s, steps...)
}

func Test09WrongScoreTypeRollsBackWholeBatch(t *testing.T) {
	f := newPlanFixture07(t)
	const user = 9
	s := start08(t, f, user, "dailyPk")
	steps := answers09(s)
	correct := true
	scoredFlip := steps[1]
	scoredFlip.IsCorrect = &correct
	missingScore := map[string]any{
		"stepNo": steps[5].StepNo, "questionId": steps[5].QuestionID, "type": steps[5].Type,
		"itemId": steps[5].ItemID, "elapsedMs": steps[5].ElapsedMS, "isRepeat": false,
	}
	for _, test := range []struct {
		name string
		bad  any
	}{
		{"ungraded flip with true", scoredFlip},
		{"graded question without isCorrect", missingScore},
	} {
		t.Run(test.name, func(t *testing.T) {
			body, err := json.Marshal(map[string]any{"steps": []any{steps[0], test.bad}})
			if err != nil {
				t.Fatal(err)
			}
			dailyError(t, put09(f, user, s.SessionID, string(body)), 400, "BAD_REQUEST")
			checkSaved09(t, f, s)
			resumed := start09(t, f, user)
			if resumed.CompletedSteps != 0 || resumed.NextStepNo != 1 {
				t.Fatalf("rejected batch changed cursor: completed = %d, next = %d", resumed.CompletedSteps, resumed.NextStepNo)
			}
		})
	}
}

func Test09SaveAdvancesLegacyCursorWithoutStepDetails(t *testing.T) {
	f := newPlanFixture07(t)
	const user = 9
	s := start08(t, f, user, "dailyPk")
	if _, err := f.db.Exec(context.Background(), `UPDATE fp.fp_practice_session
		SET completed_steps=7 WHERE session_id=$1`, s.SessionID); err != nil {
		t.Fatal(err)
	}
	checkSaved09(t, f, s)
	previous := start09(t, f, user)
	if previous.CompletedSteps != 7 || previous.NextStepNo != 8 {
		t.Fatalf("legacy cursor returned completed = %d, next = %d", previous.CompletedSteps, previous.NextStepNo)
	}
	answer := answers09(s)[previous.CompletedSteps]
	answer.StepNo = previous.NextStepNo
	save09(t, f, user, s, 8, answer)
	checkSaved09(t, f, s, answer)
	if got := start09(t, f, user); got.CompletedSteps != 8 || got.NextStepNo != 9 {
		t.Fatalf("legacy cursor after save: completed = %d, next = %d", got.CompletedSteps, got.NextStepNo)
	}
}

func Test09FirstQuestionCannotLeaveAnEarlierAttemptUnfillable(t *testing.T) {
	f := newPlanFixture07(t)
	const user = 9
	s := start08(t, f, user, "dailyPk")
	first := answers09(s)[0]
	first.StepNo = 2
	dailyError(t, put09(f, user, s.SessionID, progressBody09(t, []answer09{first})), 400, "BAD_REQUEST")
	checkSaved09(t, f, s)
	if got := start09(t, f, user); got.CompletedSteps != 0 || got.NextStepNo != 1 {
		t.Fatalf("invalid first attempt changed cursor to completed = %d, next = %d", got.CompletedSteps, got.NextStepNo)
	}
}

func Test09GapFilledAcrossRepeatReturnsUsableNextAttempt(t *testing.T) {
	f := newPlanFixture07(t)
	const user = 9
	s := start08(t, f, user, "dailyPk")
	steps := answers09(s)
	if steps[5].IsCorrect == nil || *steps[5].IsCorrect {
		t.Fatal("fixture requires a wrong answer on the sixth question")
	}
	save09(t, f, user, s, 6, steps[:6]...)
	repeat := steps[5]
	correct := true
	repeat.StepNo, repeat.IsRepeat, repeat.IsCorrect = 8, true, &correct
	eighth := steps[7]
	eighth.StepNo = 9
	if next := save09(t, f, user, s, 6, repeat, eighth); next != 7 {
		t.Fatalf("before the gap is filled, next attempt = %d, want 7", next)
	}
	next := save09(t, f, user, s, 8, steps[6])
	if next != 10 {
		t.Fatalf("after filling attempt 7, next attempt = %d, want 10", next)
	}
	ninth := steps[8]
	ninth.StepNo = next
	save09(t, f, user, s, 9, ninth)
	checkSaved09(t, f, s, append(slices.Clone(steps[:7]), repeat, eighth, ninth)...)
}
