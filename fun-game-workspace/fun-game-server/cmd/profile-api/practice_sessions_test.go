package main

import (
	"context"
	"encoding/hex"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"slices"
	"testing"
	"time"

	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/platform/httpsrv"
)

const sessionsPath08 = "/api/practice/sessions"

type session08 struct {
	SessionID, Type, BookID, UnitID string
	DayNo, CompletedSteps           int
	Questions                       []map[string]any
	Opponent                        struct {
		Nickname    string
		AvatarNo    int
		StepSeconds []int
	}
}

func startRequest08(mux *http.ServeMux, user int64, kind string) *httptest.ResponseRecorder {
	return spriteRequest05(mux, "POST", sessionsPath08, user, "", fmt.Sprintf(`{"type":%q}`, kind))
}

func start08(t *testing.T, f *planFixture07, user int64, kind string) session08 {
	t.Helper()
	var s session08
	spriteJSON05(t, startRequest08(f.mux, user, kind), &s)
	if b, err := hex.DecodeString(s.SessionID); err != nil || len(b) != 16 || s.Type != kind {
		t.Fatalf("invalid %s session ID or type", kind)
	}
	return s
}

func checkQuestions08(t *testing.T, s session08, unit content.Unit, days []content.PlanDay) {
	t.Helper()
	template := days[len(days)-1].Template
	if len(s.Questions) != len(template) || s.UnitID != unit.UnitID {
		t.Fatalf("got %d questions for unit %q, want %d for %q", len(s.Questions), s.UnitID, len(template), unit.UnitID)
	}
	ids := make(map[string]bool)
	for i, q := range s.Questions {
		qid, _ := q["questionId"].(string)
		item, _ := q["itemId"].(string)
		if qid == "" || ids[qid] || q["type"] != template[i] {
			t.Fatalf("step %d has missing/duplicate ID or differs from template", i+1)
		}
		ids[qid] = true
		core := slices.ContainsFunc(days, func(d content.PlanDay) bool {
			if template[i] == "PK-T6" || template[i] == "PK-T7" {
				return slices.Contains(d.CoreSentenceIDs, item)
			}
			return slices.Contains(d.CoreWordIDs, item)
		})
		if !core {
			t.Fatalf("step %d (%s) subject %q outside eligible plan days", i+1, template[i], item)
		}
	}
}

func Test08StartRequiresSessionAndSupportedType(t *testing.T) {
	mux := dailyMux(t, "local", "", nil)
	dailyError(t, startRequest08(mux, 0, "dailyPk"), 401, "SESSION_INVALID")
	for _, body := range []string{`{}`, `{"type":"vocab"}`, `{"type":"dailyPk"}{}`} {
		dailyError(t, spriteRequest05(mux, "POST", sessionsPath08, 8, "", body), 400, "BAD_REQUEST")
	}
}

func Test08ConcurrentStartResumesSavedSnapshotAfterConfigAndBookChange(t *testing.T) {
	f := newPlanFixture07(t)
	const user, simultaneous = 8, 10
	start := make(chan struct{})
	replies := make(chan *httptest.ResponseRecorder, simultaneous)
	for range simultaneous {
		go func() {
			<-start
			replies <- startRequest08(f.mux, user, "dailyPk")
		}()
	}
	close(start)
	var first session08
	for i := 0; i < simultaneous; i++ {
		var s session08
		spriteJSON05(t, <-replies, &s)
		if i == 0 {
			first = s
		} else if !reflect.DeepEqual(s, first) {
			t.Fatal("concurrent starts returned different sessions or snapshots")
		}
	}
	if first.Type != "dailyPk" || first.BookID != f.first.BookID || first.DayNo != 1 || first.CompletedSteps != 0 {
		t.Fatal("new session did not start at the selected book's first plan day")
	}
	unit := f.first.Units[0]
	checkQuestions08(t, first, unit, unit.PlanDays[:1])
	opponent := first.Opponent
	if opponent.Nickname != "学习伙伴" || opponent.AvatarNo != 1 || len(opponent.StepSeconds) != 20 {
		t.Fatalf("wrong configured PK opponent: %+v", opponent)
	}
	for _, seconds := range opponent.StepSeconds {
		if seconds < 4 || seconds > 8 {
			t.Fatalf("opponent step duration %d outside 4–8 seconds", seconds)
		}
	}
	// Seed the committed cursor that the progress endpoint will write in task 09.
	tag, err := f.db.Exec(context.Background(), `UPDATE fp.fp_practice_session SET completed_steps=7 WHERE user_id=$1`, int64(user))
	if err != nil || tag.RowsAffected() != 1 {
		t.Fatalf("expected one persisted session; rows=%d, err=%v", tag.RowsAffected(), err)
	}
	first.CompletedSteps = 7
	f.selectBook(t, user, f.second.BookID)

	// Start another service instance with changed content/opponent configuration.
	// Its first POST for this user must still read the complete stored snapshot.
	cfg := task03Fixture(t)
	cfg["contentVersion"] = f.b.Version
	task03FreeTier(cfg)["opponent"].(map[string]any)["nickname"] = "新对手"
	task03Write(t, os.Getenv("FUN_PRACTICE_CONFIG"), cfg)
	api := testAPI(t)
	api.clock = clock.New(func() time.Time { return f.now })
	f.mux = http.NewServeMux()
	if err := api.setup(&httpsrv.Server{Mux: f.mux}, f.db, nil); err != nil {
		t.Fatal(err)
	}
	resumed := start08(t, f, user, "dailyPk")
	if !reflect.DeepEqual(first, resumed) {
		t.Fatal("resume changed progress, question content/answers, plan or opponent")
	}
	other := start08(t, f, user+1, "dailyPk")
	if other.SessionID == resumed.SessionID || other.CompletedSteps != 0 || other.Opponent.Nickname != "新对手" {
		t.Fatal("fresh user did not receive an independent new-config session")
	}
}

func Test08ShanghaiMidnightExpiresSessionAndClearsProgress(t *testing.T) {
	f := newPlanFixture07(t)
	const user = 8
	before := start08(t, f, user, "dailyPk")
	if _, err := f.db.Exec(context.Background(), `UPDATE fp.fp_practice_session SET completed_steps=7 WHERE session_id=$1`, before.SessionID); err != nil {
		t.Fatal(err)
	}
	if got := start08(t, f, user, "dailyPk"); got.SessionID != before.SessionID || got.CompletedSteps != 7 {
		t.Fatal("23:59 request lost today's saved cursor")
	}
	f.now = f.now.Add(2 * time.Minute) // 00:01 in Shanghai, unchanged UTC date.
	// Yesterday expires even when the first request of the new day is denied.
	dailyError(t, startRequest08(f.mux, user, "replayPk"), 409, "PLAN_NOT_DONE")
	var status string
	if err := f.db.QueryRow(context.Background(), `SELECT status FROM fp.fp_practice_session WHERE session_id=$1`, before.SessionID).Scan(&status); err != nil || status != "expired" {
		t.Fatalf("previous session status = %q, err=%v", status, err)
	}
	after := start08(t, f, user, "dailyPk")
	if after.SessionID == before.SessionID || after.CompletedSteps != 0 || after.DayNo != before.DayNo {
		t.Fatal("next day did not restart the unfinished plan day with a fresh session")
	}
}

func Test08OnboardingThreeAudioQuestions(t *testing.T) {
	f := newPlanFixture07(t)
	const user = 8
	s := start08(t, f, user, "onboarding")
	if len(s.Questions) != 3 {
		t.Fatalf("onboarding returned %d questions", len(s.Questions))
	}
	seen := map[string]bool{}
	for _, q := range s.Questions {
		id, _ := q["itemId"].(string)
		if q["type"] != "PK-T2" || id == "" || seen[id] {
			t.Fatal("onboarding did not serve three different listening prompts")
		}
		seen[id] = true
		word, ok := q["word"].(map[string]any)
		source := slices.IndexFunc(f.first.Units[0].Words, func(w content.Word) bool { return w.WordID == id })
		if !ok || source < 0 || word["audioPath"] != f.first.Units[0].Words[source].AudioPath {
			t.Fatal("listening question omitted its textbook audio")
		}
		options, _ := q["options"].([]any)
		answer, _ := q["answer"].([]any)
		if len(options) < 3 || len(options) > 4 || len(answer) != 1 ||
			answer[0] != f.first.Units[0].Words[source].ImagePath || !slices.Contains(options, answer[0]) {
			t.Fatal("listening question did not include its correct image among the options")
		}
	}
	if resumed := start08(t, f, user, "onboarding"); !reflect.DeepEqual(resumed, s) {
		t.Fatal("same-day onboarding snapshot changed")
	}
	if pk := start08(t, f, user, "dailyPk"); pk.SessionID == s.SessionID || len(pk.Questions) != 20 {
		t.Fatal("onboarding reused the regular PK session")
	}
	settleSteps08(t, f, user, s, nil, "")
	for range 2 {
		dailyError(t, startRequest08(f.mux, user, "onboarding"), 400, "BAD_REQUEST")
		f.now = f.now.AddDate(0, 0, 1)
	}
}

func Test08PlanCompletionPrecedesResumeAndBlocksPKAcrossBooks(t *testing.T) {
	f := newPlanFixture07(t)
	const user = 8
	dailyError(t, startRequest08(f.mux, user, "replayPk"), 409, "PLAN_NOT_DONE")
	start08(t, f, user, "dailyPk")
	f.complete(t, user, f.a, 1, 1, true)
	// Completion blocks a fresh onboarding and even an already active daily PK.
	dailyError(t, startRequest08(f.mux, user, "onboarding"), 400, "BAD_REQUEST")
	dailyError(t, startRequest08(f.mux, user, "dailyPk"), 400, "BAD_REQUEST")
	replay := start08(t, f, user, "replayPk")
	unit := f.first.Units[0]
	checkQuestions08(t, replay, unit, unit.PlanDays[:1])
	if resumed := start08(t, f, user, "replayPk"); !reflect.DeepEqual(resumed, replay) {
		t.Fatal("restarting a replay replaced its session")
	}
	f.selectBook(t, user, f.second.BookID)
	dailyError(t, startRequest08(f.mux, user, "dailyPk"), 400, "BAD_REQUEST")
	f.now = f.now.AddDate(0, 0, 1)
	if fresh := start08(t, f, user, "dailyPk"); fresh.BookID != f.second.BookID || fresh.DayNo != 1 {
		t.Fatal("new day did not unlock the selected book")
	}
}

func settleSteps08(t *testing.T, f *planFixture07, user int64, s session08, wrong []string, correctRepeat string) {
	t.Helper()
	steps := answers09(s)
	for i := range steps {
		step := &steps[i]
		if step.IsCorrect == nil {
			continue
		}
		*step.IsCorrect = !slices.Contains(wrong, step.ItemID)
	}
	if correctRepeat != "" {
		i := slices.IndexFunc(steps, func(a answer09) bool { return a.ItemID == correctRepeat && a.IsCorrect != nil })
		if i < 0 {
			t.Fatalf("fixture did not issue scored question for %s", correctRepeat)
		}
		repeat := steps[i]
		correct := true
		repeat.StepNo, repeat.IsRepeat, repeat.IsCorrect = len(steps)+1, true, &correct
		steps = append(steps, repeat)
	}
	save09(t, f, user, s, len(s.Questions), steps...)
	f.now = f.now.Add(45 * time.Second)
	var r settlementJSON10
	spriteJSON05(t, postSettlement10(f.mux, user, s.SessionID), &r)
	r.fields(t, settlementJSON10{"valid": true, "checkedIn": s.Type == "dailyPk"})
}

func Test08ReplayPrioritizesLatestWrongFromCompletedDays(t *testing.T) {
	f := newPlanFixture07(t)
	const user = 8
	first := start08(t, f, user, "dailyPk")
	// The repeated bench question is answered correctly after the wrong answer.
	// On day two, the paper-boat sentence is also corrected in a later session.
	settleSteps08(t, f, user, first, []string{"park-bench", "park-green-bench", "park-paper-boat"}, "park-bench")
	f.now = f.now.AddDate(0, 0, 1)
	second := start08(t, f, user, "dailyPk")
	settleSteps08(t, f, user, second, []string{"park-hill"}, "")

	replay := start08(t, f, user, "replayPk")
	unit := f.first.Units[0]
	checkQuestions08(t, replay, unit, unit.PlanDays[:2])
	if replay.Questions[0]["itemId"] != "park-hill" {
		t.Fatal("first word did not prioritize the unresolved hill error")
	}
	for _, q := range replay.Questions {
		if q["type"] == "PK-T6" || q["type"] == "PK-T7" {
			if q["itemId"] != "park-green-bench" {
				t.Fatal("first sentence did not prioritize the unresolved day-one error")
			}
			return
		}
	}
	t.Fatal("replay omitted sentence questions")
}

func Test08OnboardingUsesFixedTripletForGrade(t *testing.T) {
	f := newPlanFixture07(t)
	for _, grade := range []int{1, 2, 3, 4, 5, 6, 0, 7} {
		t.Run(fmt.Sprintf("grade_%d", grade), func(t *testing.T) {
			user := int64(800 + grade)
			if grade != 0 {
				expectDaily(t, spriteRequest05(f.mux, "PUT", "/api/profile", user, "",
					fmt.Sprintf(`{"grade":%d}`, grade)), false)
			}
			wantGrade := grade
			if grade == 0 || grade == 7 { // Missing learner grade or no authored triplet.
				wantGrade = f.first.Grade
			}
			for _, unit := range f.first.Units {
				if ids, ok := unit.OnboardingWords[wantGrade]; ok {
					s := start08(t, f, user, "onboarding")
					if s.UnitID != unit.UnitID || len(ids) != 3 || len(s.Questions) != len(ids) {
						t.Fatalf("expected three questions from %s for grade %d", unit.UnitID, wantGrade)
					}
					for i, id := range ids {
						if s.Questions[i]["type"] != "PK-T2" || s.Questions[i]["itemId"] != id {
							t.Fatalf("grade %d prompt %d must be a listening question for %s", wantGrade, i+1, id)
						}
					}
					return
				}
			}
			t.Fatalf("example textbook has no fixed triplet for grade %d", wantGrade)
		})
	}
}

func Test08FinishedBookRefusesNewDailyPKOnFollowingDay(t *testing.T) {
	f := newPlanFixture07(t)
	const user = 8
	for i, unit := range f.first.Units {
		for j := range unit.PlanDays {
			f.complete(t, user, f.a, i+1, j+1, true)
			f.now = f.now.AddDate(0, 0, 1)
		}
	}
	plan := f.getPlan(t, user, "")
	if !plan.BookCompleted || plan.CompletedToday {
		t.Fatal("expected a finished textbook with an unused daily slot")
	}
	dailyError(t, startRequest08(f.mux, user, "dailyPk"), 400, "BAD_REQUEST")
	f.selectBook(t, user, f.second.BookID)
	if s := start08(t, f, user, "dailyPk"); s.BookID != f.second.BookID || s.DayNo != 1 {
		t.Fatal("another open book did not retain its first plan day")
	}
}
