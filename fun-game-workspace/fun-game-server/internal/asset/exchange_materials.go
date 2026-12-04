package asset

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"

	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/httpsrv"
)

type exchangeMaterial struct {
	ID        string
	SpeciesNo int
	Status    string
	Level     int
	XP        int64
}

// The caller holds the same account lock as capture, selection and settlement.
func validateExchange(ctx context.Context, tx pgx.Tx, uid int64, in exchangeRequest, cfg *content.Config, activeSprite string) error {
	rarities := make(map[int]string, len(cfg.Cards))
	for _, card := range cfg.Cards {
		rarities[card.No] = card.Rarity
	}
	targetRarity, ok := rarities[in.TargetCardNo]
	if !ok {
		return httpsrv.CodeBadRequest
	}
	ids := in.MaterialSpriteIDs
	if len(ids) == 0 {
		return httpsrv.CodeMaterialCount
	}
	unique := make(map[string]bool, len(ids))
	for _, id := range ids {
		if unique[id] {
			return httpsrv.CodeMaterialCount
		}
		unique[id] = true
	}

	rows, err := tx.Query(ctx, `SELECT sprite_id, species_no, status, level, xp FROM fp.fp_sprite
		WHERE user_id=$1 AND sprite_id=ANY($2) ORDER BY sprite_id FOR UPDATE`, uid, ids)
	if err != nil {
		return err
	}
	materials, err := pgx.CollectRows(rows, pgx.RowToStructByPos[exchangeMaterial])
	if err != nil {
		return err
	}
	if len(materials) != len(ids) {
		return httpsrv.CodeMaterialNotOwned
	}
	materialRarity := rarities[materials[0].SpeciesNo]
	materialSpecies := make([]int, 0, len(materials))
	for _, m := range materials {
		rarity, ok := rarities[m.SpeciesNo]
		switch {
		case !ok:
			return fmt.Errorf("species %d is missing from the practice catalog", m.SpeciesNo)
		case m.Status != "normal":
			return httpsrv.CodeMaterialConsumed
		case m.Level != 1:
			return httpsrv.CodeMaterialLevel
		case m.XP != 0:
			return httpsrv.CodeMaterialXP
		case m.ID == activeSprite:
			return httpsrv.CodeMaterialActive
		case rarity != materialRarity:
			return httpsrv.CodeMaterialRarity
		}
		materialSpecies = append(materialSpecies, m.SpeciesNo)
	}
	if targetRarity != materialRarity {
		return httpsrv.CodeTargetRarity
	}
	ratio := cfg.Tiers["free"].ExchangeRatio
	required := map[string]int{"R": ratio.R, "SR": ratio.SR, "SSR": ratio.SSR}
	if len(materials) != required[materialRarity] {
		return httpsrv.CodeMaterialCount
	}

	// For every species in the batch, hold one normal individual outside the
	// batch until commit. A trained or active individual also counts as retained.
	var missingCopy bool
	err = tx.QueryRow(ctx, `SELECT EXISTS (
		SELECT 1 FROM (SELECT DISTINCT unnest($2::integer[]) AS species_no) AS material
		WHERE NOT EXISTS (
			SELECT 1 FROM fp.fp_sprite s WHERE s.user_id=$1 AND s.species_no=material.species_no
			AND s.status='normal' AND s.sprite_id<>ALL($3) ORDER BY s.sprite_id LIMIT 1 FOR SHARE
		))`, uid, materialSpecies, ids).Scan(&missingCopy)
	if err != nil {
		return err
	}
	if missingCopy {
		return httpsrv.CodeMaterialLastCopy
	}

	var seen, owned bool
	err = tx.QueryRow(ctx, `SELECT
		EXISTS (SELECT 1 FROM fp.fp_sprite_dex WHERE user_id=$1 AND species_no=$2),
		EXISTS (SELECT 1 FROM fp.fp_sprite WHERE user_id=$1 AND species_no=$2 AND status='normal')`,
		uid, in.TargetCardNo).Scan(&seen, &owned)
	switch {
	case err != nil:
		return err
	case !seen:
		return httpsrv.CodeTargetUnseen
	case owned:
		return httpsrv.CodeTargetOwned
	default:
		return nil
	}
}
