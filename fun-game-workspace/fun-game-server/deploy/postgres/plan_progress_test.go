package postgres

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"xueba.local/server/internal/content"
	"xueba.local/server/internal/practice"
)

func planBooks(t *testing.T) (*pgx.Conn, []content.TextbookCard) {
	t.Helper()
	db, example := textbookFixture(t)
	// These task 07 fixtures exercise rollback to migration 008 and carry
	// only the content fields available before migration 009.
	for i := range example.Units {
		example.Units[i].OnboardingWords = nil
		for j := range example.Units[i].Words {
			example.Units[i].Words[j].PhraseChinese = ""
		}
	}
	var cards []content.TextbookCard
	for i, id := range []string{"book-a", "book-b"} {
		example.BookID = id
		requireImport(t, db, example, i+1)
		cards = append(cards, content.TextbookCard{BookID: id, Version: i + 1, Open: true})
	}
	return db, cards
}

func Test07ProgressTransactionAndConstraints(t *testing.T) {
	db, books := planBooks(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 3, 15, 59, 0, 0, time.UTC) // 23:59 in Shanghai.
	const uid = 7
	complete := func(tx pgx.Tx, book content.TextbookCard, day int, at time.Time, want bool) {
		t.Helper()
		ok, err := practice.CompletePlanDay(ctx, tx, uid, book, 1, day, at)
		if err != nil || ok != want {
			t.Fatalf("complete %s day %d at %s = %t, %v; want %t", book.BookID, day, at, ok, err, want)
		}
	}

	tx, err := db.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	complete(tx, books[0], 2, now, false) // Previewing Day 2 cannot skip Day 1.
	complete(tx, books[0], 1, now, true)
	complete(tx, books[0], 1, now, false)
	if err := tx.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	if n := scalar(t, db, "SELECT count(*) FROM fp.fp_plan_progress"); n != 0 {
		t.Fatalf("rolled-back settlement left %d progress rows", n)
	}

	// A pre-midnight transaction sees Book B's first day available. Keep it
	// open while Book A is completed just before and again just after midnight.
	earlier, err := pgx.ConnectConfig(ctx, db.Config())
	if err != nil {
		t.Fatal("cannot connect to isolated plan progress database")
	}
	defer earlier.Close(ctx)
	oldTx, err := earlier.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer oldTx.Rollback(ctx)
	pos, err := practice.ReadPlanPosition(ctx, oldTx, uid, books[1], now)
	if err != nil || pos != (practice.PlanPosition{UnitNo: 1, DayNo: 1}) {
		t.Fatalf("earlier transaction initially sees %+v, %v", pos, err)
	}

	err = pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		complete(tx, books[0], 1, now, true)
		complete(tx, books[1], 1, now, false)
		complete(tx, books[0], 2, now, false)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}

	// A writer bypassing the settlement helper still cannot claim the same
	// Shanghai date for the second book. Other users can study on that date.
	const row = "INSERT INTO fp.fp_plan_progress (user_id,book_id,version,unit_no,day_no,last_completed_on) VALUES "
	rejected(t, db, row+"(7,'book-b',2,1,1,'2026-12-03')", "23505")
	execute(t, db, row+"(8,'book-b',2,1,1,'2026-12-03')")

	err = pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		complete(tx, books[0], 2, now.Add(2*time.Minute), true)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	// The old date is no longer in Book A's row, but the earlier transaction
	// still cannot re-use it to complete a second book for that date.
	complete(oldTx, books[1], 1, now, false)
	if err := oldTx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if got := scalar(t, db, "SELECT count(*) FROM fp.fp_plan_progress WHERE user_id=7 AND book_id='book-a' AND day_no=2 AND last_completed_on='2026-12-04'"); got != 1 {
		t.Fatal("Shanghai midnight advance was not saved")
	}
	rollbackTo(t, db, 8)
	if _, err := Run(ctx, db, "down"); err == nil || !strings.Contains(err.Error(), "Cannot remove saved plan progress") {
		t.Fatalf("expected rollback of populated progress table to fail, got %v", err)
	}
	if scalar(t, db, "SELECT count(*) FROM fp.fp_plan_progress") != 2 ||
		scalar(t, db, "SELECT max(version) FROM fp.schema_migrations") != 8 {
		t.Fatal("migration rollback changed saved progress or migration history")
	}
}

func Test07ConcurrentCompletionsAcrossBooks(t *testing.T) {
	db, books := planBooks(t)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	var conns [10]*pgx.Conn
	for i := range conns {
		conn, err := pgx.ConnectConfig(ctx, db.Config())
		if err != nil {
			t.Fatal("cannot connect to isolated plan progress database")
		}
		defer conn.Close(context.Background())
		conns[i] = conn
	}

	start := make(chan struct{})
	type result struct {
		book    string
		applied bool
		err     error
	}
	done := make(chan result, len(conns))
	now := time.Date(2026, 12, 3, 16, 0, 0, 0, time.UTC)
	for i, conn := range conns {
		book := books[i%len(books)]
		go func() {
			<-start
			var applied bool
			err := pgx.BeginFunc(ctx, conn, func(tx pgx.Tx) error {
				var err error
				applied, err = practice.CompletePlanDay(ctx, tx, 7, book, 1, 1, now)
				return err
			})
			done <- result{book.BookID, applied, err}
		}()
	}
	close(start)
	var winners []string
	for range conns {
		r := <-done
		if r.err != nil {
			t.Error(r.err)
		} else if r.applied {
			winners = append(winners, r.book)
		}
	}
	if len(winners) != 1 {
		t.Fatalf("expected one winning transaction, got %v", winners)
	}
	var bookID string
	err := db.QueryRow(ctx, `SELECT book_id FROM fp.fp_plan_progress
		WHERE user_id=7 AND last_completed_on='2026-12-04' AND unit_no=1 AND day_no=1`).Scan(&bookID)
	if err != nil || bookID != winners[0] || scalar(t, db, "SELECT count(*) FROM fp.fp_plan_progress") != 1 {
		t.Fatalf("saved book %q, err %v; want sole winner %q", bookID, err, winners[0])
	}
}
