package content

// Config is a complete release of the 学霸天天练 rules, separate from the six-player game.
type Config struct {
	Version        int             `json:"version"`
	ContentVersion int             `json:"contentVersion"`
	Tiers          map[string]Tier `json:"tiers"`
	Cards          []Card          `json:"cards"` // K25 TODO(数值)
	Plaza          PlazaConfig     `json:"plaza"`
	Promotion      Promotion       `json:"promotion"`
	Notes          string          `json:"notes,omitempty"` // Editorial annotation in the source file.
}

// PlazaConfig is shared by profile-api and plaza-server.
type PlazaConfig struct {
	Capacity               int  `json:"capacity"`
	TickHz                 int  `json:"tickHz"`
	MapHalfSizeCm          int  `json:"mapHalfSizeCm"`
	MaxSpeedCmPerSec       int  `json:"maxSpeedCmPerSec"`
	IdleKickSeconds        int  `json:"idleKickSeconds"`
	ReserveSeconds         int  `json:"reserveSeconds"`
	UsageReportSeconds     int  `json:"usageReportSeconds"`
	MaxRoomsPerNode        int  `json:"maxRoomsPerNode"`
	ShowNicknames          bool `json:"showNicknames"`
	BackgroundLeaveSeconds int  `json:"backgroundLeaveSeconds"`
}

type Card struct {
	No           int    `json:"no"`
	Name         string `json:"name"`
	Rarity       string `json:"rarity"`
	Attribute    string `json:"attribute"`
	SkillName    string `json:"skillName,omitempty"`
	Introduction string `json:"introduction"`
}

type Tier struct {
	// Index 0 is the cost for Lv.1 to reach Lv.2. The level cap is len(LevelXP)+1.
	LevelXP                 []int            `json:"levelXp"`
	LevelMultiplierStep     float64          `json:"levelMultiplierStep"` // K21 TODO(数值): 1 + step * (level - 1).
	Rewards                 LearningRewards  `json:"rewards"`
	DailyXPCap              int              `json:"dailyXpCap"`
	QuickAnswerMillis       int              `json:"quickAnswerMillis"`
	MaxQuickAnswerRatio     float64          `json:"maxQuickAnswerRatio"`
	StarterCards            []int            `json:"starterCards"`
	SlotKinds               []string         `json:"slotKinds"`        // Capture slot number is the slice index.
	EncounterWeights        EncounterWeights `json:"encounterWeights"` // K28 TODO(数值)
	Capture                 Capture          `json:"capture"`
	MinCaptureSeconds       int              `json:"minCaptureSeconds"`
	RunTimeoutSeconds       int              `json:"runTimeoutSeconds"`
	ExchangeRatio           Rarities[int]    `json:"exchangeRatio"`
	Milestones              []Milestone      `json:"milestones"` // K34 TODO(数值)
	FirstRunGuaranteedSlot  int              `json:"firstRunGuaranteedSlot"`
	OnboardingAdvancedBalls int              `json:"onboardingAdvancedBalls"`
	Opponent                Opponent         `json:"opponent"`
	HeartbeatSeconds        int              `json:"heartbeatSeconds"`
	MaxHeartbeatSeconds     int              `json:"maxHeartbeatSeconds"`
	ParentOptions           ParentOptions    `json:"parentOptions"`

	// BOOK-03 groups the four level-one display values by rarity.
	BaseStats map[string]map[string]float64 `json:"baseStats,omitempty"`
}

// LevelMultiplier follows K21 and respects the current level cap when a
// previously awarded sprite outlevels the reloaded rules.
func (t *Tier) LevelMultiplier(level int) float64 {
	level = min(max(1, level), len(t.LevelXP)+1)
	return 1 + t.LevelMultiplierStep*float64(level-1)
}

// DisplayStats returns the four scaled values from the current rules. A
// release without an approved base table leaves these values unavailable.
func (t *Tier) DisplayStats(rarity string, level int) map[string]float64 {
	base := t.BaseStats[rarity]
	if base == nil {
		return nil
	}
	scale := t.LevelMultiplier(level)
	stats := make(map[string]float64, len(base))
	for name, value := range base {
		stats[name] = value * scale
	}
	return stats
}

type LearningRewards struct {
	DailyPK      Reward `json:"dailyPk"`
	ReplayPK     Reward `json:"replayPk"`
	Vocabulary   Reward `json:"vocabulary"`
	OnboardingXP int    `json:"onboardingXp"`
}

type Reward struct {
	XP            int `json:"xp"`
	AdvancedBalls int `json:"advancedBalls"`
	DailyLimit    int `json:"dailyLimit"` // Number of rewarded rounds or stages.
}

type Rarities[T int | float64] struct {
	R   T `json:"R"`
	SR  T `json:"SR"`
	SSR T `json:"SSR"`
}

type EncounterWeights struct {
	Cage  Rarities[float64] `json:"cage"`
	Guard Rarities[float64] `json:"guard"`
}

type Capture struct {
	Base           Rarities[float64] `json:"base"`
	BallMultiplier BallMultiplier    `json:"ballMultiplier"`
	MinProbability float64           `json:"minProbability"`
	MaxProbability float64           `json:"maxProbability"`
	PityMisses     int               `json:"pityMisses"`
}

type BallMultiplier struct {
	Normal   float64 `json:"normal"`
	Advanced float64 `json:"advanced"`
	Master   float64 `json:"master"`
}

type Milestone struct {
	Day           int `json:"day"`
	AdvancedBalls int `json:"advancedBalls"`
	MasterBalls   int `json:"masterBalls"`
	CardNo        int `json:"cardNo"` // Zero for milestones that award only balls.
}

type Opponent struct {
	Nickname       string `json:"nickname"`
	AvatarNo       int    `json:"avatarNo"`
	Steps          int    `json:"steps"`
	MinStepSeconds int    `json:"minStepSeconds"`
	MaxStepSeconds int    `json:"maxStepSeconds"`
}

type ParentOptions struct {
	LearningModes    []string `json:"learningModes"`
	FunDailyMinutes  []int    `json:"funDailyMinutes"` // Zero means unlimited for either daily limit.
	SeparateWeekend  []bool   `json:"separateWeekend"`
	StudyBeforePlay  []bool   `json:"studyBeforePlay"`
	AppDailyMinutes  []int    `json:"appDailyMinutes"`
	ExtensionMinutes []int    `json:"extensionMinutes"`
}

type Promotion struct {
	Visible bool `json:"visible"`
}
