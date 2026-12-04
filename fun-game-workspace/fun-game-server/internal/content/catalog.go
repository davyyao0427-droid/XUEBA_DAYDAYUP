package content

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"
)

type TextbookCard struct {
	Version   int    `json:"-"`
	BookID    string `json:"bookId"`
	Name      string `json:"name"`
	Grade     int    `json:"grade"`
	Semester  string `json:"semester"`
	CoverPath string `json:"coverPath"`
	WordCount int    `json:"wordCount"`
	Open      bool   `json:"open"`
	Current   bool   `json:"current"`
}

// Each release publishes one book. Resolve the catalog as of the configured
// version, keeping the last snapshot of each book (including closed books).
func TextbookCards(ctx context.Context, tx pgx.Tx, version int) ([]TextbookCard, error) {
	rows, err := tx.Query(ctx, `
		SELECT DISTINCT ON (book_id) version, book_id, name, grade, semester, cover_path, word_count, is_open
		FROM fp.fp_textbook WHERE version <= $1
		ORDER BY book_id, version DESC`, version)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (TextbookCard, error) {
		var b TextbookCard
		err := row.Scan(&b.Version, &b.BookID, &b.Name, &b.Grade, &b.Semester, &b.CoverPath, &b.WordCount, &b.Open)
		return b, err
	})
}

const wordSelect = `SELECT word_id, english, chinese, phonetic, image_path, audio_path, phrase, phrase_chinese FROM fp.fp_word `

func UnitWords(ctx context.Context, tx pgx.Tx, version int, unitID string) ([]Word, error) {
	rows, err := tx.Query(ctx, wordSelect+`WHERE version=$1 AND unit_id=$2 ORDER BY word_id`, version, unitID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Word])
}

// OtherUnitWords supplies the same-book fallback for choice questions (K43).
func OtherUnitWords(ctx context.Context, tx pgx.Tx, book TextbookCard, unitID string) ([]Word, error) {
	rows, err := tx.Query(ctx, wordSelect+`WHERE version=$1 AND unit_id IN
		(SELECT unit_id FROM fp.fp_unit WHERE version=$1 AND book_id=$2 AND unit_id<>$3) ORDER BY word_id`,
		book.Version, book.BookID, unitID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Word])
}

type UnitPreview struct {
	UnitID string       `json:"unitId"`
	UnitNo int          `json:"unitNo"`
	Name   string       `json:"name"`
	Days   []DayPreview `json:"days"`
}

type DayPreview struct {
	DayNo     int        `json:"dayNo"`
	Words     []Word     `json:"words"`
	Sentences []Sentence `json:"sentences"`
}

// UnitPlan resolves each day's core IDs in editorial order, using the same
// textbook snapshot for the unit, days, words and sentences.
func UnitPlan(ctx context.Context, tx pgx.Tx, book TextbookCard, unitNo int) (UnitPreview, error) {
	var u UnitPreview
	err := tx.QueryRow(ctx, `SELECT unit_id, unit_no, name FROM fp.fp_unit
		WHERE version=$1 AND book_id=$2 AND unit_no=$3`, book.Version, book.BookID, unitNo).
		Scan(&u.UnitID, &u.UnitNo, &u.Name)
	if err != nil {
		return UnitPreview{}, err
	}
	rows, err := tx.Query(ctx, `
		SELECT d.day_no, cardinality(d.core_word_ids), cardinality(d.core_sentence_ids),
			(SELECT jsonb_agg(jsonb_build_object(
				'wordId', w.word_id, 'english', w.english, 'chinese', w.chinese,
				'phonetic', w.phonetic, 'imagePath', w.image_path, 'audioPath', w.audio_path,
				'phrase', w.phrase, 'phraseChinese', w.phrase_chinese) ORDER BY ref.pos)
			 FROM unnest(d.core_word_ids) WITH ORDINALITY AS ref(id, pos)
			 JOIN fp.fp_word w ON w.version=d.version AND w.unit_id=d.unit_id AND w.word_id=ref.id),
			(SELECT jsonb_agg(jsonb_build_object(
				'sentenceId', s.sentence_id, 'english', s.english, 'chinese', s.chinese,
				'audioPath', s.audio_path, 'chunks', s.chunks) ORDER BY ref.pos)
			 FROM unnest(d.core_sentence_ids) WITH ORDINALITY AS ref(id, pos)
			 JOIN fp.fp_sentence s ON s.version=d.version AND s.unit_id=d.unit_id AND s.sentence_id=ref.id)
		FROM fp.fp_plan_day d WHERE d.version=$1 AND d.unit_id=$2 ORDER BY d.day_no`,
		book.Version, u.UnitID)
	if err != nil {
		return UnitPreview{}, err
	}
	u.Days, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (DayPreview, error) {
		var d DayPreview
		var wordCount, sentenceCount int
		if err := row.Scan(&d.DayNo, &wordCount, &sentenceCount, &d.Words, &d.Sentences); err != nil {
			return d, err
		}
		if len(d.Words) != wordCount || len(d.Sentences) != sentenceCount {
			return d, fmt.Errorf("unit %s day %d references missing content", u.UnitID, d.DayNo)
		}
		return d, nil
	})
	if err != nil {
		return UnitPreview{}, err
	}
	if len(u.Days) != DaysPerUnit {
		return UnitPreview{}, fmt.Errorf("unit %s has %d plan days, expected %d", u.UnitID, len(u.Days), DaysPerUnit)
	}
	return u, nil
}
