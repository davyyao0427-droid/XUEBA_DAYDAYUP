package practice

import (
	"errors"
	"math"
	"testing"

	"xueba.local/server/internal/content"
)

var rules10 = content.Tier{QuickAnswerMillis: 1500, MaxQuickAnswerRatio: 0.4}

func Test10SeriousThresholdExcludesFlipsAndIncludesRepeats(t *testing.T) {
	correct, wrong := true, false
	questions := []Question{
		{QuestionID: "a", Type: "PK-T1", ItemID: "1"},
		{QuestionID: "b", Type: "PK-T2", ItemID: "2"},
		{QuestionID: "c", Type: "PK-T3", ItemID: "3"},
		{QuestionID: "d", Type: "PK-T4", ItemID: "4"},
		{QuestionID: "e", Type: "PK-T5", ItemID: "5"},
		{QuestionID: "f", Type: "PK-T6", ItemID: "6"},
	}
	steps := []assessmentStep{
		{1, "a", "PK-T1", "word", "1", nil, 1, false},
		{2, "b", "PK-T2", "word", "2", &wrong, 1499, false},
		{3, "c", "PK-T3", "word", "3", &wrong, 1499, false},
		{4, "d", "PK-T4", "word", "4", &wrong, 1500, false},
		{5, "e", "PK-T5", "word", "5", &wrong, 1500, false},
		{6, "f", "PK-T6", "sentence", "6", &wrong, 1500, false},
	}
	result, err := assessRound(questions, nil, steps, rules10)
	if err != nil || !result.Valid || result.Accuracy != 0 || result.Attempts != 6 || result.ElapsedMS != 7499 || result.Won != nil {
		t.Fatalf("2 quick out of 5 graded, all wrong: %+v, %v", result, err)
	}
	repeat := assessmentStep{7, "b", "PK-T2", "word", "2", &correct, 1000, true}
	result, err = assessRound(questions, nil, append(steps, repeat), rules10)
	if err != nil || result.Valid || result.Accuracy != 1.0/6 || result.Attempts != 7 || result.ElapsedMS != 8499 {
		t.Fatalf("3 quick out of 6 including repeat: %+v, %v", result, err)
	}
	// Task 09 lets the client schedule a graded repeat even after a
	// correction. A saved round must still be settleable in that case.
	correction := assessmentStep{8, "b", "PK-T2", "word", "2", &correct, 2000, true}
	result, err = assessRound(questions, nil, append(steps, repeat, correction), rules10)
	if err != nil || result.Accuracy != 2.0/7 || result.Attempts != 8 {
		t.Fatalf("repeat following a correction: %+v, %v", result, err)
	}
	stricter := rules10
	stricter.QuickAnswerMillis, stricter.MaxQuickAnswerRatio = 1501, 0.9
	result, err = assessRound(questions, nil, steps, stricter)
	if err != nil || result.Valid {
		t.Fatalf("reconfigured threshold, 5 quick out of 5: %+v, %v", result, err)
	}
}

func Test10PKWinnerUsesTimeThroughLastBaseQuestion(t *testing.T) {
	correct, wrong := true, false
	questions := []Question{
		{QuestionID: "a", Type: "PK-T2", ItemID: "1"},
		{QuestionID: "b", Type: "PK-T7", ItemID: "2"},
	}
	opponent := &practiceOpponent{StepSeconds: []int{4, 4}}
	steps := []assessmentStep{
		{1, "a", "PK-T2", "word", "1", &wrong, 2000, false},
		{2, "a", "PK-T2", "word", "1", &correct, 2999, true},
		{3, "b", "PK-T7", "sentence", "2", &wrong, 3000, false},
		{4, "b", "PK-T7", "sentence", "2", &correct, 4000, true},
	}
	for _, test := range []struct {
		name         string
		beforeLastMS int64
		won          bool
	}{{"first", 2999, true}, {"tie", 3000, false}, {"later", 3001, false}} {
		t.Run(test.name, func(t *testing.T) {
			steps[1].ElapsedMS = test.beforeLastMS
			result, err := assessRound(questions, opponent, steps, rules10)
			if err != nil || result.Won == nil || *result.Won != test.won || !result.Valid || result.ElapsedMS != 9000+test.beforeLastMS {
				t.Fatalf("assessment = %+v, %v", result, err)
			}
		})
	}
}

func Test10AssessmentRequiresCompleteSnapshotAndOrderedAttempts(t *testing.T) {
	correct := true
	questions := []Question{
		{QuestionID: "a", Type: "PK-T1", ItemID: "1"},
		{QuestionID: "b", Type: "PK-T7", ItemID: "2"},
	}
	flip := assessmentStep{1, "a", "PK-T1", "word", "1", nil, 2500, false}
	answer := assessmentStep{2, "b", "PK-T7", "sentence", "2", &correct, 2500, false}
	for _, test := range []struct {
		name   string
		change func([]assessmentStep) []assessmentStep
	}{
		{"missing base", func(s []assessmentStep) []assessmentStep { return s[:1] }},
		{"wrong order", func(s []assessmentStep) []assessmentStep {
			s[0], s[1] = s[1], s[0]
			s[0].Number, s[1].Number = 1, 2
			return s
		}},
		{"missing sequence", func(s []assessmentStep) []assessmentStep { s[1].Number++; return s }},
		{"unknown question", func(s []assessmentStep) []assessmentStep { s[1].QuestionID = "c"; return s }},
		{"question type mismatch", func(s []assessmentStep) []assessmentStep { s[1].Type = "PK-T6"; return s }},
		{"item type mismatch", func(s []assessmentStep) []assessmentStep { s[1].ItemType = "word"; return s }},
		{"wrong knowledge point", func(s []assessmentStep) []assessmentStep { s[1].ItemID = "3"; return s }},
		{"scored flip", func(s []assessmentStep) []assessmentStep { s[0].Correct = &correct; return s }},
		{"ungraded answer", func(s []assessmentStep) []assessmentStep { s[1].Correct = nil; return s }},
		{"negative duration", func(s []assessmentStep) []assessmentStep { s[0].ElapsedMS = -1; return s }},
		{"duration overflow", func(s []assessmentStep) []assessmentStep { s[1].ElapsedMS = math.MaxInt64; return s }},
		{"extra base", func(s []assessmentStep) []assessmentStep { extra := answer; extra.Number = 3; return append(s, extra) }},
		{"repeat before original", func(s []assessmentStep) []assessmentStep { s[1].Repeat = true; return s }},
		{"repeated flip", func(s []assessmentStep) []assessmentStep {
			extra := flip
			extra.Number, extra.Repeat = 3, true
			return append(s, extra)
		}},
		{"repeat of an unissued question", func(s []assessmentStep) []assessmentStep {
			extra := answer
			extra.Number, extra.Repeat, extra.QuestionID = 3, true, "unissued"
			return append(s, extra)
		}},
	} {
		t.Run(test.name, func(t *testing.T) {
			steps := test.change([]assessmentStep{flip, answer})
			if _, err := assessRound(questions, nil, steps, rules10); !errors.Is(err, errInvalidProgress) {
				t.Fatalf("expected invalid progress, got %v", err)
			}
		})
	}
}
