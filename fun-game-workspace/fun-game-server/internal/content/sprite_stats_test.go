package content

import (
	"encoding/json"
	"maps"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Synthetic stat names exercise the configurable table without assigning
// placeholder values or names to the shipped cards.
func statTable05() map[string]map[string]float64 {
	return map[string]map[string]float64{
		"R":   {"a": 2, "b": 4, "c": 6, "d": 8},
		"SR":  {"a": 4, "b": 8, "c": 12, "d": 16},
		"SSR": {"a": 6, "b": 12, "c": 18, "d": 24},
	}
}

func Test05ConfigurableSpriteDetails(t *testing.T) {
	cfg := task03ValidationFixture(t)
	for _, card := range cfg.Cards {
		if strings.TrimSpace(card.SkillName) == "" {
			t.Errorf("shipped species %d is missing its skill name", card.No)
		}
	}
	tier := cfg.Tiers["free"]
	tier.BaseStats = nil
	if stats := tier.DisplayStats("R", 1); stats != nil {
		t.Fatalf("missing stat table: got %v", stats)
	}
	// Existing releases omitted skillName. Combine that shape with an
	// operator-supplied table, and read it through the normal config loader.
	for i := range cfg.Cards {
		cfg.Cards[i].SkillName = ""
	}
	tier.BaseStats = statTable05()
	tier.LevelMultiplierStep = 0.5
	tier.LevelXP = []int{100}
	cfg.Tiers["free"] = tier
	data, err := json.Marshal(cfg)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "rules.json")
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	store, err := OpenConfig(path)
	if err != nil {
		t.Fatal(err)
	}
	tier = store.Snapshot().Tiers["free"]
	if got := tier.DisplayStats("R", 1); !maps.Equal(got, statTable05()["R"]) {
		t.Fatalf("level-one R stats = %v", got)
	}
	// A level earned before a shorter curve was loaded uses its live cap.
	if got := tier.DisplayStats("SSR", 10); !maps.Equal(got, map[string]float64{"a": 9, "b": 18, "c": 27, "d": 36}) {
		t.Fatalf("level above the new cap: %v", got)
	}
}

func Test05RejectInvalidBaseStats(t *testing.T) {
	for _, tc := range []struct {
		name   string
		change func(map[string]map[string]float64)
	}{
		{"missing_rarity", func(s map[string]map[string]float64) { delete(s, "SR") }},
		{"missing_stat", func(s map[string]map[string]float64) { delete(s["R"], "a") }},
		{"different_stat_names", func(s map[string]map[string]float64) { delete(s["SR"], "a"); s["SR"]["e"] = 4 }},
		{"blank_stat_name", func(s map[string]map[string]float64) { delete(s["R"], "a"); s["R"][" "] = 4 }},
		{"nonpositive", func(s map[string]map[string]float64) { s["SSR"]["c"] = 0 }},
		{"nonfinite", func(s map[string]map[string]float64) { s["SSR"]["c"] = math.NaN() }},
		{"scaled_overflow", func(s map[string]map[string]float64) { s["SSR"]["c"] = math.MaxFloat64 }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			tier := Tier{BaseStats: statTable05(), LevelXP: []int{100}, LevelMultiplierStep: 1}
			tc.change(tier.BaseStats)
			if err := tier.validateBaseStats(); err == nil {
				t.Fatal("invalid baseStats accepted")
			}
		})
	}
}
