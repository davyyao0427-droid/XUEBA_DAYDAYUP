package content

import "testing"

func Test06SentenceChunksPreserveWordSpelling(t *testing.T) {
	for _, tc := range []struct {
		name    string
		english string
		chunks  []string
		valid   bool
	}{
		{"missing apostrophe", "I can't swim.", []string{"I can", "t swim."}, false},
		{"invented apostrophe", "We can tap.", []string{"We", "can'tap."}, false},
		{"curly apostrophe split", "I can’t swim.", []string{"I can", "t swim."}, false},
		{"hyphen split", "A well-known song.", []string{"A well", "known song."}, false},
		{"curly apostrophe intact", "I can’t swim.", []string{"I", "can’t swim"}, true},
		{"terminal punctuation separate", "It's a well-known song.", []string{"It's", "a well-known song", "."}, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := Sentence{SentenceID: "example", English: tc.english, Chinese: "示例", AudioPath: "example.mp3", Chunks: tc.chunks}
			if err := s.validate(); (err == nil) != tc.valid {
				t.Errorf("English %q, chunks %q: error = %v, want valid = %t", s.English, s.Chunks, err, tc.valid)
			}
		})
	}
}
