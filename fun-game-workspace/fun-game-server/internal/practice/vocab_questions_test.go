package practice

import (
	"context"
	"fmt"
	"maps"
	"reflect"
	"strconv"
	"testing"

	"xueba.local/server/internal/content"
	"xueba.local/server/internal/testdb"
)

func Test12EachVocabLevelUsesPublishedMixAndTestsEveryUnitWord(t *testing.T) {
	book := testdb.ReadTextbook(t, "../../config/content/example-textbook.json")
	for i, unit := range book.Units {
		pool := questionPool{UnitWords: unit.Words, BookWords: book.Units[1-i].Words}
		translations := make(map[string]string)
		for _, w := range unit.Words {
			translations[w.English] = w.Chinese
		}
		for j, level := range unit.VocabLevels {
			t.Run(unit.UnitID+"/level"+strconv.Itoa(j+1), func(t *testing.T) {
				qs, err := vocabLevelQuestions("fixed", level, pool)
				if err != nil || len(qs) != 30 {
					t.Fatalf("got %d questions, err=%v", len(qs), err)
				}
				again, err := vocabLevelQuestions("fixed", level, pool)
				if err != nil || !reflect.DeepEqual(qs, again) {
					t.Fatal("same session and published level did not reproduce the snapshot")
				}
				count, tested := map[string]int{}, map[string]bool{}
				for n, q := range qs {
					if q.QuestionID != "fixed-"+strconv.Itoa(n+1) || q.Word == nil || q.Word.WordID != q.ItemID {
						t.Fatalf("step %d: inconsistent identity", n+1)
					}
					count[q.Type]++
					tested[q.ItemID] = true
					switch q.Type {
					case "PK-T2":
						choice08(t, q, q.Word.ImagePath, 3)
					case "PK-T4":
						choice08(t, q, q.Word.English, 4)
					case "PK-T5":
						matching08(t, q, translations, q.Word.English)
					}
				}
				if !maps.Equal(count, level.Mix) {
					t.Fatalf("got mix %v, want %v", count, level.Mix)
				}
				for _, w := range unit.Words {
					if !tested[w.WordID] {
						t.Errorf("word %s was never a graded target", w.WordID)
					}
				}
			})
		}
	}
}

func Test12MatchingTargetsCanCoverMoreThanThirtyWords(t *testing.T) {
	level := content.VocabLevel{Mix: map[string]int{"PK-T2": 14, "PK-T4": 10, "PK-T5": 6}}
	pool := questionPool{}
	for i := range 42 {
		id := fmt.Sprintf("word-%02d", i)
		pool.UnitWords = append(pool.UnitWords, content.Word{
			WordID: id, English: id, Chinese: "译" + id, ImagePath: id + ".png", AudioPath: id + ".mp3",
		})
	}
	qs, err := vocabLevelQuestions("larger", level, pool)
	if err != nil || len(qs) != 30 {
		t.Fatalf("got %d questions, err=%v", len(qs), err)
	}
	targets, counts := map[string]bool{}, map[string]int{}
	for i, q := range qs {
		if q.QuestionID != "larger-"+strconv.Itoa(i+1) {
			t.Fatalf("invalid question ID on step %d", i+1)
		}
		targets[q.Word.English] = true
		counts[q.Type]++
		for j, english := range q.Left {
			if q.Answer[j] != "译"+english {
				t.Fatalf("incorrect matching answers %v/%v", q.Left, q.Answer)
			}
			targets[english] = true
		}
	}
	if !maps.Equal(counts, level.Mix) {
		t.Fatalf("mix changed: %v", counts)
	}
	for _, w := range pool.UnitWords {
		if !targets[w.English] {
			t.Errorf("word %s was not graded", w.WordID)
		}
	}
	pool.UnitWords = append(pool.UnitWords, content.Word{WordID: "overflow"})
	if _, err := vocabLevelQuestions("too-large", level, pool); err == nil {
		t.Fatal("issued a level that cannot cover all the words")
	}
}

func Test12InvalidPublishedVocabMixCannotCreatePartialRound(t *testing.T) {
	pool := pool08(t)
	for _, mix := range []map[string]int{
		{"PK-T2": 15, "PK-T4": 15},
		{"PK-T2": 10, "PK-T4": 10, "PK-T5": 9},
		{"PK-T2": 10, "PK-T3": 10, "PK-T5": 10},
	} {
		if qs, err := vocabLevelQuestions("bad-mix", content.VocabLevel{Mix: mix}, pool); err == nil || qs != nil {
			t.Fatalf("invalid published mix %v produced %d questions, err=%v", mix, len(qs), err)
		}
	}
}

func Test12VocabTargetsIncludeUnscheduledWordsFromSelectedRelease(t *testing.T) {
	ctx := context.Background()
	db := testdb.New(t)
	b := testdb.ReadTextbook(t, "../../config/content/example-textbook.json")
	u := &b.Units[0]
	w := content.Word{WordID: "not-scheduled", English: "orchard", Chinese: "果园", Phonetic: "ɔːtʃəd",
		ImagePath: "orchard.png", AudioPath: "orchard.mp3"}
	u.Words = append(u.Words, w)
	card := content.TextbookCard{BookID: b.BookID, Version: testdb.ImportTextbook(t, db, b)}
	firstMix := maps.Clone(u.VocabLevels[0].Mix)
	u.VocabLevels[0].Mix = map[string]int{"PK-T2": 1, "PK-T4": 1, "PK-T5": 28}
	u.Words[len(u.Words)-1].Chinese = "修订版"
	testdb.ImportTextbook(t, db, b)
	tx, err := db.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	qs, err := generateVocabLevel(ctx, tx, card, u.UnitID, 1, "release")
	if err != nil {
		t.Fatal(err)
	}
	counts := map[string]int{}
	found := false
	for _, q := range qs {
		counts[q.Type]++
		if q.ItemID == w.WordID && *q.Word == w {
			found = true
		}
	}
	if !found || !maps.Equal(counts, firstMix) {
		t.Fatalf("prior release: found original unscheduled word=%v, mix=%v (want %v)", found, counts, firstMix)
	}
}

func Test12HistoricalLevelMissingTypesKeepsNearestValidCounts(t *testing.T) {
	for _, tc := range []struct{ old, want map[string]int }{
		{map[string]int{"PK-T2": 15, "PK-T4": 15}, map[string]int{"PK-T2": 14, "PK-T4": 15, "PK-T5": 1}},
		{map[string]int{"PK-T4": 30}, map[string]int{"PK-T2": 1, "PK-T4": 28, "PK-T5": 1}},
	} {
		old := content.VocabLevel{Mix: maps.Clone(tc.old)}
		if old.Validate(10) == nil {
			t.Fatal("new imports must include all three types")
		}
		level := publishedVocabLevel(old)
		if !maps.Equal(old.Mix, tc.old) || !maps.Equal(level.Mix, tc.want) {
			t.Fatalf("old=%v, published=%v, want %v", old.Mix, level.Mix, tc.want)
		}
		qs, err := vocabLevelQuestions("old-release", level, pool08(t))
		counts := map[string]int{}
		for _, q := range qs {
			counts[q.Type]++
		}
		if err != nil || !maps.Equal(counts, tc.want) {
			t.Fatalf("old snapshot produced %v, err=%v", counts, err)
		}
	}
}

func Test12SharedTranslationsCanReuseMatchingPartners(t *testing.T) {
	level := content.VocabLevel{Mix: map[string]int{"PK-T2": 14, "PK-T4": 10, "PK-T5": 6}}
	pool := questionPool{}
	for i := range 33 {
		id := fmt.Sprintf("word-%02d", i)
		chinese := "甲"
		switch i {
		case 30, 31:
			chinese = "乙"
		case 32:
			chinese = "丙"
		}
		pool.UnitWords = append(pool.UnitWords, content.Word{WordID: id, English: id, Chinese: chinese,
			ImagePath: id + ".png", AudioPath: id + ".mp3"})
	}
	for i := range 5 {
		qs, err := vocabLevelQuestions(strconv.Itoa(i), level, pool)
		if err != nil {
			t.Fatal(err)
		}
		tested := map[string]bool{}
		for _, q := range qs {
			tested[q.Word.English] = true
			for _, w := range q.Left {
				tested[w] = true
			}
		}
		if len(tested) != len(pool.UnitWords) {
			t.Fatalf("only %d of %d words scored", len(tested), len(pool.UnitWords))
		}
	}
}

func Test12WordsUnsuitableForMatchingCanUseChoiceSteps(t *testing.T) {
	pool := questionPool{}
	for i, labels := range [][2]string{{"a", "甲"}, {"a", "乙"}, {"b", "甲"}, {"c", "丙"}, {"d", "丙"}} {
		id := strconv.Itoa(i)
		pool.UnitWords = append(pool.UnitWords, content.Word{WordID: id, English: labels[0], Chinese: labels[1],
			ImagePath: id + ".png", AudioPath: id + ".mp3"})
	}
	level := content.VocabLevel{Mix: map[string]int{"PK-T2": 10, "PK-T4": 10, "PK-T5": 10}}
	for i := range 12 {
		qs, err := vocabLevelQuestions(strconv.Itoa(i), level, pool)
		if err != nil {
			t.Fatal(err)
		}
		found := false
		for _, q := range qs {
			if q.ItemID == "0" && (q.Type == "PK-T2" || q.Type == "PK-T4") {
				found = true
			}
		}
		if !found {
			t.Fatalf("word with no two compatible matching partners missing on seed %d", i)
		}
	}
}

func Test12SharedPicturesReserveUsablePictureToWordTargets(t *testing.T) {
	level := content.VocabLevel{Mix: map[string]int{"PK-T2": 10, "PK-T4": 10, "PK-T5": 10}}
	pool := questionPool{}
	for i, picture := range []string{"A", "A", "B", "C"} {
		id := strconv.Itoa(i)
		pool.UnitWords = append(pool.UnitWords, content.Word{WordID: id, English: "word" + id, Chinese: "译" + id,
			ImagePath: picture, AudioPath: id + ".mp3"})
	}
	for i := range 10 {
		qs, err := vocabLevelQuestions(strconv.Itoa(i), level, pool)
		if err != nil {
			t.Fatal(err)
		}
		counts, tested := map[string]int{}, map[string]bool{}
		for _, q := range qs {
			counts[q.Type]++
			tested[q.Word.English] = true
			for _, english := range q.Left {
				tested[english] = true
			}
			if q.Type == "PK-T4" {
				if q.Word.ImagePath == "A" {
					t.Fatal("ambiguous shared picture used as a picture-to-word cue")
				}
				choice08(t, q, q.Word.English, 4)
			}
		}
		if !maps.Equal(counts, level.Mix) || len(tested) != 4 {
			t.Fatalf("wrong mix or coverage: %v, %v", counts, tested)
		}
	}
}
