package main

import (
	"context"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"
	"time"

	"xueba.local/server/internal/content"
)

type vocabSession12 struct {
	session09
	LevelNo int
}

func requestVocab12(f *planFixture07, uid int64, unit string, level int) *httptest.ResponseRecorder {
	return spriteRequest05(f.mux, "POST", sessionsPath08, uid, "", fmt.Sprintf(`{"type":"vocab","unitId":%q,"levelNo":%d}`, unit, level))
}

func startVocab12(t *testing.T, f *planFixture07, unit content.Unit, level int) vocabSession12 {
	t.Helper()
	var s vocabSession12
	spriteJSON05(t, requestVocab12(f, learner10, unit.UnitID, level), &s)
	if s.SessionID == "" || s.Type != "vocab" || s.UnitID != unit.UnitID || s.LevelNo != level || len(s.Questions) != 30 {
		t.Fatalf("requested unit %s level %d, received type %s, unit %s, level %d, %d questions", unit.UnitID, level, s.Type, s.UnitID, s.LevelNo, len(s.Questions))
	}
	return s
}

func checkVocabCard12(t *testing.T, f *planFixture07, uid int64, unit content.Unit, completed int) {
	t.Helper()
	var card struct {
		UnitID                 string
		Words                  []content.Word
		WordCount, TotalLevels int
		CompletedLevels        *int
		UnitCompleted          *bool
	}
	rec := spriteRequest05(f.mux, "GET", "/api/vocab/"+unit.UnitID, uid, "", "")
	spriteJSON05(t, rec, &card)
	if rec.Header().Get("Cache-Control") != "no-store" || card.UnitID != unit.UnitID || card.TotalLevels != 5 || card.CompletedLevels == nil || *card.CompletedLevels != completed || card.UnitCompleted == nil || *card.UnitCompleted != (completed == 5) {
		t.Fatalf("wrong card for %s with %d levels completed: %s", unit.UnitID, completed, rec.Body)
	}
	if card.WordCount != len(unit.Words) || len(card.Words) != len(unit.Words) {
		t.Fatalf("unit card has wordCount=%d and %d word entries, want %d", card.WordCount, len(card.Words), len(unit.Words))
	}
	// VOCAB-04 uses the published image, word and audio for each flip card.
	want := make(map[string]content.Word, len(unit.Words))
	for _, w := range unit.Words {
		want[w.WordID] = w
	}
	for _, w := range card.Words {
		if expected, ok := want[w.WordID]; !ok || expected != w {
			t.Fatalf("unit card returned a duplicate, unknown or incomplete word %q", w.WordID)
		}
		delete(want, w.WordID)
	}
}

func checkVocabQuestions12(t *testing.T, s vocabSession12, unit content.Unit) {
	t.Helper()
	mix := map[string]int{}
	untested := map[string]bool{}
	for _, word := range unit.Words {
		untested[word.WordID] = true
	}
	ids := map[string]bool{}
	for i, q := range s.Questions {
		id, _ := q["questionId"].(string)
		kind, _ := q["type"].(string)
		wordID, _ := q["itemId"].(string)
		if id == "" || ids[id] {
			t.Fatalf("level %d question %d has no unique ID", s.LevelNo, i+1)
		}
		if _, ok := untested[wordID]; !ok {
			t.Fatalf("level %d question %d targets out-of-unit word %q", s.LevelNo, i+1, wordID)
		}
		ids[id] = true
		untested[wordID] = false
		mix[kind]++
	}
	if expected := unit.VocabLevels[s.LevelNo-1].Mix; !maps.Equal(mix, expected) {
		t.Fatalf("level %d has mix %v, want %v", s.LevelNo, mix, expected)
	}
	for id, missing := range untested {
		if missing {
			t.Errorf("level %d never tests unit word %s", s.LevelNo, id)
		}
	}
}

func answerVocab12(t *testing.T, f *planFixture07, s vocabSession12, ms int) {
	t.Helper()
	steps := answers09(s.session08)
	for i := range steps {
		steps[i].ElapsedMS = ms
	}
	f.now = f.now.Add(time.Duration(len(steps)*ms) * time.Millisecond)
	save09(t, f, learner10, s.session08, len(steps), steps...)
}

func Test12VocabRequiresSessionAndTodaysCompletedPlan(t *testing.T) {
	f := settlementFixture10(t, nil)
	unit := f.first.Units[0]
	dailyError(t, spriteRequest05(f.mux, "GET", "/api/vocab/"+unit.UnitID, 0, "", ""), http.StatusUnauthorized, "SESSION_INVALID")
	dailyError(t, requestVocab12(f, 0, unit.UnitID, 1), http.StatusUnauthorized, "SESSION_INVALID")
	checkVocabCard12(t, f, learner10, unit, 0)
	dailyError(t, requestVocab12(f, learner10, unit.UnitID, 1), http.StatusConflict, "PLAN_NOT_DONE")
	var started bool
	if err := f.db.QueryRow(context.Background(), `SELECT EXISTS (SELECT FROM fp.fp_practice_session WHERE type='vocab')`).Scan(&started); err != nil || started {
		t.Fatalf("blocked start created a vocabulary session: started=%t err=%v", started, err)
	}
	settle10(t, f, saveRound10(t, f, "dailyPk", 1500)).fields(t, settlementJSON10{"checkedIn": true})
	for _, level := range []int{0, 6} {
		dailyError(t, requestVocab12(f, learner10, unit.UnitID, level), http.StatusBadRequest, "BAD_REQUEST")
	}
	dailyError(t, requestVocab12(f, learner10, "missing-unit", 1), http.StatusBadRequest, "BAD_REQUEST")
	dailyError(t, spriteRequest05(f.mux, "GET", "/api/vocab/missing-unit", learner10, "", ""), http.StatusBadRequest, "BAD_REQUEST")
	dailyError(t, requestVocab12(f, learner10, unit.UnitID, 2), http.StatusBadRequest, "BAD_REQUEST")
	s := startVocab12(t, f, unit, 1)
	steps := answers09(s.session08)
	save09(t, f, learner10, s.session08, 7, steps[:7]...)
	dailyError(t, put09(f, learner10+1, s.SessionID, progressBody09(t, steps[:1])), http.StatusBadRequest, "BAD_REQUEST")
	dailyError(t, postSettlement10(f.mux, learner10, s.SessionID), http.StatusBadRequest, "BAD_REQUEST")
	checkVocabCard12(t, f, learner10, unit, 0)
	var resumed vocabSession12
	spriteJSON05(t, requestVocab12(f, learner10, unit.UnitID, 2), &resumed)
	s.CompletedSteps = 7
	s.NextStepNo = 8
	if !reflect.DeepEqual(s, resumed) {
		t.Fatal("re-entry failed to restore the issued level, question snapshot and seven saved answers")
	}
	f.now = f.now.AddDate(0, 0, 1)
	dailyError(t, requestVocab12(f, learner10, unit.UnitID, 1), http.StatusConflict, "PLAN_NOT_DONE")
	settle10(t, f, saveRound10(t, f, "dailyPk", 1500)).fields(t, settlementJSON10{"checkedIn": true})
	fresh := startVocab12(t, f, unit, 1)
	if fresh.SessionID == resumed.SessionID || fresh.CompletedSteps != 0 || fresh.NextStepNo != 1 {
		t.Fatal("previous day's unfinished vocabulary level remained active")
	}
}

func Test12FiveVocabLevelsCoverAllWordsAndPayOnlyFirstNewLevelPerDay(t *testing.T) {
	f := settlementFixture10(t, nil, "second-book")
	id := activeSprite10(t, f, "vocab", 0)
	unit := f.first.Units[0]
	settle10(t, f, saveRound10(t, f, "dailyPk", 1500)).expect(t, true, 100, 2)
	for level := 1; level <= 5; level++ {
		if level == 3 {
			f.now = f.now.AddDate(0, 0, 1)
			settle10(t, f, saveRound10(t, f, "dailyPk", 1500)).expect(t, true, 100, 2)
		}
		s := startVocab12(t, f, unit, level)
		checkVocabQuestions12(t, s, unit)
		answerVocab12(t, f, s, 1500)
		wantXP, wantBalls := 0, 0
		if level == 1 || level == 3 {
			wantXP, wantBalls = 60, 1
		}
		r := concurrentSettlement11(t, f, s.session08)
		r.expect(t, true, wantXP, wantBalls)
		r.fields(t, settlementJSON10{"checkedIn": false, "milestoneRewards": []any{}})
		checkVocabCard12(t, f, learner10, unit, level)
	}
	checkSprite10(t, f, id, 3, 20, 190)
	checkBalls10(t, f, 6, 4)
	checkVocabCard12(t, f, learner10+1, unit, 0)
	checkVocabCard12(t, f, learner10, f.first.Units[1], 0)
	// A fresh date with an unused vocabulary reward distinguishes replay suppression
	// from the daily reward cap. A different book reuses the example's unit ID.
	f.now = f.now.AddDate(0, 0, 1)
	settle10(t, f, saveRound10(t, f, "dailyPk", 1500)).expect(t, true, 100, 2)
	replay := startVocab12(t, f, unit, 4)
	answerVocab12(t, f, replay, 1500)
	settle10(t, f, replay.session08).expect(t, true, 0, 0)
	checkVocabCard12(t, f, learner10, unit, 5)
	checkSprite10(t, f, id, 3, 120, 240)
	checkBalls10(t, f, 11, 6) // Includes the day-three milestone.
	f.selectBook(t, learner10, "second-book")
	checkVocabCard12(t, f, learner10, unit, 0)
	other := startVocab12(t, f, unit, 1)
	if other.BookID != "second-book" {
		t.Fatalf("new session belongs to book %q", other.BookID)
	}
	answerVocab12(t, f, other, 1500)
	settle10(t, f, other.session08).expect(t, true, 60, 1)
	checkVocabCard12(t, f, learner10, unit, 1)
	f.selectBook(t, learner10, f.first.BookID)
	checkVocabCard12(t, f, learner10, unit, 5)
}

func Test12InvalidVocabLevelKeepsProgressAndFirstRewardAvailable(t *testing.T) {
	f := settlementFixture10(t, nil)
	id := activeSprite10(t, f, "vocab-speed", 0)
	unit := f.first.Units[0]
	settle10(t, f, saveRound10(t, f, "dailyPk", 1500)).expect(t, true, 100, 2)
	s := startVocab12(t, f, unit, 1)
	answerVocab12(t, f, s, 100)
	settle10(t, f, s.session08).expect(t, false, 0, 0)
	checkVocabCard12(t, f, learner10, unit, 0)
	checkSprite10(t, f, id, 2, 0, 20)
	checkBalls10(t, f, 2, 1)
	fresh := startVocab12(t, f, unit, 1)
	if fresh.SessionID == s.SessionID {
		t.Fatal("invalid level's settled session reused for retry")
	}
	answerVocab12(t, f, fresh, 1500)
	settle10(t, f, fresh.session08).expect(t, true, 60, 1)
	checkVocabCard12(t, f, learner10, unit, 1)
}

func Test12VocabSharesSettlementDayRewardAcrossMidnightAndBooks(t *testing.T) {
	cfg := task03Fixture(t)
	// Exercise a published reward change through the same learner flow.
	reward := task03FreeTier(cfg)["rewards"].(map[string]any)["vocabulary"].(map[string]any)
	reward["xp"], reward["advancedBalls"] = 45, 3
	f := settlementFixture10(t, cfg, "second-book")
	f.now = time.Date(2026, 6, 8, 15, 55, 0, 0, time.UTC)
	activeSprite10(t, f, "vocab-midnight", 0)
	unit := f.first.Units[0]
	settle10(t, f, saveRound10(t, f, "dailyPk", 1500)).expect(t, true, 100, 2)
	first := startVocab12(t, f, unit, 1)
	answerVocab12(t, f, first, 1500)
	settle10(t, f, first.session08).expect(t, true, 45, 3)
	f.now = time.Date(2026, 6, 8, 15, 59, 30, 0, time.UTC)
	second := startVocab12(t, f, unit, 2)
	answerVocab12(t, f, second, 1500) // 00:00:15 in Shanghai; still the same UTC date.
	settle10(t, f, second.session08).expect(t, true, 45, 3)
	dailyError(t, requestVocab12(f, learner10, unit.UnitID, 3), http.StatusConflict, "PLAN_NOT_DONE")
	settle10(t, f, saveRound10(t, f, "dailyPk", 1500)).expect(t, true, 100, 2)
	f.selectBook(t, learner10, "second-book")
	other := startVocab12(t, f, unit, 1)
	answerVocab12(t, f, other, 1500)
	settle10(t, f, other.session08).expect(t, true, 0, 0)
	checkVocabCard12(t, f, learner10, unit, 1)
	f.selectBook(t, learner10, f.first.BookID)
	checkVocabCard12(t, f, learner10, unit, 2)
	checkBalls10(t, f, 10, 4)
}

func Test12FailedVocabSettlementRollsBackClearAndReward(t *testing.T) {
	f := settlementFixture10(t, nil)
	id := activeSprite10(t, f, "vocab-rollback", 0)
	unit := f.first.Units[0]
	settle10(t, f, saveRound10(t, f, "dailyPk", 1500)).expect(t, true, 100, 2)
	s := startVocab12(t, f, unit, 1)
	answerVocab12(t, f, s, 1500)
	// Fail the final receipt write after progress, the asset ledger and daily
	// totals have all been updated. A retry must still be the first clear.
	ctx := context.Background()
	if _, err := f.db.Exec(ctx, "ALTER TABLE fp.fp_practice_session ADD CONSTRAINT test12_reject_receipt CHECK (type <> 'vocab' OR status <> 'settled')"); err != nil {
		t.Fatal(err)
	}
	dailyError(t, postSettlement10(f.mux, learner10, s.SessionID), http.StatusServiceUnavailable, "DEPENDENCY_UNAVAILABLE")
	checkVocabCard12(t, f, learner10, unit, 0)
	checkSprite10(t, f, id, 2, 0, 20)
	checkBalls10(t, f, 2, 1)
	if _, err := f.db.Exec(ctx, "ALTER TABLE fp.fp_practice_session DROP CONSTRAINT test12_reject_receipt"); err != nil {
		t.Fatal(err)
	}
	settle10(t, f, s.session08).expect(t, true, 60, 1)
	checkVocabCard12(t, f, learner10, unit, 1)
	checkSprite10(t, f, id, 2, 60, 50)
	checkBalls10(t, f, 3, 2)
}

func Test12ControlLearnerClearsVocabWithoutAssets(t *testing.T) {
	f := settlementFixture10(t, nil)
	unit := f.first.Units[0]
	expectDaily(t, spriteRequest05(f.mux, "PUT", "/api/profile", learner10, "control", `{"nickname":"对照"}`), false)
	settle10(t, f, saveRound10(t, f, "dailyPk", 1500)).expect(t, true, 0, 0)
	s := startVocab12(t, f, unit, 1)
	answerVocab12(t, f, s, 1500)
	settle10(t, f, s.session08).expect(t, true, 0, 0)
	checkVocabCard12(t, f, learner10, unit, 1)
	checkBalls10(t, f, 0, 0)
}
