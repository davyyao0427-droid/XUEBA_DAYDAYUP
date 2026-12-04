package content

import (
	"strings"
	"testing"
)

func task03ValidationFixture(t *testing.T) *Config {
	t.Helper()
	c, err := loadConfig("../../config/gameplay/practice.v1.json")
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func TestTask03TierRangeAndReferenceValidation(t *testing.T) {
	for _, tc := range []struct {
		field  string
		change func(*Tier)
	}{
		{"levelXp", func(v *Tier) { v.LevelXP[0] = 0 }},
		{"levelMultiplierStep", func(v *Tier) { v.LevelMultiplierStep = -0.01 }},
		{"rewards.vocabulary", func(v *Tier) { v.Rewards.Vocabulary.DailyLimit = -1 }},
		{"dailyXpCap", func(v *Tier) { v.DailyXPCap = -1 }},
		{"quickAnswerMillis", func(v *Tier) { v.QuickAnswerMillis = -1 }},
		{"maxQuickAnswerRatio", func(v *Tier) { v.MaxQuickAnswerRatio = 1.01 }},
		{"starterCards", func(v *Tier) { v.StarterCards[2] = v.StarterCards[1] }},
		{"starterCards", func(v *Tier) { v.StarterCards[0] = 243 }},
		{"slotKinds", func(v *Tier) { v.SlotKinds[0] = "unknown" }},
		{"encounterWeights.cage", func(v *Tier) { v.EncounterWeights.Cage.R = 0.5 }},
		{"encounterWeights.guard", func(v *Tier) { v.EncounterWeights.Guard.SSR = 0.26 }},
		{"encounterWeights.guard", func(v *Tier) { v.EncounterWeights.Guard = Rarities[float64]{R: -0.1, SR: 0.8, SSR: 0.3} }},
		{"capture.base", func(v *Tier) { v.Capture.Base.SR = 1.1 }},
		{"capture.ballMultiplier", func(v *Tier) { v.Capture.BallMultiplier.Master = 0 }},
		{"capture.minProbability", func(v *Tier) { v.Capture.MinProbability = 1 }},
		{"capture.pityMisses", func(v *Tier) { v.Capture.PityMisses = 0 }},
		{"minCaptureSeconds", func(v *Tier) { v.RunTimeoutSeconds = v.MinCaptureSeconds }},
		{"exchangeRatio", func(v *Tier) { v.ExchangeRatio.SSR = 0 }},
		{"milestones", func(v *Tier) { v.Milestones[0].CardNo = 1 }},
		{"milestones", func(v *Tier) { v.Milestones[1].Day = v.Milestones[0].Day }},
		{"firstRunGuaranteedSlot", func(v *Tier) { v.FirstRunGuaranteedSlot = len(v.SlotKinds) }},
		{"onboardingAdvancedBalls", func(v *Tier) { v.OnboardingAdvancedBalls = -1 }},
		{"opponent.steps", func(v *Tier) { v.Opponent.Steps = 19 }},
		{"opponent.minStepSeconds", func(v *Tier) { v.Opponent.MinStepSeconds = v.Opponent.MaxStepSeconds + 1 }},
		{"heartbeatSeconds", func(v *Tier) { v.MaxHeartbeatSeconds = v.HeartbeatSeconds - 1 }},
		{"learningModes", func(v *Tier) { v.ParentOptions.LearningModes = []string{"free", "free"} }},
		{"funDailyMinutes", func(v *Tier) { v.ParentOptions.FunDailyMinutes = []int{30} }},
		{"separateWeekend", func(v *Tier) { v.ParentOptions.SeparateWeekend = []bool{true} }},
		{"separateWeekend", func(v *Tier) { v.ParentOptions.SeparateWeekend = []bool{false, false} }},
		{"studyBeforePlay", func(v *Tier) { v.ParentOptions.StudyBeforePlay = []bool{} }},
		{"studyBeforePlay", func(v *Tier) { v.ParentOptions.StudyBeforePlay = []bool{true, false, true} }},
		{"appDailyMinutes", func(v *Tier) { v.ParentOptions.AppDailyMinutes = []int{0, 1441} }},
		{"extensionMinutes", func(v *Tier) { v.ParentOptions.ExtensionMinutes = []int{0} }},
	} {
		t.Run(tc.field, func(t *testing.T) {
			c := task03ValidationFixture(t)
			free := c.Tiers["free"]
			tc.change(&free)
			c.Tiers["free"] = free
			if err := c.validate(); err == nil || !strings.Contains(err.Error(), tc.field) {
				t.Fatalf("expected invalid %s, got %v", tc.field, err)
			}
		})
	}
}

func TestTask03CatalogValidation(t *testing.T) {
	for _, tc := range []struct {
		field  string
		change func(*Config)
	}{
		{"tiers", func(c *Config) { delete(c.Tiers, "free") }},
		{"tiers", func(c *Config) { c.Tiers["vip"] = c.Tiers["free"] }},
		{"contentVersion", func(c *Config) { c.ContentVersion = 0 }},
		{"cards", func(c *Config) { c.Cards = c.Cards[:len(c.Cards)-1] }},
		{"cards", func(c *Config) { c.Cards[1].No = c.Cards[0].No }},
		{"cards", func(c *Config) { c.Cards[1].No = 131 }},
		{"rarity", func(c *Config) { c.Cards[0].Rarity = "unknown" }},
		{"encounterWeights", func(c *Config) {
			for i := range c.Cards {
				if c.Cards[i].Rarity == "SSR" {
					c.Cards[i].Rarity = "SR"
				}
			}
		}},
	} {
		t.Run(tc.field, func(t *testing.T) {
			c := task03ValidationFixture(t)
			tc.change(c)
			if err := c.validate(); err == nil || !strings.Contains(err.Error(), tc.field) {
				t.Fatalf("expected invalid %s, got %v", tc.field, err)
			}
		})
	}
}

func TestTask03AcceptsTunedRules(t *testing.T) {
	c := task03ValidationFixture(t)
	free := c.Tiers["free"]
	free.DailyXPCap = 420
	free.LevelXP[0] = 90
	free.Rewards.Vocabulary.AdvancedBalls = 0
	free.EncounterWeights.Cage = Rarities[float64]{R: 0.6, SR: 0.4}
	// Base capture chances are independent chances, not a weighted distribution.
	free.Capture.Base = Rarities[float64]{R: 0.8, SR: 0.4, SSR: 0.2}
	free.ParentOptions.SeparateWeekend = []bool{false}
	free.ParentOptions.StudyBeforePlay = []bool{false}
	free.ParentOptions.AppDailyMinutes = []int{0, 15, 75}
	c.Tiers["free"] = free
	c.Promotion.Visible = true
	if err := c.validate(); err != nil {
		t.Fatal(err)
	}
}

func TestTask13RejectsInvalidEncounterRules(t *testing.T) {
	for _, tc := range []struct {
		name   string
		change func(*Tier)
	}{
		{"missing_cage", func(t *Tier) { t.SlotKinds = []string{"cage", "guard"} }},
		{"swapped_slots", func(t *Tier) { t.SlotKinds = []string{"guard", "cage", "cage"} }},
		{"first_guarantee_moved", func(t *Tier) { t.FirstRunGuaranteedSlot = 2 }},
		{"cage_with_SSR", func(t *Tier) { t.EncounterWeights.Cage = Rarities[float64]{R: 0.6, SR: 0.3, SSR: 0.1} }},
		{"guard_with_R", func(t *Tier) { t.EncounterWeights.Guard = Rarities[float64]{R: 0.1, SR: 0.7, SSR: 0.2} }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cfg := task03ValidationFixture(t)
			tier := cfg.Tiers["free"]
			tc.change(&tier)
			cfg.Tiers["free"] = tier
			if err := cfg.validate(); err == nil {
				t.Fatal("accepted encounter rules outside the slot contract")
			}
		})
	}
}
