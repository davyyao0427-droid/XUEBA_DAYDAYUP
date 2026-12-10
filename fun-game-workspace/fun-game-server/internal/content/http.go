package content

import (
	"encoding/json"
	"net/http"

	"xueba.local/server/internal/platform/httpsrv"
)

// clientConfig contains the values displayed by the App and its heartbeat interval.
type clientConfig struct {
	Plaza                   *clientPlazaConfig `json:"plaza,omitempty"`
	Version                 int                `json:"version"`
	ContentVersion          int                `json:"contentVersion"`
	Rewards                 LearningRewards    `json:"rewards"`
	DailyXPCap              int                `json:"dailyXpCap"`
	Capture                 Capture            `json:"capture"`
	ExchangeRatio           Rarities[int]      `json:"exchangeRatio"`
	Milestones              []Milestone        `json:"milestones"`
	StarterCards            []int              `json:"starterCards"`
	OnboardingAdvancedBalls int                `json:"onboardingAdvancedBalls"`
	ParentOptions           ParentOptions      `json:"parentOptions"`
	Promotion               Promotion          `json:"promotion"`
	HeartbeatSeconds        int                `json:"heartbeatSeconds"`
}

type clientPlazaConfig struct {
	Capacity               int  `json:"capacity"`
	IdleKickSeconds        int  `json:"idleKickSeconds"`
	ShowNicknames          bool `json:"showNicknames"`
	BackgroundLeaveSeconds int  `json:"backgroundLeaveSeconds"`
}

func RegisterConfig(mux *http.ServeMux, store *Store, sessions *httpsrv.PracticeSession, plazaEnabled bool) {
	mux.HandleFunc("GET /api/config", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if _, code := sessions.Verify(r); code != "" {
			httpsrv.WriteError(w, r, code)
			return
		}
		cfg := store.Snapshot()
		tier := cfg.Tiers["free"]
		var plaza *clientPlazaConfig
		if plazaEnabled {
			plaza = &clientPlazaConfig{
				Capacity: cfg.Plaza.Capacity, IdleKickSeconds: cfg.Plaza.IdleKickSeconds,
				ShowNicknames: cfg.Plaza.ShowNicknames, BackgroundLeaveSeconds: cfg.Plaza.BackgroundLeaveSeconds,
			}
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_ = json.NewEncoder(w).Encode(clientConfig{
			Plaza: plaza, Version: cfg.Version, ContentVersion: cfg.ContentVersion,
			Rewards: tier.Rewards, DailyXPCap: tier.DailyXPCap, Capture: tier.Capture,
			ExchangeRatio: tier.ExchangeRatio, Milestones: tier.Milestones,
			StarterCards:            tier.StarterCards,
			OnboardingAdvancedBalls: tier.OnboardingAdvancedBalls, HeartbeatSeconds: tier.HeartbeatSeconds,
			ParentOptions: tier.ParentOptions, Promotion: cfg.Promotion,
		})
	})
}
