package content

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"

	"github.com/jackc/pgx/v5"
)

// ImportTextbook publishes a complete textbook snapshot. Repeating the same
// content returns its original version even after other textbooks are imported.
func ImportTextbook(ctx context.Context, conn *pgx.Conn, book Textbook) (int, error) {
	if err := book.Validate(); err != nil {
		return 0, err
	}
	data, err := json.Marshal(book)
	if err != nil {
		return 0, err
	}
	sum := sha256.Sum256(data)
	digest := hex.EncodeToString(sum[:])

	var version int
	err = pgx.BeginTxFunc(ctx, conn, pgx.TxOptions{IsoLevel: pgx.ReadCommitted}, func(tx pgx.Tx) error {
		// Serialize publishers even on the first release, when there is no
		// version row to lock. Readers can use existing snapshots throughout.
		if _, err := tx.Exec(ctx, "LOCK TABLE fp.fp_content_release IN SHARE ROW EXCLUSIVE MODE"); err != nil {
			return err
		}
		err := tx.QueryRow(ctx, "SELECT version FROM fp.fp_content_release WHERE digest=$1", digest).Scan(&version)
		if !errors.Is(err, pgx.ErrNoRows) {
			return err // A matching release already has a complete snapshot.
		}
		err = tx.QueryRow(ctx, `INSERT INTO fp.fp_content_release (version, digest)
			SELECT COALESCE(MAX(version), 0) + 1, $1 FROM fp.fp_content_release RETURNING version`, digest).Scan(&version)
		if err != nil {
			return err
		}
		return insertTextbook(ctx, tx, version, book)
	})
	if err != nil {
		return 0, err
	}
	return version, nil
}

func insertTextbook(ctx context.Context, tx pgx.Tx, version int, book Textbook) error {
	var wordCount int
	for _, unit := range book.Units {
		wordCount += len(unit.Words)
	}

	var batch pgx.Batch
	batch.Queue(`INSERT INTO fp.fp_textbook (version, book_id, name, grade, semester, cover_path, word_count, is_open)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
		version, book.BookID, book.Name, book.Grade, book.Semester, book.CoverPath, wordCount, book.Open)
	for i, unit := range book.Units {
		words := unit.OnboardingWords
		if words == nil {
			words = map[int][]string{}
		}
		batch.Queue(`INSERT INTO fp.fp_unit (version, unit_id, book_id, unit_no, name, onboarding_words)
			VALUES ($1,$2,$3,$4,$5,$6)`, version, unit.UnitID, book.BookID, i+1, unit.Name, words)
		queueUnitContent(&batch, version, unit)
	}
	return tx.SendBatch(ctx, &batch).Close()
}

func queueUnitContent(batch *pgx.Batch, version int, unit Unit) {
	for _, w := range unit.Words {
		batch.Queue(`INSERT INTO fp.fp_word (version, word_id, unit_id, english, chinese, phonetic, image_path, audio_path, phrase, phrase_chinese)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
			version, w.WordID, unit.UnitID, w.English, w.Chinese, w.Phonetic, w.ImagePath, w.AudioPath, w.Phrase, w.PhraseChinese)
	}
	for _, s := range unit.Sentences {
		batch.Queue(`INSERT INTO fp.fp_sentence (version, sentence_id, unit_id, english, chinese, audio_path, chunks)
			VALUES ($1,$2,$3,$4,$5,$6,$7)`, version, s.SentenceID, unit.UnitID, s.English, s.Chinese, s.AudioPath, s.Chunks)
	}
	for i, day := range unit.PlanDays {
		batch.Queue(`INSERT INTO fp.fp_plan_day (version, unit_id, day_no, core_word_ids, core_sentence_ids, template)
			VALUES ($1,$2,$3,$4,$5,$6)`, version, unit.UnitID, i+1, day.CoreWordIDs, day.CoreSentenceIDs, day.Template)
	}
	for i, level := range unit.VocabLevels {
		batch.Queue(`INSERT INTO fp.fp_vocab_level (version, unit_id, level_no, mix) VALUES ($1,$2,$3,$4)`,
			version, unit.UnitID, i+1, level.Mix)
	}
}
