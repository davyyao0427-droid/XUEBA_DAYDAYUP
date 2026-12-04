package main

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func exampleFile(t *testing.T) []byte {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("..", "..", "config", "content", "example-textbook.json"))
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func runWithFile(t *testing.T, data []byte) (int, error) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "textbook.json")
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	return run(context.Background(), []string{path})
}

func expectInvalid(t *testing.T, data []byte, details ...string) {
	t.Helper()
	version, err := runWithFile(t, data)
	if version != 0 || err == nil || !strings.HasPrefix(err.Error(), "invalid textbook:") {
		t.Fatalf("expected validation refusal before database access, got version %d, err %v", version, err)
	}
	for _, detail := range details {
		if !strings.Contains(err.Error(), detail) {
			t.Errorf("error %q does not identify %q", err, detail)
		}
	}
}

type jsonObject = map[string]any

func entry(object jsonObject, array string, index int) jsonObject {
	return object[array].([]any)[index].(jsonObject)
}

func editExample(t *testing.T, edit func(book jsonObject)) []byte {
	t.Helper()
	var book jsonObject
	if err := json.Unmarshal(exampleFile(t), &book); err != nil {
		t.Fatal(err)
	}
	edit(book)
	data, err := json.Marshal(book)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func Test06ImportRejectsInvalidContent(t *testing.T) {
	t.Setenv("FUN_PG_DSN", "")
	for _, tc := range []struct {
		name, section, detail string
		edit                  func(row, book jsonObject)
	}{
		{"missing_word_image", "words", "imagePath", func(row, _ jsonObject) { delete(row, "imagePath") }},
		{"missing_word_audio", "words", "audioPath", func(row, _ jsonObject) { delete(row, "audioPath") }},
		{"nineteen_steps", "planDays", "template must contain exactly 20", func(row, _ jsonObject) {
			row["template"] = row["template"].([]any)[:19]
		}},
		{"unknown_question_type", "planDays", "template[19]: unknown", func(row, _ jsonObject) {
			row["template"].([]any)[19] = "PK-T8"
		}},
		{"blank_word_chinese", "words", "chinese", func(row, _ jsonObject) { row["chinese"] = " \t" }},
		{"missing_sentence_chinese", "sentences", "chinese", func(row, _ jsonObject) { delete(row, "chinese") }},
		{"missing_sentence_audio", "sentences", "audioPath", func(row, _ jsonObject) { delete(row, "audioPath") }},
		{"empty_chunks", "sentences", "chunks", func(row, _ jsonObject) { row["chunks"] = []string{} }},
		{"empty_core_words", "planDays", "coreWordIds", func(row, _ jsonObject) { row["coreWordIds"] = []string{} }},
		{"empty_core_sentences", "planDays", "coreSentenceIds", func(row, _ jsonObject) { row["coreSentenceIds"] = []string{} }},
		{"cross_unit_word", "planDays", "coreWordIds", func(row, book jsonObject) {
			row["coreWordIds"].([]any)[0] = entry(entry(book, "units", 1), "words", 0)["wordId"]
		}},
		{"cross_unit_sentence", "planDays", "coreSentenceIds", func(row, book jsonObject) {
			row["coreSentenceIds"].([]any)[0] = entry(entry(book, "units", 1), "sentences", 0)["sentenceId"]
		}},
		{"duplicate_word_id", "words", "wordId", func(row, book jsonObject) {
			row["wordId"] = entry(entry(book, "units", 0), "words", 1)["wordId"]
		}},
		{"unsupported_level_type", "vocabLevels", "mix", func(row, _ jsonObject) {
			row["mix"] = jsonObject{"PK-T2": 10, "PK-T3": 10, "PK-T5": 10}
		}},
		{"short_level", "vocabLevels", "mix", func(row, _ jsonObject) {
			row["mix"] = jsonObject{"PK-T2": 10, "PK-T4": 10, "PK-T5": 9}
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			data := editExample(t, func(book jsonObject) {
				tc.edit(entry(entry(book, "units", 0), tc.section, 0), book)
			})
			expectInvalid(t, data, "units[0]", tc.section, tc.detail)
		})
	}
}

func Test06ImportRejectsMalformedJSON(t *testing.T) {
	t.Setenv("FUN_PG_DSN", "")
	data := bytes.TrimSpace(exampleFile(t))
	for _, tc := range []struct {
		name, detail string
		data         []byte
	}{
		{"unknown_field", "unknown field", append([]byte(`{"unlisted":1,`), data[1:]...)},
		{"duplicate_key", "duplicate key", append([]byte(`{"name":"duplicate",`), data[1:]...)},
		{"trailing_json", "JSON", append(data, []byte(" {}")...)},
	} {
		t.Run(tc.name, func(t *testing.T) { expectInvalid(t, tc.data, tc.detail) })
	}
}

func Test06OptionalPhraseAndClosedBookPassFileValidation(t *testing.T) {
	t.Setenv("FUN_PG_DSN", "")
	data := editExample(t, func(book jsonObject) {
		book["open"] = false
		word := entry(entry(book, "units", 0), "words", 0)
		delete(word, "phrase")
		delete(word, "phraseChinese")
	})
	// A valid file reaches the CLI's explicit database configuration check.
	if _, err := runWithFile(t, data); err == nil || !strings.Contains(err.Error(), "set FUN_PG_DSN") {
		t.Fatalf("expected missing database configuration after file validation, got %v", err)
	}
}

func Test08ImportRejectsAmbiguousOnboardingAndPhraseData(t *testing.T) {
	t.Setenv("FUN_PG_DSN", "")
	for _, tc := range []struct {
		name, detail string
		edit         func(first, second jsonObject)
	}{
		{"short_group", "three words", func(u, _ jsonObject) {
			u["onboardingWords"] = jsonObject{"4": []string{"park-hill", "park-boat"}}
		}},
		{"duplicate_word", "distinct ID", func(u, _ jsonObject) {
			u["onboardingWords"] = jsonObject{"4": []string{"park-hill", "park-boat", "park-hill"}}
		}},
		{"word_from_other_unit", "from this unit", func(u, _ jsonObject) {
			u["onboardingWords"] = jsonObject{"4": []string{"park-hill", "park-boat", "kitchen-bowl"}}
		}},
		{"duplicate_grade_across_units", "once per book", func(_, u jsonObject) {
			u["onboardingWords"] = jsonObject{"4": []string{"kitchen-bowl", "kitchen-plate", "kitchen-cup"}}
		}},
		{"noncanonical_grade", "integer keys", func(u, _ jsonObject) {
			u["onboardingWords"].(jsonObject)["04"] = []string{"park-pond", "park-bike", "park-hill"}
		}},
		{"missing_phrase", "phraseChinese requires a phrase", func(u, _ jsonObject) {
			delete(entry(u, "words", 0), "phrase")
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			data := editExample(t, func(b jsonObject) { tc.edit(entry(b, "units", 0), entry(b, "units", 1)) })
			expectInvalid(t, data, tc.detail)
		})
	}
}
