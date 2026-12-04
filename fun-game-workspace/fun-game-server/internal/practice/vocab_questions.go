package practice

import (
	"context"
	"crypto/sha256"
	"fmt"
	"maps"
	"math/rand/v2"
	"slices"
	"strconv"

	"github.com/jackc/pgx/v5"

	"xueba.local/server/internal/content"
)

func generateVocabLevel(ctx context.Context, tx pgx.Tx, book content.TextbookCard, unitID string, levelNo int, sessionID string) ([]Question, error) {
	var level content.VocabLevel
	err := tx.QueryRow(ctx, `SELECT mix FROM fp.fp_vocab_level WHERE version=$1 AND unit_id=$2 AND level_no=$3`,
		book.Version, unitID, levelNo).Scan(&level.Mix)
	if err != nil {
		return nil, err
	}
	pool := questionPool{UnitID: unitID}
	if err := loadBookWordChoices(ctx, tx, book, &pool); err != nil {
		return nil, err
	}
	return vocabLevelQuestions(sessionID, publishedVocabLevel(level), pool)
}

var vocabTypes = [...]string{"PK-T2", "PK-T4", "PK-T5"}

// Before task 12, a mix totalling 30 could omit a type. Keep the published
// counts as close as possible, moving one question per missing type.
func publishedVocabLevel(level content.VocabLevel) content.VocabLevel {
	if len(level.Mix) >= len(vocabTypes) {
		return level
	}
	total := 0
	for _, kind := range vocabTypes {
		n, ok := level.Mix[kind]
		if ok && (n <= 0 || n > content.QuestionsPerLevel) {
			return level
		}
		total += n
	}
	if total != content.QuestionsPerLevel {
		return level
	}
	level.Mix = maps.Clone(level.Mix)
	for _, kind := range vocabTypes {
		if level.Mix[kind] != 0 {
			continue
		}
		donor := vocabTypes[0]
		for _, other := range vocabTypes {
			if level.Mix[other] > level.Mix[donor] {
				donor = other
			}
		}
		level.Mix[donor]--
		level.Mix[kind] = 1
	}
	return level
}

func vocabLevelQuestions(sessionID string, level content.VocabLevel, pool questionPool) ([]Question, error) {
	if err := level.Validate(len(pool.UnitWords)); err != nil {
		return nil, err
	}
	rng := rand.New(rand.NewChaCha8(sha256.Sum256([]byte("vocab:" + sessionID))))
	var template []string
	for _, kind := range vocabTypes {
		for range level.Mix[kind] {
			template = append(template, kind)
		}
	}
	rng.Shuffle(len(template), func(i, j int) { template[i], template[j] = template[j], template[i] })
	if len(pool.UnitWords) <= len(template) {
		// Give each word its own primary slot whenever the labels allow it.
		pool.CoreWords = slices.Clone(pool.UnitWords)
		rng.Shuffle(len(pool.CoreWords), func(i, j int) { pool.CoreWords[i], pool.CoreWords[j] = pool.CoreWords[j], pool.CoreWords[i] })
		if qs, err := generateQuestions(sessionID, template, pool); err == nil {
			return qs, nil
		}
	}
	// Larger units need the two additional graded targets on matching
	// steps. Small units with homonyms may need particular words to be
	// reserved for choice steps. Choose compatible triples first.
	var questions []Question
	tested := make(map[string]bool)
	for range level.Mix["PK-T5"] {
		triple := vocabTriple(pool.UnitWords, tested)
		if len(triple) == 0 {
			return nil, fmt.Errorf("unit needs three distinct English/Chinese pairs")
		}
		q := Question{Type: "PK-T5", Word: &triple[0], ItemID: triple[0].WordID}
		if err := q.buildPairs(rng, triple); err != nil {
			return nil, err
		}
		questions = append(questions, q)
		for _, w := range triple {
			tested[w.WordID] = true
		}
	}
	rest, err := vocabChoiceQuestions(rng, pool, level.Mix, tested)
	if err != nil {
		return nil, err
	}
	questions = append(questions, rest...)
	rng.Shuffle(len(questions), func(i, j int) { questions[i], questions[j] = questions[j], questions[i] })
	for i := range questions {
		questions[i].QuestionID = sessionID + "-" + strconv.Itoa(i+1)
	}
	return questions, nil
}

// Shared artwork or wording may leave a word eligible for only one choice
// type. Reserve those slots first, then distribute words eligible for both.
func vocabChoiceQuestions(rng *rand.Rand, pool questionPool, mix map[string]int, tested map[string]bool) ([]Question, error) {
	var eligible [2][]Question
	var required [2][]Question
	var flexible [][2]Question
	for i := range pool.UnitWords {
		w := &pool.UnitWords[i]
		var options [2]Question
		for j, kind := range vocabTypes[:2] {
			q := Question{Type: kind, Word: w, ItemID: w.WordID}
			if err := q.buildWord(rng, pool); err == nil {
				options[j] = q
				eligible[j] = append(eligible[j], q)
			}
		}
		if tested[w.WordID] {
			continue
		}
		switch {
		case options[0].Word != nil && options[1].Word != nil:
			flexible = append(flexible, options)
		case options[0].Word != nil:
			required[0] = append(required[0], options[0])
		case options[1].Word != nil:
			required[1] = append(required[1], options[1])
		default:
			return nil, fmt.Errorf("word %s has no usable choice question", w.WordID)
		}
	}

	var result []Question
	for j, kind := range vocabTypes[:2] {
		slots := mix[kind] - len(required[j])
		if slots < 0 {
			return nil, fmt.Errorf("too few %s steps for words requiring that type", kind)
		}
		result = append(result, required[j]...)
		used := min(slots, len(flexible))
		for _, options := range flexible[:used] {
			result = append(result, options[j])
		}
		flexible = flexible[used:]
		for n := range slots - used {
			if len(eligible[j]) == 0 {
				return nil, fmt.Errorf("no usable word for %s", kind)
			}
			result = append(result, eligible[j][n%len(eligible[j])])
		}
	}
	if len(flexible) != 0 {
		return nil, fmt.Errorf("too few choice questions for all remaining words")
	}
	return result, nil
}

// Plan coverage independently of the session seed. Prefer triples with the
// most new targets, then the most frequent outstanding labels: only one word
// with any given label fits in a matching step. Previously tested words can
// fill the other positions when the remaining words share labels.
func vocabTriple(words []content.Word, tested map[string]bool) []content.Word {
	labels := make([]wordPair, len(words))
	weight := make([]int, len(words))
	for i, w := range words {
		labels[i] = wordPair{w.English, w.Chinese}
		if tested[w.WordID] {
			continue
		}
		weight[i] = 6*len(words) + 1
		for _, other := range words {
			if !tested[other.WordID] {
				if sameText(w.English, other.English) {
					weight[i]++
				}
				if sameText(w.Chinese, other.Chinese) {
					weight[i]++
				}
			}
		}
	}
	best := -1
	var indices [3]int
	for a := 0; a < len(words)-2; a++ {
		for b := a + 1; b < len(words)-1; b++ {
			if !labels[a].distinct(labels[b]) {
				continue
			}
			for c := b + 1; c < len(words); c++ {
				score := weight[a] + weight[b] + weight[c]
				if score > best && labels[a].distinct(labels[c]) && labels[b].distinct(labels[c]) {
					best, indices = score, [3]int{a, b, c}
				}
			}
		}
	}
	if best < 0 {
		return nil
	}
	return []content.Word{words[indices[0]], words[indices[1]], words[indices[2]]}
}
