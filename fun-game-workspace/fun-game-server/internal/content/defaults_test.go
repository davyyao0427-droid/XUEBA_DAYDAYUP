package content

import (
	"reflect"
	"strings"
	"testing"
)

func Test03ShippedRules(t *testing.T) {
	cfg, err := loadConfig("../../config/gameplay/practice.v1.json")
	if err != nil {
		t.Fatal(err)
	}
	free, ok := cfg.Tiers["free"]
	if !ok || len(cfg.Tiers) != 1 || cfg.Version != 1 || cfg.ContentVersion != 1 {
		t.Fatalf("expected v1 configuration and content, free tier only")
	}
	// IDs verified against the forest catalogue in task 00, grouped in K25 order.
	cardsByRarity := []struct {
		rarity string
		ids    []int
	}{
		{"R", []int{
			129, 130, 132, 133, 136, 137, 138, 139, 141, 143, 144, 147, 148, 150, 151,
			152, 153, 154, 155, 156, 157, 158, 159, 160, 161, 162, 165, 166, 167, 168,
			170, 171, 172, 173, 174, 175, 176, 177, 178, 180, 181, 182, 183, 185, 186,
			187, 188, 189, 190, 191, 192, 193, 194, 196, 197, 199, 200, 202, 203, 204,
		}},
		{"SR", []int{
			205, 208, 209, 210, 211, 212, 214, 215, 218, 219, 220, 221, 222, 223,
			224, 225, 227, 229, 230, 231, 233, 234, 235, 237, 238, 239, 241, 242,
		}},
		{"SSR", []int{243, 245, 246, 247, 248, 249, 251, 252}},
	}
	t.Run("K25_forest_catalog", func(t *testing.T) {
		if len(cfg.Cards) != 96 {
			t.Fatalf("got %d cards, want 96", len(cfg.Cards))
		}
		index := 0
		for _, group := range cardsByRarity {
			for _, no := range group.ids {
				c := cfg.Cards[index]
				if c.No != no || c.Rarity != group.rarity || c.Name == "" || c.Attribute == "" || c.Introduction == "" {
					t.Fatalf("card %d = %+v, want complete data for %d (%s)", index, c, no, group.rarity)
				}
				index++
			}
		}
	})
	for _, tc := range []struct {
		name string
		got  any
		want any
	}{
		{"K20_level_costs", free.LevelXP, []int{100, 200, 300, 400, 500, 600, 700, 800, 900}},
		{"K21_level_multiplier", free.LevelMultiplierStep, 0.08},
		{"K22_learning_rewards", free.Rewards, LearningRewards{
			DailyPK:      Reward{XP: 100, AdvancedBalls: 2, DailyLimit: 1},
			ReplayPK:     Reward{XP: 40, DailyLimit: 2},
			Vocabulary:   Reward{XP: 60, AdvancedBalls: 1, DailyLimit: 1},
			OnboardingXP: 30,
		}},
		{"K23_daily_cap", free.DailyXPCap, 500},
		{"K24_quick_threshold_ms", free.QuickAnswerMillis, 1500},
		{"K24_max_quick_answer_ratio", free.MaxQuickAnswerRatio, 0.4},
		{"K26_starter_cards", free.StarterCards, []int{129, 130, 132}},
		{"K27_capture_slots", free.SlotKinds, []string{"cage", "cage", "guard"}},
		{"K28_encounter_weights", free.EncounterWeights, EncounterWeights{
			Cage:  Rarities[float64]{R: 0.70, SR: 0.30},
			Guard: Rarities[float64]{SR: 0.75, SSR: 0.25},
		}},
		{"K29_base", free.Capture.Base, Rarities[float64]{R: 0.45, SR: 0.3, SSR: 0.15}},
		{"K29_ball_multiplier", free.Capture.BallMultiplier, BallMultiplier{Normal: 1, Advanced: 1.5, Master: 2.5}},
		{"K29_min", free.Capture.MinProbability, 0.05},
		{"K29_max", free.Capture.MaxProbability, 0.95},
		{"K30_pity", free.Capture.PityMisses, 10},
		{"K31_capture_wait", free.MinCaptureSeconds, 30},
		{"K32_run_timeout", free.RunTimeoutSeconds, 20 * 60},
		{"K33_exchange", free.ExchangeRatio, Rarities[int]{R: 3, SR: 4, SSR: 5}},
		{"K34_milestones", free.Milestones, []Milestone{
			{Day: 3, AdvancedBalls: 3},
			{Day: 7, AdvancedBalls: 5, CardNo: 205},
			{Day: 14, AdvancedBalls: 8},
			{Day: 30, MasterBalls: 1, CardNo: 243},
		}},
		{"K35_first_run_guarantee", free.FirstRunGuaranteedSlot, 0},
		{"K36_onboarding_balls", free.OnboardingAdvancedBalls, 2},
		{"K37_opponent", free.Opponent, Opponent{Nickname: "学习伙伴", AvatarNo: 1, Steps: 20, MinStepSeconds: 4, MaxStepSeconds: 8}},
		{"K38_heartbeat", free.HeartbeatSeconds, 60},
		{"K38_heartbeat_cap", free.MaxHeartbeatSeconds, 90},
		{"NFR09_parent_options", free.ParentOptions, ParentOptions{
			LearningModes:   []string{"free", "weekdayStudy", "custom"},
			FunDailyMinutes: []int{0, 15, 30, 45, 60}, AppDailyMinutes: []int{0, 30, 60, 90, 120},
			SeparateWeekend: []bool{false, true}, StudyBeforePlay: []bool{false, true},
			ExtensionMinutes: []int{15, 30},
		}},
		{"NFR09_home_promotion_hidden", cfg.Promotion.Visible, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if !reflect.DeepEqual(tc.got, tc.want) {
				t.Errorf("got %+v, want %+v", tc.got, tc.want)
			}
		})
	}
	for _, marker := range []string{"TODO(数值)", "K21", "K25", "K28", "K34"} {
		if !strings.Contains(cfg.Notes, marker) {
			t.Errorf("missing tuning note %q", marker)
		}
	}
}
