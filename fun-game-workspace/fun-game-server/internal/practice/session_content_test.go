package practice

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"

	"xueba.local/server/internal/content"
	"xueba.local/server/internal/testdb"
)

func Test08QuestionMaterialPinnedToBookRelease(t *testing.T) {
	ctx := context.Background()
	db := testdb.New(t)
	example := testdb.ReadTextbook(t, "../../config/content/example-textbook.json")
	book := content.TextbookCard{BookID: example.BookID, Version: testdb.ImportTextbook(t, db, example)}
	originalTemplate := slices.Clone(example.Units[0].PlanDays[0].Template)

	// Import a newer revision at the same content IDs. Every visible option,
	// even one from the other unit, must belong to the selected release.
	for i := range example.Units {
		unit := &example.Units[i]
		for j := range unit.Words {
			unit.Words[j].ImagePath = "new/" + unit.Words[j].ImagePath
		}
		for j := range unit.Sentences {
			unit.Sentences[j].Chinese = "修订：" + unit.Sentences[j].Chinese
		}
	}
	example.Units[0].PlanDays[0].Template[0] = "PK-T7"
	testdb.ImportTextbook(t, db, example)
	tx, err := db.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	template, pool, err := loadQuestionMaterial(ctx, tx, 8, book, PlanPosition{UnitNo: 1, DayNo: 1}, dailyPK)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(template, originalTemplate) || pool.UnitID != example.Units[0].UnitID || pool.DayNo != 1 {
		t.Fatalf("wrong template/position for original version: %v, %s/%d", template, pool.UnitID, pool.DayNo)
	}
	for i, words := range [][]content.Word{pool.CoreWords, pool.UnitWords, pool.BookWords} {
		count := []int{len(example.Units[0].PlanDays[0].CoreWordIDs), len(example.Units[0].Words), len(example.Units[1].Words)}[i]
		if len(words) != count {
			t.Fatalf("word pool %d has %d items, want %d", i, len(words), count)
		}
		for _, word := range words {
			if strings.HasPrefix(word.ImagePath, "new/") {
				t.Fatalf("word from wrong revision in pool %d: %s", i, word.WordID)
			}
		}
	}
	for i, sentences := range [][]content.Sentence{pool.CoreSentences, pool.UnitSentences, pool.BookSentences} {
		count := []int{len(example.Units[0].PlanDays[0].CoreSentenceIDs), len(example.Units[0].Sentences), len(example.Units[1].Sentences)}[i]
		if len(sentences) != count {
			t.Fatalf("sentence pool %d has %d items, want %d", i, len(sentences), count)
		}
		for _, sentence := range sentences {
			if strings.HasPrefix(sentence.Chinese, "修订：") {
				t.Fatalf("sentence from wrong revision in pool %d: %s", i, sentence.SentenceID)
			}
		}
	}
}

func Test08ReplayUsesLastLearnedDayOfSelectedBook(t *testing.T) {
	ctx := context.Background()
	db := testdb.New(t)
	example := testdb.ReadTextbook(t, "../../config/content/example-textbook.json")
	// Make adjacent templates distinguishable even if their usual rhythm is identical.
	example.Units[0].PlanDays[1].Template[0] = "PK-T2"
	book := content.TextbookCard{BookID: example.BookID, Version: testdb.ImportTextbook(t, db, example)}
	example.BookID += "-another"
	other := content.TextbookCard{BookID: example.BookID, Version: testdb.ImportTextbook(t, db, example)}

	tx, err := db.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	const uid = 8
	for i, completed := range []content.TextbookCard{book, other} {
		_, err = tx.Exec(ctx, `INSERT INTO fp.fp_plan_progress
			(user_id, book_id, version, unit_no, day_no, last_completed_on)
			VALUES ($1,$2,$3,1,1,DATE '2026-12-02' + $4::int)`, uid, completed.BookID, completed.Version, i)
		if err != nil {
			t.Fatal(err)
		}
	}
	// This book would show day 2 on the plan card; the day's completion
	// was in the other book. Only day 1 in this unit is available to replay.
	pos := PlanPosition{UnitNo: 1, DayNo: 2, CompletedToday: true}
	template, pool, err := loadQuestionMaterial(ctx, tx, uid, book, pos, replayPK)
	day := example.Units[0].PlanDays[0]
	if err != nil || pool.DayNo != 1 || !slices.Equal(template, day.Template) ||
		len(pool.CoreWords) != len(day.CoreWordIDs) || len(pool.CoreSentences) != len(day.CoreSentenceIDs) {
		t.Fatalf("replay template, day or core size mismatch: %v, %d, %d, %d, %v",
			template, pool.DayNo, len(pool.CoreWords), len(pool.CoreSentences), err)
	}
	for _, word := range pool.CoreWords {
		if !slices.Contains(day.CoreWordIDs, word.WordID) {
			t.Fatalf("included unlearned word %s", word.WordID)
		}
	}
	for _, sentence := range pool.CoreSentences {
		if !slices.Contains(day.CoreSentenceIDs, sentence.SentenceID) {
			t.Fatalf("included unlearned sentence %s", sentence.SentenceID)
		}
	}
	// A previously learned unit cannot provide replay subjects for an
	// unstarted current unit.
	_, _, err = loadQuestionMaterial(ctx, tx, uid, book, PlanPosition{UnitNo: 2, DayNo: 1, CompletedToday: true}, replayPK)
	if !errors.Is(err, errNoLearnedDay) {
		t.Fatalf("replay with no learned days in unit: %v", err)
	}
}
