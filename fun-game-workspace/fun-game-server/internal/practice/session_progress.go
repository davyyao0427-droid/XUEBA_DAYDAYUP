package practice

import (
	"context"
	"errors"
	"sort"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

// step_no identifies an attempt in the client's play order, including repeats.
// The issued question ID identifies its one-based position in the basic round.
type savedAttempt struct {
	Number     int32
	QuestionID string
	Correct    pgtype.Bool // NULL for ungraded flips
	ElapsedMS  int64
	Repeat     bool
}

func saveProgress(ctx context.Context, tx pgx.Tx, uid int64, sessionID string, steps []submittedStep) (int, error) {
	var questions []struct {
		QuestionID string `json:"questionId"`
		Type       string `json:"type"`
		ItemID     string `json:"itemId"`
	}
	var completed int
	// Lock the owning active session before inspecting or changing its steps.
	// A concurrent save or status transition must finish before this check.
	err := tx.QueryRow(ctx, `SELECT questions, completed_steps FROM fp.fp_practice_session
		WHERE session_id=$1 AND user_id=$2 AND status='active' FOR UPDATE`, sessionID, uid).
		Scan(&questions, &completed)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, errInvalidProgress
	}
	if err != nil {
		return 0, err
	}

	position := make(map[string]int, len(questions))
	firstGraded := len(questions)
	for i, q := range questions {
		position[q.QuestionID] = i + 1
		if q.Type != "PK-T1" {
			firstGraded = min(firstGraded, i+1)
		}
	}
	rows, err := tx.Query(ctx, `SELECT step_no, question_id, is_correct, elapsed_ms, is_repeat
		FROM fp.fp_practice_step WHERE session_id=$1`, sessionID)
	if err != nil {
		return 0, err
	}
	history, err := pgx.CollectRows(rows, pgx.RowToStructByPos[savedAttempt])
	if err != nil {
		return 0, err
	}
	byNumber := make(map[int32]savedAttempt, len(history)+len(steps))
	for _, a := range history {
		byNumber[a.Number] = a
	}
	var inserts [][]any
	for _, step := range steps {
		index := position[step.QuestionID]
		if index == 0 {
			return 0, errInvalidProgress
		}
		q := questions[index-1]
		if step.Type != q.Type || step.ItemID != q.ItemID || (step.IsCorrect == nil) != (q.Type == "PK-T1") {
			return 0, errInvalidProgress
		}
		if step.IsRepeat && q.Type == "PK-T1" {
			return 0, errInvalidProgress // A flip has no wrong answer to repeat.
		}
		// No repeats can precede the first graded question.
		if !step.IsRepeat && index <= firstGraded && int(step.StepNo) != index {
			return 0, errInvalidProgress
		}
		a := savedAttempt{Number: step.StepNo, QuestionID: q.QuestionID, ElapsedMS: *step.ElapsedMS, Repeat: step.IsRepeat}
		if step.IsCorrect != nil {
			a.Correct = pgtype.Bool{Bool: *step.IsCorrect, Valid: true}
		}
		if old, exists := byNumber[a.Number]; exists {
			if old != a {
				return 0, errInvalidProgress
			}
			continue
		}
		byNumber[a.Number] = a
		history = append(history, a)
		itemType := "word"
		if q.Type == "PK-T6" || q.Type == "PK-T7" {
			itemType = "sentence"
		}
		inserts = append(inserts, []any{sessionID, a.Number, q.QuestionID, q.Type, itemType, q.ItemID, a.Correct, a.ElapsedMS, a.Repeat})
	}

	if len(inserts) == 0 {
		return completed, nil
	}
	cursor, err := completedQuestions(history, position, completed)
	if err != nil {
		return 0, err
	}
	_, err = tx.CopyFrom(ctx, pgx.Identifier{"fp", "fp_practice_step"},
		[]string{"session_id", "step_no", "question_id", "question_type", "item_type", "item_id", "is_correct", "elapsed_ms", "is_repeat"},
		pgx.CopyFromRows(inserts))
	if err == nil && cursor != completed {
		_, err = tx.Exec(ctx, `UPDATE fp.fp_practice_session SET completed_steps=$2 WHERE session_id=$1`, sessionID, cursor)
	}
	return cursor, err
}

// Missing attempt numbers may contain basic questions or repeats still queued
// offline. Check that all received attempts can belong to one ordered round,
// while advancing the cursor only for basic questions actually in storage.
func completedQuestions(history []savedAttempt, position map[string]int, completed int) (int, error) {
	sort.Slice(history, func(i, j int) bool { return history[i].Number < history[j].Number })
	var previous, minAnswered, maxAnswered int
	for _, a := range history {
		number, question := int(a.Number), position[a.QuestionID]
		maxAnswered += number - previous - 1
		previous = number
		if a.Repeat {
			// Its original question was answered earlier, possibly in a gap.
			if question > maxAnswered {
				return 0, errInvalidProgress
			}
			minAnswered = max(minAnswered, question)
			continue
		}
		if question <= minAnswered || question-1 > maxAnswered {
			return 0, errInvalidProgress
		}
		minAnswered, maxAnswered = question, question
		if question == completed+1 {
			completed = question
		}
	}
	return completed, nil
}

// After resuming, the next question and the next attempt number can differ
// because repeats also occupy attempt numbers. Find the first free number
// after the last contiguous basic question, leaving queued uploads their IDs.
type progressCursor struct {
	CompletedSteps int   `json:"completedSteps"`
	NextStepNo     int64 `json:"nextStepNo"`
}

func readProgressCursor(ctx context.Context, tx pgx.Tx, sessionID string, completed int) (progressCursor, error) {
	cursor := progressCursor{CompletedSteps: completed, NextStepNo: int64(completed) + 1}
	if completed == 0 {
		return cursor, nil
	}
	rows, err := tx.Query(ctx, `SELECT p.step_no,
		       NOT p.is_repeat AND p.question_id = (s.questions->($2::int-1)->>'questionId')
		FROM fp.fp_practice_step p JOIN fp.fp_practice_session s USING (session_id)
		WHERE p.session_id=$1 AND p.step_no >= $2 ORDER BY p.step_no`, sessionID, completed)
	if err != nil {
		return cursor, err
	}
	var number int64
	var lastBasic bool
	_, err = pgx.ForEachRow(rows, []any{&number, &lastBasic}, func() error {
		// A legacy session may have only its completed count. Start there
		// until the attempt for the last completed question is available.
		if lastBasic || number == cursor.NextStepNo {
			cursor.NextStepNo = number + 1
		}
		return nil
	})
	return cursor, err
}
