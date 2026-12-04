package funrun

import (
	"crypto/sha256"
	"math/rand/v2"

	"xueba.local/server/internal/content"
)

type Encounter struct {
	Slot       int    `json:"slot"`
	Kind       string `json:"kind"`
	CardNo     int    `json:"cardNo"`
	Rarity     string `json:"rarity"`
	Guaranteed bool   `json:"guaranteed"`
}

// The server-generated run ID and one validated config snapshot determine the table.
func generateEncounters(runID string, cfg *content.Config, firstRun bool) []Encounter {
	rng := rand.New(rand.NewChaCha8(sha256.Sum256([]byte(runID))))
	tier := cfg.Tiers["free"]
	pools := make(map[string][]int, 3)
	for _, card := range cfg.Cards {
		pools[card.Rarity] = append(pools[card.Rarity], card.No)
	}

	table := make([]Encounter, len(tier.SlotKinds))
	for slot, kind := range tier.SlotKinds {
		low, high := "R", "SR"
		lowWeight, highWeight := tier.EncounterWeights.Cage.R, tier.EncounterWeights.Cage.SR
		if kind == "guard" {
			low, high = "SR", "SSR"
			lowWeight, highWeight = tier.EncounterWeights.Guard.SR, tier.EncounterWeights.Guard.SSR
		}
		rarity := high
		if rng.Float64() < lowWeight/(lowWeight+highWeight) {
			rarity = low
		}
		pool := pools[rarity]
		table[slot] = Encounter{
			Slot: slot, Kind: kind, CardNo: pool[rng.IntN(len(pool))], Rarity: rarity,
			Guaranteed: firstRun && slot == tier.FirstRunGuaranteedSlot,
		}
	}
	return table
}
