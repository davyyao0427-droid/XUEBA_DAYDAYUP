package id_test

import (
	"encoding/hex"
	"strings"
	"testing"

	"xueba.local/server/internal/platform/id"
)

func Test01RandomID128BitHex(t *testing.T) {
	seen := make(map[string]bool)
	for i := 0; i < 128; i++ {
		got, err := id.New()
		if err != nil {
			t.Fatal(err)
		}
		b, err := hex.DecodeString(got)
		if err != nil || len(b) != 16 || got != strings.ToLower(got) {
			t.Fatalf("invalid 128-bit lowercase hexadecimal ID: %q", got)
		}
		if seen[got] {
			t.Fatalf("repeated ID: %q", got)
		}
		seen[got] = true
	}
}
