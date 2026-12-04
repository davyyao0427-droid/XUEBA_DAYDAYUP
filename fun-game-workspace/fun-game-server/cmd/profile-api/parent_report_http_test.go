package main

import (
	"context"
	"net/http"
	"os"
	"slices"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/platform/httpsrv"
	"xueba.local/server/internal/testdb"
)

func Test19ReportRequiresSession(t *testing.T) {
	mux := dailyMux(t, "local", "", nil)
	rec := spriteRequest05(mux, "GET", "/api/parent/report?range=7d", 0, "", "")
	dailyError(t, rec, 401, "SESSION_INVALID")
}

func Test19ReportRangeAndDatabaseFailure(t *testing.T) {
	db, err := pgxpool.New(context.Background(), "postgres://localhost/unused")
	if err != nil {
		t.Fatal(err)
	}
	db.Close()
	mux := dailyMux(t, "local", "", db)
	for _, query := range []string{"?range=30d", "?range=", "?range=7d&range=7d", "?range=%zz"} {
		dailyError(t, spriteRequest05(mux, "GET", "/api/parent/report"+query, learner10, "", ""), 400, "BAD_REQUEST")
	}
	for _, query := range []string{"", "?range=7d"} {
		dailyError(t, spriteRequest05(mux, "GET", "/api/parent/report"+query, learner10, "", ""), 503, "DEPENDENCY_UNAVAILABLE")
	}
}

func Test19MistakesAcrossBooksAndRevisions(t *testing.T) {
	const otherBook = "second-book"
	f := settlementFixture10(t, nil, otherBook)
	expectDaily(t, spriteRequest05(f.mux, "PUT", "/api/profile", learner10, "control", `{"nickname":"学生"}`), false)
	f.selectBook(t, learner10, f.first.BookID)
	playRound19(t, f, learner10, "dailyPk", time.Minute, repeatMiss19{"park-boat", 1})

	// Publish a revision that keeps the item ID and changes its English text.
	f.first.Units[0].Words[0].English = "rowboat"
	cfg := task03Fixture(t)
	cfg["contentVersion"] = testdb.ImportTextbook(t, f.db, f.first)
	task03Write(t, os.Getenv("FUN_PRACTICE_CONFIG"), cfg)
	api := testAPI(t)
	api.clock = clock.New(func() time.Time { return f.now })
	f.mux = http.NewServeMux()
	if err := api.setup(&httpsrv.Server{Mux: f.mux}, f.db, nil); err != nil {
		t.Fatal(err)
	}
	playRound19(t, f, learner10, "replayPk", time.Minute, repeatMiss19{"park-boat", 2})

	f.now = f.now.AddDate(0, 0, 1)
	f.selectBook(t, learner10, otherBook)
	playRound19(t, f, learner10, "dailyPk", time.Minute, repeatMiss19{"park-boat", 2})
	var report struct{ TopMistakes []mistake19 }
	spriteJSON05(t, spriteRequest05(f.mux, "GET", reportPath19, learner10, "", ""), &report)
	want := []mistake19{
		{f.first.BookID, "word", "park-boat", "rowboat", 3},
		{otherBook, "word", "park-boat", "boat", 2},
	}
	if !slices.Equal(report.TopMistakes, want) {
		t.Fatalf("topMistakes = %+v, want %+v", report.TopMistakes, want)
	}
}
