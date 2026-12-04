package content

import (
	"fmt"
	"regexp"
	"slices"
	"strings"
)

const (
	DaysPerUnit       = 5
	stepsPerDay       = 20
	LevelsPerUnit     = 5
	QuestionsPerLevel = 30
)

type textField struct{ name, value string }

func requireText(fields ...textField) error {
	for _, f := range fields {
		if strings.TrimSpace(f.value) == "" || strings.ContainsRune(f.value, '\x00') {
			return fmt.Errorf("%s must contain nonblank text without NUL", f.name)
		}
	}
	return nil
}

func (b Textbook) Validate() error {
	if err := requireText(textField{"bookId", b.BookID}, textField{"name", b.Name},
		textField{"semester", b.Semester}, textField{"coverPath", b.CoverPath}); err != nil {
		return err
	}
	if b.Grade < 1 {
		return fmt.Errorf("grade must be positive")
	}
	if len(b.Units) < 2 {
		return fmt.Errorf("units must include at least two units")
	}
	onboardingGrades := make(map[int]bool)
	unitIDs := make(map[string]bool)
	wordUnits := make(map[string]int)
	sentenceUnits := make(map[string]int)
	for i, unit := range b.Units {
		if unitIDs[unit.UnitID] {
			return fmt.Errorf("units[%d].unitId repeats a unit ID", i)
		}
		unitIDs[unit.UnitID] = true
		if err := unit.validate(i+1, wordUnits, sentenceUnits); err != nil {
			return fmt.Errorf("units[%d]: %w", i, err)
		}
		for grade, ids := range unit.OnboardingWords {
			if grade < 1 || onboardingGrades[grade] || len(ids) != 3 {
				return fmt.Errorf("units[%d].onboardingWords: each grade must be positive, occur once per book and reference three words", i)
			}
			if err := coreReferences(ids, i+1, wordUnits); err != nil {
				return fmt.Errorf("units[%d].onboardingWords[%d]: %w", i, grade, err)
			}
			onboardingGrades[grade] = true
		}
	}
	return nil
}

func (u Unit) validate(number int, wordUnits, sentenceUnits map[string]int) error {
	if err := requireText(textField{"unitId", u.UnitID}, textField{"name", u.Name}); err != nil {
		return err
	}
	if len(u.Words) == 0 || len(u.Sentences) == 0 {
		return fmt.Errorf("words and sentences must both be nonempty")
	}
	for i, w := range u.Words {
		if err := w.validate(); err != nil {
			return fmt.Errorf("words[%d]: %w", i, err)
		}
		if wordUnits[w.WordID] != 0 {
			return fmt.Errorf("words[%d].wordId repeats a word ID", i)
		}
		wordUnits[w.WordID] = number
	}
	for i, s := range u.Sentences {
		if err := s.validate(); err != nil {
			return fmt.Errorf("sentences[%d]: %w", i, err)
		}
		if sentenceUnits[s.SentenceID] != 0 {
			return fmt.Errorf("sentences[%d].sentenceId repeats a sentence ID", i)
		}
		sentenceUnits[s.SentenceID] = number
	}
	if len(u.PlanDays) != DaysPerUnit || len(u.VocabLevels) != LevelsPerUnit {
		return fmt.Errorf("unit requires %d planDays and %d vocabLevels", DaysPerUnit, LevelsPerUnit)
	}
	for i, day := range u.PlanDays {
		if err := day.validate(number, wordUnits, sentenceUnits); err != nil {
			return fmt.Errorf("planDays[%d]: %w", i, err)
		}
	}
	for i, level := range u.VocabLevels {
		if err := level.Validate(len(u.Words)); err != nil {
			return fmt.Errorf("vocabLevels[%d]: %w", i, err)
		}
	}
	return nil
}

func (w Word) validate() error {
	if w.PhraseChinese != "" {
		if w.Phrase == "" {
			return fmt.Errorf("phraseChinese requires a phrase")
		}
		if err := requireText(textField{"phraseChinese", w.PhraseChinese}); err != nil {
			return err
		}
	}
	if w.Phrase != "" {
		if err := requireText(textField{"phrase", w.Phrase}); err != nil {
			return err
		}
	}
	return requireText(textField{"wordId", w.WordID}, textField{"english", w.English},
		textField{"chinese", w.Chinese}, textField{"phonetic", w.Phonetic},
		textField{"imagePath", w.ImagePath}, textField{"audioPath", w.AudioPath})
}

// Keep in-word apostrophes and hyphens (including Unicode hyphen and
// nonbreaking hyphen) while allowing sentence punctuation in a separate chunk.
var sentenceWord = regexp.MustCompile(`[\pL\pM\pN]+(['’\x{2010}\x{2011}-][\pL\pM\pN]+)*`)

func (s Sentence) validate() error {
	if err := requireText(textField{"sentenceId", s.SentenceID}, textField{"english", s.English},
		textField{"chinese", s.Chinese}, textField{"audioPath", s.AudioPath}); err != nil {
		return err
	}
	if len(s.Chunks) == 0 {
		return fmt.Errorf("chunks must be nonempty")
	}
	for i, chunk := range s.Chunks {
		if err := requireText(textField{"chunk", chunk}); err != nil {
			return fmt.Errorf("chunks[%d]: %w", i, err)
		}
	}
	words := sentenceWord.FindAllString(s.English, -1)
	fromChunks := sentenceWord.FindAllString(strings.Join(s.Chunks, " "), -1)
	if len(words) == 0 || !slices.Equal(words, fromChunks) {
		return fmt.Errorf("chunks must reconstruct the English sentence in order")
	}
	return nil
}

func (d PlanDay) validate(unit int, wordUnits, sentenceUnits map[string]int) error {
	if err := coreReferences(d.CoreWordIDs, unit, wordUnits); err != nil {
		return fmt.Errorf("coreWordIds: %w", err)
	}
	if err := coreReferences(d.CoreSentenceIDs, unit, sentenceUnits); err != nil {
		return fmt.Errorf("coreSentenceIds: %w", err)
	}
	if len(d.Template) != stepsPerDay {
		return fmt.Errorf("template must contain exactly %d steps", stepsPerDay)
	}
	for i, kind := range d.Template {
		switch kind {
		case "PK-T1", "PK-T2", "PK-T3", "PK-T4", "PK-T5", "PK-T6", "PK-T7":
		default:
			return fmt.Errorf("template[%d]: unknown question type", i)
		}
	}
	return nil
}

func coreReferences(ids []string, unit int, owners map[string]int) error {
	if len(ids) == 0 {
		return fmt.Errorf("must include at least one ID")
	}
	seen := make(map[string]bool, len(ids))
	for i, id := range ids {
		if owners[id] != unit || seen[id] {
			return fmt.Errorf("entry %d must be a distinct ID from this unit", i)
		}
		seen[id] = true
	}
	return nil
}

// Validate checks the published counts and the number of graded word targets.
func (l VocabLevel) Validate(wordCount int) error {
	total := 0
	for kind, count := range l.Mix {
		switch kind {
		case "PK-T2", "PK-T4", "PK-T5":
		default:
			return fmt.Errorf("mix contains an unknown vocabulary question type")
		}
		if count <= 0 || count > QuestionsPerLevel {
			return fmt.Errorf("mix counts must be between 1 and %d", QuestionsPerLevel)
		}
		total += count
	}
	if len(l.Mix) != 3 {
		return fmt.Errorf("mix must include PK-T2, PK-T4 and PK-T5")
	}
	if total != QuestionsPerLevel {
		return fmt.Errorf("mix must total %d questions", QuestionsPerLevel)
	}
	// A matching question grades three words, each choice question one.
	capacity := QuestionsPerLevel + 2*l.Mix["PK-T5"]
	if wordCount < 3 || wordCount > capacity {
		return fmt.Errorf("mix requires at least three unit words and covers at most %d; got %d", capacity, wordCount)
	}
	return nil
}
