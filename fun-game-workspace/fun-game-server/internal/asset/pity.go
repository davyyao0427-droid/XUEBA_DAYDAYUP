package asset

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"xueba.local/server/internal/explore"
)

// PityForUpdate returns the miss count and holds the row lock through the
// caller's decision and SetPity, including concurrent first attempts at a species.
func PityForUpdate(ctx context.Context, tx pgx.Tx, userID int64, speciesNo int) (int64, error) {
	if userID <= 0 || !explore.ValidCompanionNo(speciesNo) {
		return 0, errors.New("invalid pity entry")
	}
	_, err := tx.Exec(ctx, `INSERT INTO fp.fp_capture_pity (user_id, species_no)
		VALUES ($1, $2) ON CONFLICT (user_id, species_no) DO NOTHING`, userID, speciesNo)
	if err != nil {
		return 0, err
	}
	var misses int64
	err = tx.QueryRow(ctx, `SELECT misses FROM fp.fp_capture_pity
		WHERE user_id=$1 AND species_no=$2 FOR UPDATE`, userID, speciesNo).Scan(&misses)
	return misses, err
}

// SetPity records the miss count for the same user and species, including a reset to zero.
func SetPity(ctx context.Context, tx pgx.Tx, userID int64, speciesNo int, misses int64) error {
	if userID <= 0 || !explore.ValidCompanionNo(speciesNo) || misses < 0 {
		return errors.New("invalid pity entry")
	}
	_, err := tx.Exec(ctx, `INSERT INTO fp.fp_capture_pity (user_id, species_no, misses)
		VALUES ($1, $2, $3) ON CONFLICT (user_id, species_no) DO UPDATE SET misses=EXCLUDED.misses`,
		userID, speciesNo, misses)
	return err
}
