package practice

import (
	"reflect"
	"slices"
	"testing"

	"xueba.local/server/internal/content"
	"xueba.local/server/internal/testdb"
)

func pool08(t *testing.T) questionPool {
	t.Helper()
	book := testdb.ReadTextbook(t, "../../config/content/example-textbook.json")
	unit := book.Units[0]
	return questionPool{
		CoreWords: unit.Words[:5], CoreSentences: unit.Sentences[:2],
		UnitWords: unit.Words, UnitSentences: unit.Sentences,
		BookWords: book.Units[1].Words, BookSentences: book.Units[1].Sentences,
	}
}

func one08(t *testing.T, kind string, pool questionPool) Question {
	t.Helper()
	qs, err := generateQuestions("question-test", []string{kind}, pool)
	if err != nil || len(qs) != 1 {
		t.Fatalf("generate %s: got %d questions, err=%v", kind, len(qs), err)
	}
	q := qs[0]
	if q.QuestionID == "" || q.ItemID == "" || q.Type != kind {
		t.Fatalf("missing question identity: %+v", q)
	}
	return q
}

func distinct08(t *testing.T, list []string, n int) {
	t.Helper()
	if len(list) != n {
		t.Fatalf("got %d entries in %q, want %d", len(list), list, n)
	}
	seen := map[string]bool{}
	for _, v := range list {
		if v == "" || seen[v] {
			t.Fatalf("empty or repeated value %q in %q", v, list)
		}
		seen[v] = true
	}
}

func choice08(t *testing.T, q Question, want string, n int) {
	t.Helper()
	distinct08(t, q.Options, n)
	if !slices.Equal(q.Answer, []string{want}) || !slices.Contains(q.Options, want) {
		t.Fatalf("answer %q for expected %q is missing or incorrect among %q", q.Answer, want, q.Options)
	}
}

func Test08T1FlipThreeCardsWithAudioAndNoGradedAnswer(t *testing.T) {
	pool := pool08(t)
	w := pool.CoreWords[0]
	w.PhraseChinese = "一只纸船"
	pool.CoreWords = []content.Word{w}
	q := one08(t, "PK-T1", pool)
	want := []flipCard{
		{English: w.English, ImagePath: w.ImagePath},
		{English: w.English, Chinese: w.Chinese},
		{English: w.Phrase, Chinese: w.PhraseChinese},
	}
	if !slices.Equal(q.Cards, want) || q.Word.AudioPath != w.AudioPath || len(q.Options) != 0 || len(q.Answer) != 0 {
		t.Fatalf("invalid flip card payload: %+v", q)
	}
	// Older releases may have an untranslated phrase or no optional phrase.
	pool.CoreWords[0].PhraseChinese = ""
	if card := one08(t, "PK-T1", pool).Cards[2]; card.English != w.Phrase || card.Chinese != "" {
		t.Fatalf("untranslated phrase: %+v", card)
	}
	pool.CoreWords[0].Phrase = ""
	if card := one08(t, "PK-T1", pool).Cards[2]; card.English != w.English || card.Chinese != w.Chinese {
		t.Fatalf("word review: %+v", card)
	}
}

func Test08T2ChooseImageForAudio(t *testing.T) {
	pool := pool08(t)
	q := one08(t, "PK-T2", pool)
	w := pool.CoreWords[0]
	if q.ItemID != w.WordID || q.Word.AudioPath != w.AudioPath {
		t.Fatalf("audio does not cue target %s", w.WordID)
	}
	choice08(t, q, w.ImagePath, 3)
	for _, opt := range q.Options {
		if !slices.ContainsFunc(pool.UnitWords, func(w content.Word) bool { return w.ImagePath == opt }) {
			t.Fatalf("non-unit picture %q when enough local images exist", opt)
		}
	}
}

func matching08(t *testing.T, q Question, mapping map[string]string, primary string) {
	t.Helper()
	distinct08(t, q.Left, 3)
	distinct08(t, q.Options, 3)
	distinct08(t, q.Answer, 3)
	if !slices.Contains(q.Left, primary) || slices.Equal(q.Answer, q.Options) {
		t.Fatalf("target is missing or matching sides are already solved: %+v", q)
	}
	for i, cue := range q.Left {
		if mapping[cue] != q.Answer[i] || !slices.Contains(q.Options, q.Answer[i]) {
			t.Fatalf("mapping %q => %q disagrees with textbook %q or options %q", cue, q.Answer[i], mapping[cue], q.Options)
		}
	}
}

func Test08T3MatchThreeImagesToWords(t *testing.T) {
	pool := pool08(t)
	q := one08(t, "PK-T3", pool)
	mapping := make(map[string]string)
	for _, w := range pool.CoreWords {
		mapping[w.ImagePath] = w.English
	}
	matching08(t, q, mapping, pool.CoreWords[0].ImagePath)
}

func Test08T4ChooseWordForImage(t *testing.T) {
	pool := pool08(t)
	q := one08(t, "PK-T4", pool)
	w := pool.CoreWords[0]
	if q.ItemID != w.WordID || q.Word.ImagePath != w.ImagePath {
		t.Fatalf("image does not cue target %s", w.WordID)
	}
	choice08(t, q, w.English, 4)
	for _, opt := range q.Options {
		if !slices.ContainsFunc(pool.UnitWords, func(w content.Word) bool { return w.English == opt }) {
			t.Fatalf("non-unit word %q when enough local words exist", opt)
		}
	}
}

func Test08T5MatchThreeEnglishAndChineseWords(t *testing.T) {
	pool := pool08(t)
	q := one08(t, "PK-T5", pool)
	mapping := make(map[string]string)
	for _, w := range pool.CoreWords {
		mapping[w.English] = w.Chinese
	}
	matching08(t, q, mapping, pool.CoreWords[0].English)
}

func Test08T6ChooseSentenceTranslation(t *testing.T) {
	pool := pool08(t)
	q := one08(t, "PK-T6", pool)
	s := pool.CoreSentences[0]
	if q.ItemID != s.SentenceID || q.Sentence.English != s.English {
		t.Fatalf("sentence does not cue target %s", s.SentenceID)
	}
	choice08(t, q, s.Chinese, 3)
	for _, opt := range q.Options {
		if !slices.ContainsFunc(pool.UnitSentences, func(s content.Sentence) bool { return s.Chinese == opt }) {
			t.Fatalf("non-unit translation %q when enough local sentences exist", opt)
		}
	}
}

func Test08T7SortChunksWithChineseHint(t *testing.T) {
	pool := pool08(t)
	// Both identical chunks must survive shuffling.
	s := content.Sentence{SentenceID: "ring", English: "ring ring again.", Chinese: "再响两声。", Chunks: []string{"ring", "ring", "again."}}
	pool.CoreSentences = []content.Sentence{s}
	for _, session := range []string{"first", "second", "third"} {
		qs, err := generateQuestions(session, []string{"PK-T7"}, pool)
		if err != nil {
			t.Fatal(err)
		}
		q := qs[0]
		if q.Sentence.Chinese != s.Chinese || !slices.Equal(q.Answer, s.Chunks) || slices.Equal(q.Options, s.Chunks) {
			t.Fatalf("invalid hint, order, or shuffle: %+v", q)
		}
		want, got := slices.Clone(s.Chunks), slices.Clone(q.Options)
		slices.Sort(want)
		slices.Sort(got)
		if !slices.Equal(got, want) {
			t.Fatalf("options %q changed chunk multiplicity from %q", got, want)
		}
	}
}

func Test08DistractorsDeduplicateAndFallBackToSameBook(t *testing.T) {
	pool := pool08(t)
	word, local := pool.CoreWords[0], pool.CoreWords[1]
	repeated := local
	repeated.WordID = "different-row-same-visible-option"
	pool.UnitWords = []content.Word{word, local, repeated}
	pool.BookWords = append([]content.Word{repeated}, pool.BookWords...)
	for _, tc := range []struct {
		kind, correct, local string
		n                    int
	}{
		{"PK-T2", word.ImagePath, local.ImagePath, 3},
		{"PK-T4", word.English, local.English, 4},
	} {
		q := one08(t, tc.kind, pool)
		choice08(t, q, tc.correct, tc.n)
		if !slices.Contains(q.Options, tc.local) {
			t.Errorf("%s did not exhaust the unit first: %q", tc.kind, q.Options)
		}
	}
	s1, s2 := pool.CoreSentences[0], pool.CoreSentences[1]
	pool.UnitSentences = []content.Sentence{s1, s2, s2}
	pool.BookSentences = append([]content.Sentence{s2}, pool.BookSentences...)
	q := one08(t, "PK-T6", pool)
	choice08(t, q, s1.Chinese, 3)
	if !slices.Contains(q.Options, s2.Chinese) {
		t.Errorf("PK-T6 did not exhaust the unit first: %q", q.Options)
	}
	pool.BookWords = nil
	if _, err := generateQuestions("small", []string{"PK-T4"}, pool); err == nil {
		t.Error("expected an error for fewer than four distinct options")
	}
}

func Test08PairingFindsUnambiguousCompatibleLabels(t *testing.T) {
	pool := pool08(t)
	// Only the last two can go together; the middle row overlaps both.
	pool.CoreWords = []content.Word{
		{WordID: "primary", English: "bird", Chinese: "鸟"},
		{WordID: "overlap", English: "hare", Chinese: "兔"},
		{WordID: "rabbit", English: "rabbit", Chinese: "兔"},
		{WordID: "hare", English: "hare", Chinese: "野兔"},
	}
	q := one08(t, "PK-T5", pool)
	matching08(t, q, map[string]string{"bird": "鸟", "hare": "野兔", "rabbit": "兔"}, "bird")
}

func Test08SparsePairingRejectsUnlearnedCorrectAnswers(t *testing.T) {
	pool := pool08(t)
	// Many words are available from the unit and book, but just two have
	// been learned. Never grade the learner on a third, unstudied word.
	pool.CoreWords = pool.CoreWords[:2]
	for _, kind := range []string{"PK-T3", "PK-T5"} {
		questions, err := generateQuestions("sparse", []string{"PK-T1", kind}, pool)
		if err == nil || questions != nil {
			t.Errorf("%s should fail the whole snapshot, got %d questions, err=%v", kind, len(questions), err)
		}
	}
}

func Test08FollowTemplateAndPrioritizedCoreOrder(t *testing.T) {
	pool := pool08(t)
	pool.CoreWords = []content.Word{pool.UnitWords[2], pool.UnitWords[0]}
	pool.CoreSentences = []content.Sentence{pool.UnitSentences[1], pool.UnitSentences[0]}
	template := []string{"PK-T1", "PK-T6", "PK-T4", "PK-T6", "PK-T2"}
	want := []string{pool.CoreWords[0].WordID, pool.CoreSentences[0].SentenceID, pool.CoreWords[0].WordID,
		pool.CoreSentences[1].SentenceID, pool.CoreWords[1].WordID}
	qs, err := generateQuestions("fixed-session", template, pool)
	if err != nil || len(qs) != len(template) {
		t.Fatalf("got %d questions, err=%v", len(qs), err)
	}
	var ids []string
	for i, q := range qs {
		if q.ItemID != want[i] || q.Type != template[i] {
			t.Errorf("step %d: got %s/%s, want %s/%s", i+1, q.Type, q.ItemID, template[i], want[i])
		}
		ids = append(ids, q.QuestionID)
	}
	distinct08(t, ids, len(qs))
	again, err := generateQuestions("fixed-session", template, pool)
	if err != nil || !reflect.DeepEqual(qs, again) {
		t.Fatal("identical session seed and inputs did not reproduce the snapshot")
	}
}
