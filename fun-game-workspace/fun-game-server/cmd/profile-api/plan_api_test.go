package main

import (
	"context"
	"fmt"
	"net/http"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/platform/httpsrv"
	"xueba.local/server/internal/practice"
	"xueba.local/server/internal/testdb"
)

type planFixture07 struct {
	db                    *pgxpool.Pool
	mux                   *http.ServeMux
	now                   time.Time
	first, second, closed content.Textbook
	a, b                  content.TextbookCard
}

func newPlanFixture07(t *testing.T) *planFixture07 {
	t.Helper()
	f := &planFixture07{db: testdb.New(t), now: time.Date(2026, 6, 8, 15, 59, 0, 0, time.UTC)}
	f.first = testdb.ReadTextbook(t, "../../config/content/example-textbook.json")
	testdb.ImportTextbook(t, f.db, f.first)
	f.second = testdb.ReadTextbook(t, "../../config/content/example-textbook.json")
	f.second.BookID, f.second.Name, f.second.Grade = "second-book", "第二册", 5
	f.second.Units[0].Words[0].Chinese += "（第二册）"
	f.b = content.TextbookCard{Version: testdb.ImportTextbook(t, f.db, f.second), BookID: f.second.BookID, Open: true}
	f.first.Name += "（修订版）"
	f.first.Units[0].Words[0].Chinese += "（修订）"
	f.a = content.TextbookCard{Version: testdb.ImportTextbook(t, f.db, f.first), BookID: f.first.BookID, Open: true}
	f.closed = f.second
	f.closed.BookID, f.closed.Open = "closed-book", false
	published := testdb.ImportTextbook(t, f.db, f.closed)

	// A later import stays unpublished until the configured release changes.
	future := f.first
	future.Name += "（未发布）"
	testdb.ImportTextbook(t, f.db, future)
	cfg := task03Fixture(t)
	cfg["contentVersion"] = published
	reward := task03FreeTier(cfg)["rewards"].(map[string]any)["dailyPk"].(map[string]any)
	reward["xp"], reward["advancedBalls"] = 153, 4
	path := filepath.Join(t.TempDir(), "plan-rules.json")
	task03Write(t, path, cfg)
	t.Setenv("FUN_PRACTICE_CONFIG", path)
	t.Setenv("FUN_ENV", "local")
	t.Setenv("FUN_MAIN_BASE_URL", "")
	t.Setenv("FUN_MAIN_INTERNAL_TOKEN", "")
	t.Setenv("ACCOUNT_VERIFY_URL", "")
	api := testAPI(t)
	api.clock = clock.New(func() time.Time { return f.now })
	f.mux = http.NewServeMux()
	if err := api.setup(&httpsrv.Server{Mux: f.mux}, f.db, nil); err != nil {
		t.Fatal(err)
	}
	return f
}

func (f *planFixture07) selectBook(t *testing.T, user int64, book string) {
	t.Helper()
	p := expectDaily(t, spriteRequest05(f.mux, "PUT", "/api/profile", user, "", fmt.Sprintf(`{"bookId":%q}`, book)), false)
	if p["bookId"] != book {
		t.Fatalf("selected profile book = %v, want %s", p["bookId"], book)
	}
}

func (f *planFixture07) complete(t *testing.T, user int64, book content.TextbookCard, unit, day int, want bool) {
	t.Helper()
	ctx := context.Background()
	tx := begin05(t, f.db)
	got, err := practice.CompletePlanDay(ctx, tx, user, book, unit, day, f.now)
	if err != nil || got != want {
		t.Fatalf("complete %s unit %d day %d at %s = %v, %v; want %v", book.BookID, unit, day, f.now, got, err, want)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
}

type todayPlan07 struct {
	Textbook                      content.TextbookCard
	Unit                          *content.UnitPreview
	DayNo                         int
	CompletedToday, BookCompleted bool
	RewardPreview                 map[string]int
}

func (f *planFixture07) getPlan(t *testing.T, user int64, group string) todayPlan07 {
	t.Helper()
	var got todayPlan07
	spriteJSON05(t, spriteRequest05(f.mux, "GET", "/api/plan/today", user, group, ""), &got)
	return got
}

func (f *planFixture07) expectDay(t *testing.T, user int64, book content.Textbook, unit, day int, done bool) todayPlan07 {
	t.Helper()
	got := f.getPlan(t, user, "")
	if got.Textbook.BookID != book.BookID || got.Textbook.Name != book.Name || got.Unit == nil || got.Unit.UnitNo != unit ||
		got.Unit.UnitID != book.Units[unit-1].UnitID || got.Unit.Name != book.Units[unit-1].Name ||
		got.DayNo != day || got.CompletedToday != done || got.BookCompleted {
		t.Fatalf("%s unit %d day %d done=%v, got %+v (unit %+v)", book.BookID, unit, day, done, got, got.Unit)
	}
	return got
}

func Test07PlanAndCatalogRequireSession(t *testing.T) {
	mux := dailyMux(t, "local", "", nil)
	for _, path := range []string{"/api/textbooks", "/api/plan/today"} {
		t.Run(path, func(t *testing.T) {
			dailyError(t, spriteRequest05(mux, "GET", path, 0, "", ""), 401, "SESSION_INVALID")
		})
	}
}

func Test07NewLearnerCanPreviewAllFiveDays(t *testing.T) {
	f := newPlanFixture07(t)
	const user = 7
	plan := f.expectDay(t, user, f.first, 1, 1, false)
	if !reflect.DeepEqual(plan.RewardPreview, map[string]int{"xp": 153, "advancedBalls": 4}) {
		t.Fatalf("wrong configured reward: %v", plan.RewardPreview)
	}
	unit := f.first.Units[0]
	words := make(map[string]content.Word)
	for _, word := range unit.Words {
		words[word.WordID] = word
	}
	sentences := make(map[string]content.Sentence)
	for _, sentence := range unit.Sentences {
		sentences[sentence.SentenceID] = sentence
	}
	if len(plan.Unit.Days) != 5 {
		t.Fatalf("got %d day previews", len(plan.Unit.Days))
	}
	for i, day := range plan.Unit.Days {
		want := unit.PlanDays[i]
		if day.DayNo != i+1 || len(day.Words) != len(want.CoreWordIDs) || len(day.Sentences) != len(want.CoreSentenceIDs) {
			t.Fatalf("day %d preview size or number mismatch: %+v", i+1, day)
		}
		for j, wordID := range want.CoreWordIDs {
			if day.Words[j] != words[wordID] {
				t.Fatalf("day %d word %d = %+v, want %+v", i+1, j, day.Words[j], words[wordID])
			}
		}
		for j, sentenceID := range want.CoreSentenceIDs {
			if !reflect.DeepEqual(day.Sentences[j], sentences[sentenceID]) {
				t.Fatalf("day %d sentence %d = %+v, want %+v", i+1, j, day.Sentences[j], sentences[sentenceID])
			}
		}
	}
	f.now = f.now.AddDate(0, 0, 3)
	f.expectDay(t, user, f.first, 1, 1, false)
	expectDaily(t, spriteRequest05(f.mux, "GET", "/api/profile", user, "", ""), true)
	var progress int
	if err := f.db.QueryRow(context.Background(), "SELECT count(*) FROM fp.fp_plan_progress WHERE user_id=$1", int64(user)).Scan(&progress); err != nil || progress != 0 {
		t.Fatalf("GET created %d progress rows: %v", progress, err)
	}

	expectDaily(t, spriteRequest05(f.mux, "PUT", "/api/profile", user+1, "control", `{"nickname":"对照"}`), false)
	control := f.getPlan(t, user+1, "full")
	if control.DayNo != 1 || !reflect.DeepEqual(control.RewardPreview, map[string]int{"xp": 0, "advancedBalls": 0}) {
		t.Fatalf("saved control group's plan = %+v", control)
	}
}

func Test07CatalogListsPublishedBooksAndMarksSelection(t *testing.T) {
	f := newPlanFixture07(t)
	const user = 7
	for _, chosen := range []content.Textbook{f.first, f.second} {
		if chosen.BookID == f.second.BookID {
			f.selectBook(t, user, chosen.BookID)
		}
		var reply struct{ Textbooks []content.TextbookCard }
		spriteJSON05(t, spriteRequest05(f.mux, "GET", "/api/textbooks", user, "", ""), &reply)
		want := map[string]content.Textbook{f.first.BookID: f.first, f.second.BookID: f.second, f.closed.BookID: f.closed}
		for _, got := range reply.Textbooks {
			book, ok := want[got.BookID]
			if !ok || got.Name != book.Name || got.Open != book.Open || got.Current != (got.BookID == chosen.BookID) ||
				got.Grade != book.Grade || got.Semester != book.Semester || got.CoverPath != book.CoverPath || got.WordCount != 20 {
				t.Fatalf("unexpected textbook card for selection %s: %+v", chosen.BookID, got)
			}
			delete(want, got.BookID)
		}
		if len(want) != 0 {
			t.Fatalf("missing %d published books", len(want))
		}
	}
	for _, rejected := range []string{f.closed.BookID, "unknown"} {
		dailyError(t, spriteRequest05(f.mux, "PUT", "/api/profile", user, "", fmt.Sprintf(`{"bookId":%q}`, rejected)), 400, "BAD_REQUEST")
		f.expectDay(t, user, f.second, 1, 1, false)
	}

	// Task 02 profiles could already contain an unlisted ID. The learner
	// can read an open plan and the GET leaves the saved choice intact.
	if _, err := f.db.Exec(context.Background(), "UPDATE fp.fp_practice_profile SET book_id='legacy' WHERE user_id=$1", int64(user)); err != nil {
		t.Fatal(err)
	}
	f.expectDay(t, user, f.first, 1, 1, false)
	p := expectDaily(t, spriteRequest05(f.mux, "GET", "/api/profile", user, "", ""), false)
	if p["bookId"] != "legacy" {
		t.Fatalf("GET overwrote the previous selection: %v", p["bookId"])
	}
}

func Test07SwitchPreservesBothBooksAndShanghaiDailyLimit(t *testing.T) {
	f := newPlanFixture07(t)
	const user = 7
	f.selectBook(t, user, f.first.BookID)
	f.complete(t, user, f.a, 1, 1, true) // 23:59 in Shanghai
	f.expectDay(t, user, f.first, 1, 1, true)
	f.selectBook(t, user, f.second.BookID)
	f.expectDay(t, user, f.second, 1, 1, true)
	f.complete(t, user, f.b, 1, 1, false)
	f.now = f.now.Add(2 * time.Minute) // 00:01 in Shanghai, same UTC date
	f.expectDay(t, user, f.second, 1, 1, false)
	f.complete(t, user, f.b, 1, 1, true)
	f.selectBook(t, user, f.first.BookID)
	f.expectDay(t, user, f.first, 1, 2, true)
	f.complete(t, user, f.a, 1, 2, false)
	f.now = f.now.AddDate(0, 0, 3)
	f.expectDay(t, user, f.first, 1, 2, false)
	f.selectBook(t, user, f.second.BookID)
	f.expectDay(t, user, f.second, 1, 2, false)
	f.expectDay(t, user+1, f.first, 1, 1, false)
}

func Test07FinishingLastUnitReturnsBookCompleted(t *testing.T) {
	f := newPlanFixture07(t)
	const user = 7
	f.selectBook(t, user, f.first.BookID)
	for i, unit := range f.first.Units {
		for j := range unit.PlanDays {
			f.expectDay(t, user, f.first, i+1, j+1, false)
			f.complete(t, user, f.a, i+1, j+1, true)
			if i == len(f.first.Units)-1 && j == len(unit.PlanDays)-1 {
				break
			}
			f.now = f.now.AddDate(0, 0, 1)
		}
	}
	for _, sameDay := range []bool{true, false} {
		got := f.getPlan(t, user, "")
		if got.Textbook.BookID != f.first.BookID || !got.BookCompleted || got.Unit != nil || got.DayNo != 0 || got.CompletedToday != sameDay {
			t.Fatalf("finished textbook at %v returned %+v", f.now, got)
		}
		f.now = f.now.AddDate(0, 0, 1)
	}
	f.selectBook(t, user, f.second.BookID)
	f.expectDay(t, user, f.second, 1, 1, false)
	f.selectBook(t, user, f.first.BookID)
	if got := f.getPlan(t, user, ""); !got.BookCompleted {
		t.Fatal("finished textbook lost its completed state after switching away and back")
	}
}
