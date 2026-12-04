package parent

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	reportDays       = 7
	reportCompanions = 5
	reportMistakes   = 10
)

type familyReport struct {
	Today       reportPeriod    `json:"today"`
	Last7Days   reportPeriod    `json:"last7Days"`
	TopMistakes []reportMistake `json:"topMistakes"`
}

type reportPeriod struct {
	StudyMS           int64             `json:"studyMs"`
	FunMS             int64             `json:"funMs"`
	CompletedPlanDays int               `json:"completedPlanDays"`
	QuestionCount     int64             `json:"questionCount"`
	Accuracy          float64           `json:"accuracy"`
	NewSprites        []reportSprite    `json:"newSprites"`
	TopCompanions     []reportCompanion `json:"topCompanions"`
}

type reportSprite struct {
	SpriteID  string `json:"spriteId"`
	SpeciesNo int    `json:"speciesNo"`
}

type reportCompanion struct {
	SpriteID  string `json:"spriteId"`
	SpeciesNo int    `json:"speciesNo"`
	Questions int64  `json:"questions"`
}

type reportMistake struct {
	BookID     string `json:"bookId"`
	ItemType   string `json:"itemType"`
	ItemID     string `json:"itemId"`
	English    string `json:"english"`
	WrongCount int64  `json:"wrongCount"`
}

// The injected server clock supplies now in Asia/Shanghai. Both periods must
// see the same committed settlements, including their daily totals and awards.
func readReport(ctx context.Context, db *pgxpool.Pool, uid int64, now time.Time) (familyReport, error) {
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	end := today.AddDate(0, 0, 1)
	start := end.AddDate(0, 0, -reportDays)
	var report familyReport
	err := pgx.BeginTxFunc(ctx, db, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		var err error
		report.Today, err = readReportPeriod(ctx, tx, uid, today, end)
		if err != nil {
			return err
		}
		report.Last7Days, err = readReportPeriod(ctx, tx, uid, start, end)
		if err != nil {
			return err
		}
		report.TopMistakes, err = readReportMistakes(ctx, tx, uid, start, end)
		return err
	})
	return report, err
}

// Match practice settlement: credited attempts include repeats and flashcards.
// Invalid rounds contribute only study time, which the daily table already holds.
const reportSteps = `
	FROM fp.fp_practice_session s JOIN fp.fp_practice_step p USING (session_id)
	WHERE s.user_id=$1 AND s.status='settled' AND s.settlement_result @> '{"valid":true}'
	  AND s.settled_at >= $2 AND s.settled_at < $3`

func readReportPeriod(ctx context.Context, tx pgx.Tx, uid int64, start, end time.Time) (reportPeriod, error) {
	var period reportPeriod
	// study_ms is capped per session when earned; fun_ms is credited on effective run end.
	err := tx.QueryRow(ctx, `SELECT COALESCE(SUM(study_ms),0), COALESCE(SUM(fun_ms),0), COUNT(*) FILTER (WHERE plan_completed)
		FROM fp.fp_user_daily WHERE user_id=$1 AND day >= $2::date AND day < $3::date`,
		uid, start.Format(time.DateOnly), end.Format(time.DateOnly)).Scan(&period.StudyMS, &period.FunMS, &period.CompletedPlanDays)
	if err != nil {
		return period, err
	}
	var graded, correct int64
	err = tx.QueryRow(ctx, `SELECT COUNT(*), COUNT(p.is_correct), COUNT(*) FILTER (WHERE p.is_correct)`+reportSteps,
		uid, start, end).Scan(&period.QuestionCount, &graded, &correct)
	if err != nil {
		return period, err
	}
	if graded > 0 {
		period.Accuracy = float64(correct) / float64(graded)
	}
	rows, err := tx.Query(ctx, `SELECT sprite_id, species_no FROM fp.fp_sprite
		WHERE user_id=$1 AND obtained_at >= $2 AND obtained_at < $3
		ORDER BY obtained_at DESC, sprite_id`, uid, start, end)
	if err != nil {
		return period, err
	}
	period.NewSprites, err = pgx.CollectRows(rows, pgx.RowToStructByPos[reportSprite])
	if err != nil {
		return period, err
	}
	// Use the companion credited in each receipt, even if a different one is
	// now active or the credited individual has since been consumed.
	rows, err = tx.Query(ctx, `WITH companions AS (
		SELECT s.settlement_result->>'spriteId' AS sprite_id, COUNT(*) AS questions`+reportSteps+`
		AND s.settlement_result ? 'spriteId'
		GROUP BY s.settlement_result->>'spriteId'
	)
	SELECT c.sprite_id, a.species_no, c.questions FROM companions c JOIN fp.fp_sprite a USING (sprite_id)
	WHERE a.user_id=$1 ORDER BY c.questions DESC, c.sprite_id LIMIT $4`, uid, start, end, reportCompanions)
	if err != nil {
		return period, err
	}
	period.TopCompanions, err = pgx.CollectRows(rows, pgx.RowToStructByPos[reportCompanion])
	return period, err
}

func readReportMistakes(ctx context.Context, tx pgx.Tx, uid int64, start, end time.Time) ([]reportMistake, error) {
	// Lifetime mistake counts cannot be filtered by the last wrong date. Count
	// each incorrect attempt in this window and display the text the learner
	// most recently got wrong. Different books can reuse the same item ID.
	rows, err := tx.Query(ctx, `WITH mistakes AS (
		SELECT DISTINCT ON (s.book_id, p.item_type, p.item_id)
		       s.book_id, p.item_type, p.item_id, s.version,
		       COUNT(*) OVER (PARTITION BY s.book_id, p.item_type, p.item_id) AS wrong_count`+reportSteps+`
		AND p.is_correct = false
		ORDER BY s.book_id, p.item_type, p.item_id, s.settled_at DESC, s.session_id DESC
	)
	SELECT m.book_id, m.item_type, m.item_id, COALESCE(w.english, t.english), m.wrong_count FROM mistakes m
	LEFT JOIN fp.fp_word w ON m.item_type='word' AND w.version=m.version AND w.word_id=m.item_id
	LEFT JOIN fp.fp_sentence t ON m.item_type='sentence' AND t.version=m.version AND t.sentence_id=m.item_id
	ORDER BY m.wrong_count DESC, m.item_type, m.item_id, m.book_id LIMIT $4`, uid, start, end, reportMistakes)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[reportMistake])
}
