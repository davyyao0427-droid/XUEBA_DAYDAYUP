package content

import (
	"encoding/json"
	"net/http"

	"xueba.local/server/internal/platform/httpsrv"
)

// clientConfig contains the values displayed by the App and its heartbeat interval.
type clientConfig struct {
	Version                 int             `json:"version"`
	ContentVersion          int             `json:"contentVersion"`
	Rewards                 LearningRewards `json:"rewards"`
	DailyXPCap              int             `json:"dailyXpCap"`
	Capture                 Capture         `json:"capture"`
	ExchangeRatio           Rarities[int]   `json:"exchangeRatio"`
	Milestones              []Milestone     `json:"milestones"`
	StarterCards            []int           `json:"starterCards"`
	OnboardingAdvancedBalls int             `json:"onboardingAdvancedBalls"`
	ParentOptions           ParentOptions   `json:"parentOptions"`
	Promotion               Promotion       `json:"promotion"`
	HeartbeatSeconds        int             `json:"heartbeatSeconds"`
}

func RegisterConfig(mux *http.ServeMux, store *Store, sessions *httpsrv.PracticeSession) {
	mux.HandleFunc("GET /api/config", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if _, code := sessions.Verify(r); code != "" {
			httpsrv.WriteError(w, r, code)
			return
		}
		cfg := store.Snapshot()
		tier := cfg.Tiers["free"]
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_ = json.NewEncoder(w).Encode(clientConfig{
			Version: cfg.Version, ContentVersion: cfg.ContentVersion,
			Rewards: tier.Rewards, DailyXPCap: tier.DailyXPCap, Capture: tier.Capture,
			ExchangeRatio: tier.ExchangeRatio, Milestones: tier.Milestones,
			StarterCards:            tier.StarterCards,
			OnboardingAdvancedBalls: tier.OnboardingAdvancedBalls, HeartbeatSeconds: tier.HeartbeatSeconds,
			ParentOptions: tier.ParentOptions, Promotion: cfg.Promotion,
		})
	})
}
