package content

import (
	"fmt"
	"math"
	"slices"
	"strings"

	"xueba.local/server/internal/explore"
)

func (c *Config) validate() error {
	if c.Version <= 0 || c.ContentVersion <= 0 {
		return fmt.Errorf("version and contentVersion must be positive")
	}
	if err := c.Plaza.validate(); err != nil {
		return err
	}
	free, ok := c.Tiers["free"]
	if !ok || len(c.Tiers) != 1 {
		return fmt.Errorf("tiers must contain exactly the free tier in the first release")
	}
	if len(c.Cards) != 96 {
		return fmt.Errorf("cards must contain the 96 forest species")
	}
	rarities := make(map[int]string, len(c.Cards))
	for i, card := range c.Cards {
		if !explore.ValidCompanionNo(card.No) {
			return fmt.Errorf("cards[%d].no has no corresponding forest asset", i)
		}
		if _, exists := rarities[card.No]; exists {
			return fmt.Errorf("cards[%d].no repeats card %d", i, card.No)
		}
		if card.Rarity != "R" && card.Rarity != "SR" && card.Rarity != "SSR" {
			return fmt.Errorf("cards[%d].rarity must be R, SR or SSR", i)
		}
		if strings.TrimSpace(card.Name) == "" || strings.TrimSpace(card.Attribute) == "" || strings.TrimSpace(card.Introduction) == "" {
			return fmt.Errorf("cards[%d] requires a nonempty name, attribute and introduction", i)
		}
		if card.SkillName != "" && strings.TrimSpace(card.SkillName) == "" {
			return fmt.Errorf("cards[%d].skillName is blank", i)
		}
		rarities[card.No] = card.Rarity
	}
	if err := free.validate(rarities); err != nil {
		return fmt.Errorf("tiers.free: %w", err)
	}
	return nil
}

func (p PlazaConfig) validate() error {
	for _, field := range []struct {
		name  string
		value int
	}{
		{"capacity", p.Capacity},
		{"tickHz", p.TickHz},
		{"mapHalfSizeCm", p.MapHalfSizeCm},
		{"maxSpeedCmPerSec", p.MaxSpeedCmPerSec},
		{"idleKickSeconds", p.IdleKickSeconds},
		{"reserveSeconds", p.ReserveSeconds},
		{"usageReportSeconds", p.UsageReportSeconds},
		{"maxRoomsPerNode", p.MaxRoomsPerNode},
		{"backgroundLeaveSeconds", p.BackgroundLeaveSeconds},
	} {
		if field.value <= 0 {
			return fmt.Errorf("plaza.%s must be positive", field.name)
		}
	}
	return nil
}

func (t *Tier) validate(cards map[int]string) error {
	if len(t.LevelXP) == 0 {
		return fmt.Errorf("levelXp must contain at least one level transition")
	}
	for i, xp := range t.LevelXP {
		if xp <= 0 {
			return fmt.Errorf("levelXp[%d] must be positive", i)
		}
	}
	if t.LevelMultiplierStep < 0 || math.IsNaN(t.LevelMultiplierStep) || math.IsInf(t.LevelMultiplier(len(t.LevelXP)+1), 0) {
		return fmt.Errorf("levelMultiplierStep must give finite, nonnegative growth")
	}
	if err := t.validateBaseStats(); err != nil {
		return err
	}
	if t.DailyXPCap < 0 {
		return fmt.Errorf("dailyXpCap cannot be negative")
	}
	if t.QuickAnswerMillis <= 0 || !probability(t.MaxQuickAnswerRatio) {
		return fmt.Errorf("quickAnswerMillis must be positive and maxQuickAnswerRatio must be in [0,1]")
	}
	if err := t.Rewards.validate(); err != nil {
		return err
	}
	if t.OnboardingAdvancedBalls < 0 {
		return fmt.Errorf("onboardingAdvancedBalls cannot be negative")
	}

	if len(t.StarterCards) != 3 {
		return fmt.Errorf("starterCards must contain three R cards")
	}
	for i, no := range t.StarterCards {
		if cards[no] != "R" || slices.Contains(t.StarterCards[:i], no) {
			return fmt.Errorf("starterCards[%d] must be a distinct R card from the catalog", i)
		}
	}
	if err := t.validateRun(cards); err != nil {
		return err
	}

	if t.ExchangeRatio.R <= 0 || t.ExchangeRatio.SR <= 0 || t.ExchangeRatio.SSR <= 0 {
		return fmt.Errorf("exchangeRatio must be positive for each rarity")
	}
	if len(t.Milestones) == 0 {
		return fmt.Errorf("milestones cannot be empty")
	}
	days := make(map[int]bool, len(t.Milestones))
	for i, m := range t.Milestones {
		if m.Day <= 0 || days[m.Day] {
			return fmt.Errorf("milestones[%d].day must be positive and unique", i)
		}
		if m.AdvancedBalls < 0 || m.MasterBalls < 0 || (m.CardNo != 0 && cards[m.CardNo] == "") {
			return fmt.Errorf("milestones[%d] requires nonnegative ball counts and a cardNo of zero or a catalog entry", i)
		}
		days[m.Day] = true
	}

	o := t.Opponent
	if strings.TrimSpace(o.Nickname) == "" || o.AvatarNo <= 0 {
		return fmt.Errorf("opponent requires a nickname and a positive avatarNo")
	}
	if o.Steps != stepsPerDay {
		return fmt.Errorf("opponent.steps must match the %d-step PK template", stepsPerDay)
	}
	if o.MinStepSeconds <= 0 || o.MaxStepSeconds < o.MinStepSeconds {
		return fmt.Errorf("opponent.minStepSeconds and maxStepSeconds must be positive and ordered")
	}
	if t.HeartbeatSeconds <= 0 || t.MaxHeartbeatSeconds < t.HeartbeatSeconds {
		return fmt.Errorf("heartbeatSeconds must be positive and no greater than maxHeartbeatSeconds")
	}
	return t.ParentOptions.validate()
}

func (t *Tier) validateBaseStats() error {
	if t.BaseStats == nil {
		return nil
	}
	if len(t.BaseStats) != 3 {
		return fmt.Errorf("baseStats must provide R, SR and SSR")
	}
	maxScale := t.LevelMultiplier(len(t.LevelXP) + 1)
	for _, rarity := range []string{"R", "SR", "SSR"} {
		stats := t.BaseStats[rarity]
		if len(stats) != 4 {
			return fmt.Errorf("baseStats.%s must provide four stats", rarity)
		}
		for name, value := range stats {
			_, sameStat := t.BaseStats["R"][name]
			if !sameStat || strings.TrimSpace(name) == "" {
				return fmt.Errorf("baseStats must use the same four nonblank stat names for every rarity")
			}
			if !(value > 0) || math.IsInf(value*maxScale, 0) {
				return fmt.Errorf("baseStats.%s values must remain finite and positive through the level cap", rarity)
			}
		}
	}
	return nil
}

func (r LearningRewards) validate() error {
	for _, activity := range []struct {
		name string
		r    Reward
	}{{"dailyPk", r.DailyPK}, {"replayPk", r.ReplayPK}, {"vocabulary", r.Vocabulary}} {
		if activity.r.XP < 0 || activity.r.AdvancedBalls < 0 || activity.r.DailyLimit < 0 {
			return fmt.Errorf("rewards.%s requires nonnegative xp, advancedBalls and dailyLimit", activity.name)
		}
	}
	if r.OnboardingXP < 0 {
		return fmt.Errorf("rewards.onboardingXp cannot be negative")
	}
	return nil
}

func (t *Tier) validateRun(cards map[int]string) error {
	if !slices.Equal(t.SlotKinds, []string{"cage", "cage", "guard"}) {
		return fmt.Errorf("slotKinds must contain two cages followed by one guard")
	}
	if t.EncounterWeights.Cage.SSR != 0 {
		return fmt.Errorf("encounterWeights.cage cannot include SSR")
	}
	if t.EncounterWeights.Guard.R != 0 {
		return fmt.Errorf("encounterWeights.guard cannot include R")
	}
	if t.FirstRunGuaranteedSlot != 0 {
		return fmt.Errorf("firstRunGuaranteedSlot must identify the first cage (slot 0)")
	}
	if t.MinCaptureSeconds < 0 || t.MinCaptureSeconds >= t.RunTimeoutSeconds {
		return fmt.Errorf("minCaptureSeconds must be nonnegative and less than runTimeoutSeconds")
	}
	available := make(map[string]bool, 3)
	for _, rarity := range cards {
		available[rarity] = true
	}
	for _, table := range []struct {
		name    string
		weights Rarities[float64]
	}{{"cage", t.EncounterWeights.Cage}, {"guard", t.EncounterWeights.Guard}} {
		w := table.weights
		if !probability(w.R) || !probability(w.SR) || !probability(w.SSR) {
			return fmt.Errorf("encounterWeights.%s probabilities must be in [0,1]", table.name)
		}
		if math.Abs(w.R+w.SR+w.SSR-1) > 1e-15 { // Three decimal probabilities rounded to float64.
			return fmt.Errorf("encounterWeights.%s probabilities must sum to one", table.name)
		}
		if (w.R > 0 && !available["R"]) || (w.SR > 0 && !available["SR"]) || (w.SSR > 0 && !available["SSR"]) {
			return fmt.Errorf("encounterWeights.%s gives weight to a rarity with no cards", table.name)
		}
	}
	c := t.Capture
	if !probability(c.Base.R) || !probability(c.Base.SR) || !probability(c.Base.SSR) {
		return fmt.Errorf("capture.base probabilities must be in [0,1]")
	}
	if !probability(c.MinProbability) || !probability(c.MaxProbability) || c.MinProbability > c.MaxProbability {
		return fmt.Errorf("capture.minProbability and maxProbability must be ordered in [0,1]")
	}
	if c.BallMultiplier.Normal <= 0 || c.BallMultiplier.Advanced <= 0 || c.BallMultiplier.Master <= 0 {
		return fmt.Errorf("capture.ballMultiplier must be positive for each ball")
	}
	if c.PityMisses <= 0 {
		return fmt.Errorf("capture.pityMisses must be positive")
	}
	return nil
}

func probability(value float64) bool { return value >= 0 && value <= 1 }

func (p ParentOptions) validate() error {
	if !slices.Contains(p.LearningModes, "free") {
		return fmt.Errorf("parentOptions.learningModes must include free")
	}
	for i, mode := range p.LearningModes {
		if mode != "free" && mode != "weekdayStudy" && mode != "custom" || slices.Contains(p.LearningModes[:i], mode) {
			return fmt.Errorf("parentOptions.learningModes[%d] must be a distinct supported mode", i)
		}
	}
	for _, toggle := range []struct {
		name    string
		choices []bool
	}{{"separateWeekend", p.SeparateWeekend}, {"studyBeforePlay", p.StudyBeforePlay}} {
		if !slices.Contains(toggle.choices, false) {
			return fmt.Errorf("parentOptions.%s must include false", toggle.name)
		}
		for i, choice := range toggle.choices {
			if slices.Contains(toggle.choices[:i], choice) {
				return fmt.Errorf("parentOptions.%s[%d] repeats an option", toggle.name, i)
			}
		}
	}
	for _, opt := range []struct {
		name         string
		choices      []int
		hasUnlimited bool
	}{
		{"funDailyMinutes", p.FunDailyMinutes, true},
		{"appDailyMinutes", p.AppDailyMinutes, true},
		{"extensionMinutes", p.ExtensionMinutes, false},
	} {
		if len(opt.choices) == 0 || opt.hasUnlimited && !slices.Contains(opt.choices, 0) {
			return fmt.Errorf("parentOptions.%s requires choices including the default", opt.name)
		}
		seen := make(map[int]bool, len(opt.choices))
		for i, minutes := range opt.choices {
			if minutes < 0 || minutes > 24*60 || minutes == 0 && !opt.hasUnlimited || seen[minutes] {
				return fmt.Errorf("parentOptions.%s[%d] must be a distinct valid duration in minutes", opt.name, i)
			}
			seen[minutes] = true
		}
	}
	return nil
}
