package postgres

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"xueba.local/server/internal/content"
)

func textbookFixture(t *testing.T) (*pgx.Conn, content.Textbook) {
	t.Helper()
	db := isolatedDB(t)
	if _, err := Run(context.Background(), db, "up"); err != nil {
		t.Fatal(err)
	}
	file, err := os.Open("../../config/content/example-textbook.json")
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	book, err := content.DecodeTextbook(file)
	if err != nil {
		t.Fatal(err)
	}
	return db, book
}

func requireImport(t *testing.T, db *pgx.Conn, book content.Textbook, want int) {
	t.Helper()
	version, err := content.ImportTextbook(context.Background(), db, book)
	if err != nil || version != want {
		t.Fatalf("import version = %d, err = %v, want version %d", version, err, want)
	}
}

// Count complete tables, including the release ledger, so a retry cannot hide
// duplicate rows by placing them in a different version.
func requireExampleCounts(t *testing.T, db *pgx.Conn, releases int) {
	t.Helper()
	for table, perRelease := range map[string]int{
		"fp_content_release": 1, "fp_textbook": 1, "fp_unit": 2, "fp_word": 20,
		"fp_sentence": 10, "fp_plan_day": 10, "fp_vocab_level": 10,
	} {
		if n := scalar(t, db, "SELECT count(*) FROM fp."+table); n != perRelease*releases {
			t.Fatalf("%s has %d rows, want %d", table, n, perRelease*releases)
		}
	}
}

func requireContentRow(t *testing.T, db *pgx.Conn, query string, args ...any) {
	t.Helper()
	var exists bool
	if err := db.QueryRow(context.Background(), "SELECT EXISTS (SELECT 1 FROM fp."+query+")", args...).Scan(&exists); err != nil || !exists {
		t.Fatalf("missing content row matching %s with %v: %v", query, args, err)
	}
}

func Test06ExampleImportAndRepeat(t *testing.T) {
	db, book := textbookFixture(t)
	requireImport(t, db, book, 1)
	requireExampleCounts(t, db, 1)
	requireImport(t, db, book, 1)
	requireExampleCounts(t, db, 1)

	requireContentRow(t, db, `fp_content_release WHERE version=1 AND length(digest)=64 AND published_at <= clock_timestamp()`)
	requireContentRow(t, db, `fp_textbook WHERE version=1 AND book_id=$1 AND name=$2 AND grade=$3
		AND semester=$4 AND cover_path=$5 AND word_count=20 AND is_open=$6`,
		book.BookID, book.Name, book.Grade, book.Semester, book.CoverPath, book.Open)
	for i, unit := range book.Units {
		if len(unit.Words) != 10 || len(unit.Sentences) != 5 || len(unit.PlanDays) != 5 || len(unit.VocabLevels) != 5 {
			t.Fatalf("unexpected K50 unit size for %s", unit.UnitID)
		}
		requireContentRow(t, db, "fp_unit WHERE version=1 AND unit_id=$1 AND name=$2 AND unit_no=$3 AND book_id=$4",
			unit.UnitID, unit.Name, i+1, book.BookID)
		for _, w := range unit.Words {
			requireContentRow(t, db, `fp_word WHERE version=1 AND unit_id=$1 AND word_id=$2 AND english=$3
				AND chinese=$4 AND phonetic=$5 AND image_path=$6 AND audio_path=$7 AND phrase=$8`,
				unit.UnitID, w.WordID, w.English, w.Chinese, w.Phonetic, w.ImagePath, w.AudioPath, w.Phrase)
		}
		for _, s := range unit.Sentences {
			requireContentRow(t, db, `fp_sentence WHERE version=1 AND unit_id=$1 AND sentence_id=$2 AND english=$3
				AND chinese=$4 AND audio_path=$5 AND chunks=$6`, unit.UnitID, s.SentenceID, s.English, s.Chinese, s.AudioPath, s.Chunks)
		}
		for dayNo, day := range unit.PlanDays {
			requireContentRow(t, db, `fp_plan_day WHERE version=1 AND unit_id=$1 AND day_no=$2
				AND core_word_ids=$3 AND core_sentence_ids=$4 AND template=$5`,
				unit.UnitID, dayNo+1, day.CoreWordIDs, day.CoreSentenceIDs, day.Template)
		}
		for levelNo, level := range unit.VocabLevels {
			requireContentRow(t, db, "fp_vocab_level WHERE version=1 AND unit_id=$1 AND level_no=$2 AND mix=$3",
				unit.UnitID, levelNo+1, level.Mix)
		}
	}
}

func Test06RevisedContentPublishesAtomically(t *testing.T) {
	db, original := textbookFixture(t)
	requireImport(t, db, original, 1)
	revised := original
	revised.Name += "（修订）"
	// Fail a late write, after the release, textbook and first unit are queued.
	execute(t, db, `ALTER TABLE fp.fp_vocab_level ADD CONSTRAINT test06_late_failure
		CHECK (version <> 2 OR level_no <> 5)`)
	version, err := content.ImportTextbook(context.Background(), db, revised)
	var pgErr *pgconn.PgError
	if version != 0 || !errors.As(err, &pgErr) || pgErr.ConstraintName != "test06_late_failure" {
		t.Fatalf("expected injected constraint failure and no version, got %d: %v", version, err)
	}
	requireExampleCounts(t, db, 1)
	execute(t, db, "ALTER TABLE fp.fp_vocab_level DROP CONSTRAINT test06_late_failure")
	requireImport(t, db, revised, 2)
	requireImport(t, db, original, 1)
	requireContentRow(t, db, "fp_textbook WHERE version=1 AND name=$1", original.Name)
	requireContentRow(t, db, "fp_textbook WHERE version=2 AND name=$1", revised.Name)
	requireExampleCounts(t, db, 2)
}

func Test06ConcurrentContentImportsReuseOneRelease(t *testing.T) {
	db, book := textbookFixture(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	const workers = 6
	var conns [workers]*pgx.Conn
	for i := range conns {
		conn, err := pgx.ConnectConfig(ctx, db.Config())
		if err != nil {
			t.Fatal("cannot connect to isolated database")
		}
		defer conn.Close(context.Background())
		conns[i] = conn
	}
	start := make(chan struct{})
	type result struct {
		version int
		err     error
	}
	done := make(chan result, workers)
	for _, conn := range conns {
		go func() {
			<-start
			v, err := content.ImportTextbook(ctx, conn, book)
			done <- result{v, err}
		}()
	}
	close(start)
	for range workers {
		got := <-done
		if got.err != nil || got.version != 1 {
			t.Errorf("concurrent import version = %d, err = %v", got.version, got.err)
		}
	}
	requireExampleCounts(t, db, 1)
}
