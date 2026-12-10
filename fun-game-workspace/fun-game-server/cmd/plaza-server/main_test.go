package main

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"xueba.local/server/internal/content"
)

func TestPlaza01StartupConfiguration(t *testing.T) {
	fixture := filepath.Join("..", "..", content.DefaultPracticeConfig)
	data, err := os.ReadFile(fixture)
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("PLAZA_INTERNAL_TOKEN", "unit-test")
	t.Setenv("PLAZA_WS_ADDR", "127.0.0.1:0")
	t.Setenv("PLAZA_ADMIN_ADDR", "127.0.0.1:0")
	// A cancelled context stops a valid server as soon as it binds both listeners.
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	t.Setenv("FUN_PRACTICE_CONFIG", fixture)
	if err := run(ctx); err != nil {
		t.Fatalf("valid config: %v", err)
	}
	for _, tc := range []struct {
		name   string
		change func(map[string]any)
		field  string
	}{
		{"missing-field", func(p map[string]any) { delete(p, "showNicknames") }, "showNicknames"},
		{"invalid-number", func(p map[string]any) { p["capacity"] = -1 }, "capacity"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var cfg map[string]any
			if err := json.Unmarshal(data, &cfg); err != nil {
				t.Fatal(err)
			}
			tc.change(cfg["plaza"].(map[string]any))
			invalid, err := json.Marshal(cfg)
			if err != nil {
				t.Fatal(err)
			}
			path := filepath.Join(t.TempDir(), "rules.json")
			if err := os.WriteFile(path, invalid, 0600); err != nil {
				t.Fatal(err)
			}
			t.Setenv("FUN_PRACTICE_CONFIG", path)
			if err := run(ctx); err == nil || !strings.Contains(err.Error(), tc.field) {
				t.Fatalf("want %s validation error, got %v", tc.field, err)
			}
		})
	}
	for _, token := range []string{"", " \t\n"} {
		t.Setenv("PLAZA_INTERNAL_TOKEN", token)
		if err := run(ctx); err == nil || !strings.Contains(err.Error(), "PLAZA_INTERNAL_TOKEN") {
			t.Fatalf("expected missing token error, got %v", err)
		}
	}
}
