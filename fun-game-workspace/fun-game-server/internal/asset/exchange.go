package asset

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/httpsrv"
)

type exchangeRequest struct {
	MaterialSpriteIDs []string `json:"materialSpriteIds"`
	TargetCardNo      int      `json:"targetCardNo"`
}

type exchangeResult struct {
	SpriteID string `json:"spriteId"`
	CardNo   int    `json:"cardNo"`
}

func (c Collection) exchange(ctx context.Context, uid int64, in exchangeRequest, key string, rules *content.Store) (exchangeResult, error) {
	var result exchangeResult
	err := pgx.BeginTxFunc(ctx, c.DB, pgx.TxOptions{IsoLevel: pgx.ReadCommitted}, func(tx pgx.Tx) error {
		// Selection, practice rewards and captures take this account lock first.
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", -uid); err != nil {
			return err
		}
		var control bool
		var activeSprite string
		err := tx.QueryRow(ctx, `SELECT experiment_group='control', COALESCE(active_sprite,'')
			FROM fp.fp_practice_profile WHERE user_id=$1`, uid).Scan(&control, &activeSprite)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		if control {
			return ErrFeatureNotAvailable
		}

		// A grant retains its source key even if the awarded sprite is later consumed.
		// Look up the receipt before inspecting materials spent by the original request.
		var owner int64
		err = tx.QueryRow(ctx, `SELECT user_id, sprite_id, species_no FROM fp.fp_sprite
			WHERE source_type='exchange' AND source_ref=$1`, key).Scan(&owner, &result.SpriteID, &result.CardNo)
		if err == nil {
			if owner != uid || result.CardNo != in.TargetCardNo {
				return httpsrv.CodeIdempotencyConflict
			}
			return nil
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return err
		}

		if err := validateExchange(ctx, tx, uid, in, rules.Snapshot(), activeSprite); err != nil {
			return err
		}
		for _, id := range in.MaterialSpriteIDs {
			if err := ConsumeSprite(ctx, tx, uid, id); err != nil {
				return err
			}
		}
		result.CardNo = in.TargetCardNo
		result.SpriteID, err = GrantSprite(ctx, tx, uid, result.CardNo, "exchange", key, c.Clock.Now())
		// A different account can have committed this global key since the lookup.
		if errors.Is(err, ErrSpriteSourceConflict) {
			return httpsrv.CodeIdempotencyConflict
		}
		return err
	})
	if err != nil {
		return exchangeResult{}, err
	}
	return result, nil
}
