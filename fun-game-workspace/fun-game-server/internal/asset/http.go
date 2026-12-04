package asset

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"unicode/utf8"

	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/httpsrv"
)

// A sprite ID is the lowercase hexadecimal encoding of a 128-bit ID (K05).
var spriteIDPattern = regexp.MustCompile("^[0-9a-f]{32}$")

// RegisterCollection applies the practice session and K14 feature gate to every route.
func RegisterCollection(mux *http.ServeMux, collection Collection, rules *content.Store, access func(*http.Request) (int64, httpsrv.ErrorCode)) {
	handle := func(pattern string, serve func(http.ResponseWriter, *http.Request, int64) (any, error)) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			uid, code := access(r)
			if code != "" {
				httpsrv.WriteError(w, r, code)
				return
			}
			body, err := serve(w, r, uid)
			var reason httpsrv.ErrorCode
			switch {
			case errors.As(err, &reason):
				httpsrv.WriteError(w, r, reason)
			case errors.Is(err, ErrSpriteUnavailable):
				httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
			case errors.Is(err, ErrFeatureNotAvailable):
				httpsrv.WriteError(w, r, httpsrv.CodeFeatureNotAvailable)
			case err != nil:
				httpsrv.WriteError(w, r, httpsrv.CodeDependencyUnavailable)
			default:
				w.Header().Set("Content-Type", "application/json; charset=utf-8")
				_ = json.NewEncoder(w).Encode(body)
			}
		})
	}

	handle("GET /api/sprites", func(_ http.ResponseWriter, r *http.Request, uid int64) (any, error) {
		return collection.spriteList(r.Context(), uid, rules.Snapshot())
	})
	handle("GET /api/sprites/dex", func(_ http.ResponseWriter, r *http.Request, uid int64) (any, error) {
		return collection.dex(r.Context(), uid, rules.Snapshot())
	})
	handle("GET /api/balls", func(_ http.ResponseWriter, r *http.Request, uid int64) (any, error) {
		return collection.BallBalances(r.Context(), uid)
	})
	handle("POST /api/sprites/exchange", func(w http.ResponseWriter, r *http.Request, uid int64) (any, error) {
		key := httpsrv.IdempotencyKey(r)
		// The grant's global source key is stored verbatim in an indexed PostgreSQL TEXT column.
		const maxSourceKeyBytes = 2 << 10
		if strings.TrimSpace(key) == "" || len(key) > maxSourceKeyBytes || !utf8.ValidString(key) || strings.ContainsRune(key, 0) {
			return nil, httpsrv.CodeBadRequest
		}
		var in exchangeRequest
		const maxExchangeBytes = 64 << 10
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxExchangeBytes))
		dec.DisallowUnknownFields()
		if dec.Decode(&in) != nil || dec.Decode(new(any)) != io.EOF || in.MaterialSpriteIDs == nil || in.TargetCardNo <= 0 {
			return nil, httpsrv.CodeBadRequest
		}
		for _, id := range in.MaterialSpriteIDs {
			if !spriteIDPattern.MatchString(id) {
				return nil, httpsrv.CodeBadRequest
			}
		}
		return collection.exchange(r.Context(), uid, in, key, rules)
	})
	handle("PUT /api/sprites/active", func(w http.ResponseWriter, r *http.Request, uid int64) (any, error) {
		var selection struct {
			SpriteID string `json:"spriteId"`
		}
		const maxSelectionBytes = 1 << 10
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxSelectionBytes))
		dec.DisallowUnknownFields()
		if dec.Decode(&selection) != nil || dec.Decode(new(any)) != io.EOF || !spriteIDPattern.MatchString(selection.SpriteID) {
			return nil, ErrSpriteUnavailable
		}
		return selection, collection.SetActive(r.Context(), uid, selection.SpriteID)
	})
}

type spriteDetail struct {
	OwnedSprite
	Name            string             `json:"name"`
	Rarity          string             `json:"rarity"`
	Attribute       string             `json:"attribute"`
	SkillName       string             `json:"skillName,omitempty"`
	Introduction    string             `json:"introduction"`
	XPToNextLevel   int                `json:"xpToNextLevel"`
	LevelMultiplier float64            `json:"levelMultiplier"`
	Stats           map[string]float64 `json:"stats,omitempty"`
}

type spriteListResponse struct {
	Sprites []spriteDetail `json:"sprites"`
}

func (c Collection) spriteList(ctx context.Context, uid int64, cfg *content.Config) (spriteListResponse, error) {
	owned, err := c.ListSprites(ctx, uid)
	if err != nil {
		return spriteListResponse{}, err
	}
	cards := make(map[int]content.Card, len(cfg.Cards))
	for _, card := range cfg.Cards {
		cards[card.No] = card
	}
	tier := cfg.Tiers["free"]
	list := spriteListResponse{Sprites: make([]spriteDetail, 0, len(owned))}
	for _, s := range owned {
		card, ok := cards[s.SpeciesNo]
		if !ok {
			return spriteListResponse{}, fmt.Errorf("species %d is missing from the practice catalog", s.SpeciesNo)
		}
		detail := spriteDetail{
			OwnedSprite: s, Name: card.Name, Rarity: card.Rarity, Attribute: card.Attribute,
			SkillName: card.SkillName, Introduction: card.Introduction,
			LevelMultiplier: tier.LevelMultiplier(s.Level), Stats: tier.DisplayStats(card.Rarity, s.Level),
		}
		if s.Level <= len(tier.LevelXP) {
			detail.XPToNextLevel = tier.LevelXP[s.Level-1]
		}
		list.Sprites = append(list.Sprites, detail)
	}
	return list, nil
}

type dexCard struct {
	content.Card
	State      string `json:"state"`
	PityMisses int64  `json:"pityMisses"`
}

type captureDisclosure struct {
	content.Capture
	PityRule string `json:"pityRule"`
}

type dexResponse struct {
	Cards   []dexCard         `json:"cards"`
	Owned   int               `json:"owned"`
	Total   int               `json:"total"`
	Capture captureDisclosure `json:"capture"`
}

func (c Collection) dex(ctx context.Context, uid int64, cfg *content.Config) (dexResponse, error) {
	states, err := c.dexProgressBySpecies(ctx, uid)
	if err != nil {
		return dexResponse{}, err
	}
	capture := cfg.Tiers["free"].Capture
	dex := dexResponse{
		Cards: make([]dexCard, 0, len(cfg.Cards)), Total: len(cfg.Cards),
		Capture: captureDisclosure{Capture: capture, PityRule: fmt.Sprintf("同一用户对同一卡种连续 %d 次未中，下一次必中，命中后该卡种的计数清零。", capture.PityMisses)},
	}
	for _, card := range cfg.Cards {
		progress, ok := states[card.No]
		if !ok {
			progress.State = DexUnseen
		}
		if progress.State == DexOwned {
			dex.Owned++
		}
		dex.Cards = append(dex.Cards, dexCard{Card: card, State: progress.State, PityMisses: progress.PityMisses})
	}
	return dex, nil
}
