package asset

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"xueba.local/server/internal/explore"
)

// MarkSeen records an encounter at the caller's server time.
func MarkSeen(ctx context.Context, tx pgx.Tx, userID int64, speciesNo int, at time.Time) error {
	return updateDex(ctx, tx, userID, speciesNo, at, false)
}

// MarkOwned records acquisition, which also counts as seeing the species.
func MarkOwned(ctx context.Context, tx pgx.Tx, userID int64, speciesNo int, at time.Time) error {
	return updateDex(ctx, tx, userID, speciesNo, at, true)
}

func updateDex(ctx context.Context, tx pgx.Tx, userID int64, speciesNo int, at time.Time, owned bool) error {
	if userID <= 0 || !explore.ValidCompanionNo(speciesNo) || at.IsZero() {
		return errors.New("invalid dex entry")
	}
	// LEAST ignores NULL in PostgreSQL. A later sighting cannot erase ownership,
	// and transactions that commit out of order still retain the first timestamps.
	_, err := tx.Exec(ctx, `INSERT INTO fp.fp_sprite_dex AS d (user_id, species_no, first_seen_at, first_owned_at)
		VALUES ($1, $2, $3, CASE WHEN $4 THEN $3::timestamptz END)
		ON CONFLICT (user_id, species_no) DO UPDATE SET
			first_seen_at = LEAST(d.first_seen_at, EXCLUDED.first_seen_at),
			first_owned_at = LEAST(d.first_owned_at, EXCLUDED.first_owned_at)`, userID, speciesNo, at, owned)
	return err
}
