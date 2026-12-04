package content

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"reflect"
	"unicode/utf8"
)

// Textbook is one complete content file. Unit, day and level numbers are the
// one-based positions in their arrays. Entity IDs remain stable across edits.
type Textbook struct {
	BookID    string `json:"bookId"`
	Name      string `json:"name"`
	Grade     int    `json:"grade"`
	Semester  string `json:"semester"`
	CoverPath string `json:"coverPath"`
	Open      bool   `json:"open"`
	Units     []Unit `json:"units"`
}

type Unit struct {
	UnitID          string           `json:"unitId"`
	Name            string           `json:"name"`
	OnboardingWords map[int][]string `json:"onboardingWords,omitempty"`
	Words           []Word           `json:"words"`
	Sentences       []Sentence       `json:"sentences"`
	PlanDays        []PlanDay        `json:"planDays"`
	VocabLevels     []VocabLevel     `json:"vocabLevels"`
}

type Word struct {
	WordID        string `json:"wordId"`
	English       string `json:"english"`
	Chinese       string `json:"chinese"`
	Phonetic      string `json:"phonetic"`
	ImagePath     string `json:"imagePath"`
	AudioPath     string `json:"audioPath"`
	Phrase        string `json:"phrase,omitempty"`
	PhraseChinese string `json:"phraseChinese,omitempty"`
}

type Sentence struct {
	SentenceID string   `json:"sentenceId"`
	English    string   `json:"english"`
	Chinese    string   `json:"chinese"`
	AudioPath  string   `json:"audioPath"`
	Chunks     []string `json:"chunks"`
}

type PlanDay struct {
	CoreWordIDs     []string `json:"coreWordIds"`
	CoreSentenceIDs []string `json:"coreSentenceIds"`
	Template        []string `json:"template"`
}

type VocabLevel struct {
	Mix map[string]int `json:"mix"` // Number of questions of each vocabulary type.
}

// DecodeTextbook reads and validates the complete file before publication.
func DecodeTextbook(r io.Reader) (Textbook, error) {
	data, err := io.ReadAll(r)
	if err != nil {
		return Textbook{}, fmt.Errorf("read textbook: %w", err)
	}
	if !utf8.Valid(data) {
		return Textbook{}, fmt.Errorf("textbook must use UTF-8")
	}
	var book Textbook
	if err := json.Unmarshal(data, &book); err != nil {
		return Textbook{}, fmt.Errorf("invalid textbook JSON: %w", err)
	}
	// Enforce exact field names, required members (including open=false) and
	// unique keys with the same schema checker as the versioned rules file.
	d := json.NewDecoder(bytes.NewReader(data))
	d.UseNumber()
	if err := checkFields(d, reflect.TypeOf(book), "textbook"); err != nil {
		return Textbook{}, err
	}
	if err := book.Validate(); err != nil {
		return Textbook{}, err
	}
	return book, nil
}
