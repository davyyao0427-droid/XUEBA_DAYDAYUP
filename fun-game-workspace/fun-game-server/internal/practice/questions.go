package practice

import (
	"crypto/sha256"
	"fmt"
	"math/rand/v2"
	"slices"
	"strconv"
	"strings"

	"xueba.local/server/internal/content"
)

type questionPool struct {
	UnitID        string
	DayNo         int
	CoreWords     []content.Word
	CoreSentences []content.Sentence
	UnitWords     []content.Word
	UnitSentences []content.Sentence
	BookWords     []content.Word
	BookSentences []content.Sentence
}

type flipCard struct {
	ImagePath string `json:"imagePath,omitempty"`
	English   string `json:"english"`
	Chinese   string `json:"chinese,omitempty"`
}

// Word or Sentence supplies the cue, media and offline feedback. For matching,
// Answer[i] is the option paired with Left[i]. For sorting, Answer lists the
// original chunks in order (including any repetitions). A flip has no answer.
type Question struct {
	QuestionID string            `json:"questionId"`
	Type       string            `json:"type"`
	ItemID     string            `json:"itemId"`
	Word       *content.Word     `json:"word,omitempty"`
	Sentence   *content.Sentence `json:"sentence,omitempty"`
	Cards      []flipCard        `json:"cards,omitempty"`
	Left       []string          `json:"left,omitempty"`
	Options    []string          `json:"options,omitempty"`
	Answer     []string          `json:"answer,omitempty"`
}

func generateQuestions(sessionID string, template []string, pool questionPool) ([]Question, error) {
	rng := rand.New(rand.NewChaCha8(sha256.Sum256([]byte(sessionID))))
	questions := make([]Question, 0, len(template))
	flipNo, wordNo, sentenceNo := 0, 0, 0
	for i, kind := range template {
		q := Question{QuestionID: sessionID + "-" + strconv.Itoa(i+1), Type: kind}
		var err error
		switch kind {
		case "PK-T1", "PK-T2", "PK-T3", "PK-T4", "PK-T5":
			if len(pool.CoreWords) == 0 {
				return nil, fmt.Errorf("step %d needs a core word", i+1)
			}
			// Reviewing a flip is ungraded. Reserve the first graded word
			// opportunity for the highest-priority learned mistake as well.
			if kind == "PK-T1" {
				q.Word = &pool.CoreWords[flipNo%len(pool.CoreWords)]
				flipNo++
			} else {
				q.Word = &pool.CoreWords[wordNo%len(pool.CoreWords)]
				wordNo++
			}
			q.ItemID = q.Word.WordID
			err = q.buildWord(rng, pool)
		case "PK-T6", "PK-T7":
			if len(pool.CoreSentences) == 0 {
				return nil, fmt.Errorf("step %d needs a core sentence", i+1)
			}
			q.Sentence = &pool.CoreSentences[sentenceNo%len(pool.CoreSentences)]
			q.ItemID = q.Sentence.SentenceID
			sentenceNo++
			err = q.buildSentence(rng, pool)
		default:
			return nil, fmt.Errorf("step %d has unknown question type %q", i+1, kind)
		}
		if err != nil {
			return nil, fmt.Errorf("step %d (%s): %w", i+1, kind, err)
		}
		questions = append(questions, q)
	}
	return questions, nil
}

func (q *Question) buildWord(rng *rand.Rand, pool questionPool) error {
	word := q.Word
	switch q.Type {
	case "PK-T1":
		third := flipCard{English: word.Phrase, Chinese: word.PhraseChinese}
		if third.English == "" {
			third = flipCard{English: word.English, Chinese: word.Chinese}
		}
		q.Cards = []flipCard{
			{ImagePath: word.ImagePath, English: word.English},
			{English: word.English, Chinese: word.Chinese},
			third,
		}
	case "PK-T2":
		q.Answer = []string{word.ImagePath}
		options, err := selectOptions(rng, word.ImagePath, 3, pool.UnitWords, pool.BookWords, func(other content.Word) string {
			if other.AudioPath == word.AudioPath || sameText(other.English, word.English) {
				return ""
			}
			return other.ImagePath
		})
		q.Options = options
		return err
	case "PK-T4":
		q.Answer = []string{word.English}
		options, err := selectOptions(rng, word.English, 4, pool.UnitWords, pool.BookWords, func(other content.Word) string {
			if other.ImagePath == word.ImagePath {
				return ""
			}
			return other.English
		})
		q.Options = options
		return err
	case "PK-T3", "PK-T5":
		return q.buildPairs(rng, pool.CoreWords)
	}
	return nil
}

func (q *Question) buildSentence(rng *rand.Rand, pool questionPool) error {
	sentence := q.Sentence
	if q.Type == "PK-T7" {
		q.Answer = slices.Clone(sentence.Chunks)
		q.Options = shuffledValues(rng, q.Answer)
		return nil
	}
	q.Answer = []string{sentence.Chinese}
	options, err := selectOptions(rng, sentence.Chinese, 3, pool.UnitSentences, pool.BookSentences, func(other content.Sentence) string {
		if sameText(other.English, sentence.English) {
			return ""
		}
		return other.Chinese
	})
	q.Options = options
	return err
}

func sameText(a, b string) bool {
	return strings.EqualFold(strings.TrimSpace(a), strings.TrimSpace(b))
}

// K43: exhaust usable local distractors before consulting the rest of the book.
// Uniqueness is measured by what the learner sees, not by the content row ID.
func selectOptions[T any](rng *rand.Rand, answer string, count int, unit, book []T, display func(T) string) ([]string, error) {
	options := []string{answer}
	for _, source := range [][]T{unit, book} {
		for _, i := range rng.Perm(len(source)) {
			value := display(source[i])
			if value == "" || slices.ContainsFunc(options, func(s string) bool { return sameText(s, value) }) {
				continue
			}
			options = append(options, value)
			if len(options) == count {
				rng.Shuffle(count, func(i, j int) { options[i], options[j] = options[j], options[i] })
				return options, nil
			}
		}
	}
	return nil, fmt.Errorf("need %d distinct options, found %d", count, len(options))
}

type wordPair struct{ left, right string }

func (p wordPair) distinct(other wordPair) bool {
	return !sameText(p.left, other.left) && !sameText(p.right, other.right)
}

func (q *Question) buildPairs(rng *rand.Rand, core []content.Word) error {
	pair := func(w content.Word) wordPair {
		if q.Type == "PK-T3" {
			return wordPair{w.ImagePath, w.English}
		}
		return wordPair{w.English, w.Chinese}
	}
	// All three pairs have correct answers. Sampling outside the eligible
	// plan days would introduce unlearned targets into the graded exercise.
	first := pair(*q.Word)
	var candidates []wordPair
	for _, n := range rng.Perm(len(core)) {
		next := pair(core[n])
		if !first.distinct(next) {
			continue
		}
		match := slices.IndexFunc(candidates, next.distinct)
		if match < 0 {
			if !slices.Contains(candidates, next) {
				candidates = append(candidates, next)
			}
			continue
		}
		pairs := []wordPair{first, candidates[match], next}
		for _, i := range rng.Perm(len(pairs)) {
			q.Left = append(q.Left, pairs[i].left)
			q.Answer = append(q.Answer, pairs[i].right)
		}
		q.Options = shuffledValues(rng, q.Answer)
		return nil
	}
	return fmt.Errorf("need three core words with distinct matching labels")
}

// Avoid presenting the complete solution in order when a different ordering
// is possible. Identical chunks are interchangeable and retain multiplicity.
func shuffledValues(rng *rand.Rand, ordered []string) []string {
	out := slices.Clone(ordered)
	rng.Shuffle(len(out), func(i, j int) { out[i], out[j] = out[j], out[i] })
	if slices.Equal(out, ordered) {
		for i := 1; i < len(out); i++ {
			if out[0] != out[i] {
				out[0], out[i] = out[i], out[0]
				break
			}
		}
	}
	return out
}
