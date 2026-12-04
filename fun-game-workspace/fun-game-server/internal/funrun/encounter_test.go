package funrun

import (
	"math"
	"slices"
	"strconv"
	"testing"

	"xueba.local/server/internal/content"
)

func task13Config(t *testing.T) *content.Config {
	t.Helper()
	store, err := content.OpenConfig("../../config/gameplay/practice.v1.json")
	if err != nil {
		t.Fatal(err)
	}
	return store.Snapshot()
}

func TestTask13FixedSeedReproducesEncounters(t *testing.T) {
	cfg := task13Config(t)
	const seed = "9af441644b72ac42e248591824e01871"
	first := generateEncounters(seed, cfg, true)
	for i := range 16 {
		generateEncounters(strconv.Itoa(i), cfg, false)
	}
	replayed := generateEncounters(seed, task13Config(t), true)
	if !slices.Equal(first, replayed) {
		t.Fatalf("same seed and rules produced %v, then %v", first, replayed)
	}
	regular := generateEncounters(seed, cfg, false)
	if len(first) != 3 || len(regular) != 3 {
		t.Fatalf("first and regular runs have %d and %d slots, want 3 each", len(first), len(regular))
	}
	for i, e := range first {
		if e.Guaranteed != (i == 0) || regular[i].Guaranteed {
			t.Errorf("slot %d guarantee: first=%t regular=%t", i, e.Guaranteed, regular[i].Guaranteed)
		}
		e.Guaranteed = false
		if e != regular[i] {
			t.Errorf("first-run flag changed the encounter in slot %d: %+v vs %+v", i, e, regular[i])
		}
	}
}

func TestTask13SlotRaritiesAndUniformCardPools(t *testing.T) {
	cfg := task13Config(t)
	rarities := make(map[int]string, len(cfg.Cards))
	poolSizes := make(map[string]int)
	for _, card := range cfg.Cards {
		rarities[card.No] = card.Rarity
		poolSizes[card.Rarity]++
	}
	const runs = 8192
	slotCounts := [3]map[string]int{{}, {}, {}}
	cardCounts := make(map[int]int, len(cfg.Cards))
	rarityCounts := make(map[string]int)
	for i := range runs {
		table := generateEncounters(strconv.Itoa(i), cfg, false)
		if len(table) != 3 {
			t.Fatalf("seed %d has %d slots", i, len(table))
		}
		for slot, e := range table {
			if e.Slot != slot || e.Guaranteed || e.Rarity != rarities[e.CardNo] {
				t.Fatalf("seed %d slot %d: %+v does not match slot or catalogue", i, slot, e)
			}
			if slot < 2 && (e.Kind != "cage" || (e.Rarity != "R" && e.Rarity != "SR")) {
				t.Fatalf("seed %d slot %d must be an R/SR cage: %+v", i, slot, e)
			}
			if slot == 2 && (e.Kind != "guard" || (e.Rarity != "SR" && e.Rarity != "SSR")) {
				t.Fatalf("seed %d slot 2 must be an SR/SSR guard: %+v", i, e)
			}
			slotCounts[slot][e.Rarity]++
			cardCounts[e.CardNo]++
			rarityCounts[e.Rarity]++
		}
	}
	// All seeds are fixed. Check K28's weights independently for each slot.
	for slot, want := range []float64{0.30, 0.30, 0.75} {
		if rate := float64(slotCounts[slot]["SR"]) / runs; math.Abs(rate-want) > 0.025 {
			t.Errorf("slot %d SR frequency = %.4f, want %.2f", slot, rate, want)
		}
	}
	for _, card := range cfg.Cards {
		mean := float64(rarityCounts[card.Rarity]) / float64(poolSizes[card.Rarity])
		if n := cardCounts[card.No]; math.Abs(float64(n)-mean) > 0.40*mean {
			t.Errorf("card %d (%s) appeared %d times vs same-rarity mean %.1f", card.No, card.Rarity, n, mean)
		}
	}
}

func TestTask13TunedEncounterWeights(t *testing.T) {
	cfg := task13Config(t)
	tier := cfg.Tiers["free"]
	tier.EncounterWeights.Cage = content.Rarities[float64]{SR: 1}
	tier.EncounterWeights.Guard = content.Rarities[float64]{SSR: 1}
	cfg.Tiers = map[string]content.Tier{"free": tier}

	for i := range 64 {
		table := generateEncounters(strconv.Itoa(i), cfg, false)
		for slot, want := range []string{"SR", "SR", "SSR"} {
			if got := table[slot].Rarity; got != want {
				t.Fatalf("seed %d slot %d rarity = %s, want %s", i, slot, got, want)
			}
		}
	}
}
