package practice

import (
	"context"
	"errors"
	"math/rand/v2"
	"sort"

	"github.com/jackc/pgx/v5"

	"xueba.local/server/internal/content"
)

// All reads use the selected release, even if a new version is published
// while the session is being created. Day numbers are one-based.
func loadQuestionMaterial(ctx context.Context, tx pgx.Tx, uid int64, book content.TextbookCard, pos PlanPosition, kind string) ([]string, questionPool, error) {
	var pool questionPool
	firstDay, lastDay := pos.DayNo, pos.DayNo
	if kind == replayPK {
		// CompletedToday is shared by all books. Only this book's progress
		// tells us which days have actually been learned in the current unit.
		err := tx.QueryRow(ctx, `SELECT CASE WHEN unit_no > $3 THEN $4::int ELSE day_no END
			FROM fp.fp_plan_progress WHERE user_id=$1 AND book_id=$2 AND unit_no >= $3`,
			uid, book.BookID, pos.UnitNo, content.DaysPerUnit).Scan(&lastDay)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, pool, errNoLearnedDay
		}
		if err != nil {
			return nil, pool, err
		}
		firstDay = 1
	}
	unit, err := content.UnitPlan(ctx, tx, book, pos.UnitNo)
	if err != nil {
		return nil, pool, err
	}
	pool.UnitID, pool.DayNo = unit.UnitID, lastDay
	for _, day := range unit.Days[firstDay-1 : lastDay] {
		pool.CoreWords = append(pool.CoreWords, day.Words...)
		pool.CoreSentences = append(pool.CoreSentences, day.Sentences...)
	}
	if err := loadBookChoices(ctx, tx, book, &pool); err != nil {
		return nil, pool, err
	}
	if kind == onboarding {
		pool.CoreWords = uniqueItems(append(pool.CoreWords, pool.UnitWords...), wordID)
		return []string{"PK-T2", "PK-T2", "PK-T2"}, pool, nil
	}
	if kind == replayPK {
		latestWrong, err := lastWrongItems(ctx, tx, uid, pool)
		if err != nil {
			return nil, pool, err
		}
		pool.CoreWords = replayOrder(pool.CoreWords, wordID, "word", latestWrong)
		pool.CoreSentences = replayOrder(pool.CoreSentences, sentenceID, "sentence", latestWrong)
	}
	// A replay uses the last completed day's template and draws its
	// subjects from all completed days of that unit.
	var template []string
	err = tx.QueryRow(ctx, `SELECT template FROM fp.fp_plan_day
		WHERE version=$1 AND unit_id=$2 AND day_no=$3`, book.Version, unit.UnitID, lastDay).Scan(&template)
	return template, pool, err
}

func wordID(w content.Word) string         { return w.WordID }
func sentenceID(s content.Sentence) string { return s.SentenceID }

func uniqueItems[T any](items []T, id func(T) string) []T {
	seen := make(map[string]bool)
	unique := make([]T, 0, len(items))
	for _, item := range items {
		key := id(item)
		if !seen[key] {
			seen[key] = true
			unique = append(unique, item)
		}
	}
	return unique
}

type itemKey struct {
	kind string
	id   string
}

// Only the completed plan days in the current unit are eligible for review.
func lastWrongItems(ctx context.Context, tx pgx.Tx, uid int64, pool questionPool) (map[itemKey]bool, error) {
	var words, sentences []string
	for _, w := range pool.CoreWords {
		words = append(words, w.WordID)
	}
	for _, s := range pool.CoreSentences {
		sentences = append(sentences, s.SentenceID)
	}
	rows, err := tx.Query(ctx, `
		SELECT item_type, item_id FROM fp.fp_mistake WHERE user_id=$1 AND NOT last_correct
		  AND ((item_type='word' AND item_id=ANY($2)) OR (item_type='sentence' AND item_id=ANY($3)))`,
		uid, words, sentences)
	if err != nil {
		return nil, err
	}
	wrong := make(map[itemKey]bool)
	var key itemKey
	_, err = pgx.ForEachRow(rows, []any{&key.kind, &key.id}, func() error {
		wrong[key] = true
		return nil
	})
	return wrong, err
}

func replayOrder[T any](items []T, id func(T) string, kind string, wrong map[itemKey]bool) []T {
	items = uniqueItems(items, id)
	// Draw afresh for each new replay. A resumed replay reads its snapshot.
	rand.Shuffle(len(items), func(i, j int) { items[i], items[j] = items[j], items[i] })
	sort.SliceStable(items, func(i, j int) bool {
		return wrong[itemKey{kind, id(items[i])}] && !wrong[itemKey{kind, id(items[j])}]
	})
	return items
}

// Include unit words absent from the plan days and keep the K43 fallback separate.
func loadBookWordChoices(ctx context.Context, tx pgx.Tx, book content.TextbookCard, pool *questionPool) error {
	var err error
	pool.UnitWords, err = content.UnitWords(ctx, tx, book.Version, pool.UnitID)
	if err != nil {
		return err
	}
	pool.BookWords, err = content.OtherUnitWords(ctx, tx, book, pool.UnitID)
	return err
}

func loadBookChoices(ctx context.Context, tx pgx.Tx, book content.TextbookCard, pool *questionPool) error {
	if err := loadBookWordChoices(ctx, tx, book, pool); err != nil {
		return err
	}
	rows, err := tx.Query(ctx, `
		SELECT s.unit_id, s.sentence_id, s.english, s.chinese, s.audio_path, s.chunks
		FROM fp.fp_sentence s JOIN fp.fp_unit u USING (version, unit_id)
		WHERE u.version=$1 AND u.book_id=$2 ORDER BY u.unit_no, s.sentence_id`, book.Version, book.BookID)
	if err != nil {
		return err
	}
	var unitID string
	var sentence content.Sentence
	_, err = pgx.ForEachRow(rows, []any{&unitID, &sentence.SentenceID, &sentence.English,
		&sentence.Chinese, &sentence.AudioPath, &sentence.Chunks}, func() error {
		if unitID == pool.UnitID {
			pool.UnitSentences = append(pool.UnitSentences, sentence)
		} else {
			pool.BookSentences = append(pool.BookSentences, sentence)
		}
		return nil
	})
	return err
}
