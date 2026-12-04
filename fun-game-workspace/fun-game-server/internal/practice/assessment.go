package practice

import (
	"context"
	"math"

	"github.com/jackc/pgx/v5"

	"xueba.local/server/internal/content"
)

type roundAssessment struct {
	Valid     bool    `json:"valid"`
	Accuracy  float64 `json:"accuracy"`
	ElapsedMS int64   `json:"elapsedMs"`
	Won       *bool   `json:"won,omitempty"`
	Attempts  int     `json:"-"`
}

type assessmentStep struct {
	Number     int
	QuestionID string
	Type       string
	ItemType   string
	ItemID     string
	Correct    *bool
	ElapsedMS  int64
	Repeat     bool
}

// The caller holds the session lock also used by progress saves.
func readAssessment(ctx context.Context, tx pgx.Tx, sessionID string, questions []Question, opponent *practiceOpponent, tier content.Tier) (roundAssessment, error) {
	rows, err := tx.Query(ctx, `SELECT step_no, question_id, question_type, item_type, item_id, is_correct, elapsed_ms, is_repeat
		FROM fp.fp_practice_step WHERE session_id=$1 ORDER BY step_no`, sessionID)
	if err != nil {
		return roundAssessment{}, err
	}
	steps, err := pgx.CollectRows(rows, pgx.RowToStructByPos[assessmentStep])
	if err != nil {
		return roundAssessment{}, err
	}
	return assessRound(questions, opponent, steps, tier)
}

func assessRound(questions []Question, opponent *practiceOpponent, steps []assessmentStep, tier content.Tier) (roundAssessment, error) {
	var result roundAssessment
	// Progress saves allow the client to schedule repeats of previously
	// attempted graded questions. Recheck their original snapshot here.
	seen := make(map[string]Question)
	var nextBase, quick, graded, correct int
	var finishedBaseMS int64
	for i, step := range steps {
		if step.Number != i+1 || step.ElapsedMS < 0 || step.ElapsedMS > math.MaxInt64-result.ElapsedMS {
			return roundAssessment{}, errInvalidProgress
		}
		result.ElapsedMS += step.ElapsedMS

		var q Question
		if step.Repeat {
			var ok bool
			q, ok = seen[step.QuestionID]
			if !ok {
				return roundAssessment{}, errInvalidProgress
			}
		} else {
			if nextBase >= len(questions) {
				return roundAssessment{}, errInvalidProgress
			}
			q = questions[nextBase]
			nextBase++
			finishedBaseMS = result.ElapsedMS
		}
		itemType := "word"
		if q.Type == "PK-T6" || q.Type == "PK-T7" {
			itemType = "sentence"
		}
		if step.QuestionID != q.QuestionID || step.Type != q.Type || step.ItemType != itemType || step.ItemID != q.ItemID ||
			(step.Correct == nil) != (q.Type == "PK-T1") {
			return roundAssessment{}, errInvalidProgress
		}
		if step.Correct == nil {
			continue
		}
		seen[q.QuestionID] = q
		graded++
		if step.ElapsedMS < int64(tier.QuickAnswerMillis) {
			quick++
		}
		if *step.Correct {
			correct++
		}
	}
	if nextBase == 0 || nextBase != len(questions) {
		return roundAssessment{}, errInvalidProgress
	}
	result.Valid = true
	result.Attempts = len(steps)
	if graded > 0 {
		result.Accuracy = float64(correct) / float64(graded)
		result.Valid = float64(quick)/float64(graded) <= tier.MaxQuickAnswerRatio
	}
	if opponent != nil {
		// Both racers must finish the base questions. A trailing repeat
		// still counts towards the learner's elapsed time and accuracy.
		won := false
		remainingSeconds := finishedBaseMS / 1000
		for _, seconds := range opponent.StepSeconds {
			if int64(seconds) > remainingSeconds {
				won = true
				break
			}
			remainingSeconds -= int64(seconds)
		}
		result.Won = &won
	}
	return result, nil
}
