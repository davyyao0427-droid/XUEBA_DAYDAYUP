package asset

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"xueba.local/server/internal/platform/clock"
)

type Collection struct {
	DB    *pgxpool.Pool
	Clock clock.Clock
}

type OwnedSprite struct {
	SpriteID   string    `json:"spriteId"`
	SpeciesNo  int       `json:"speciesNo"`
	Level      int       `json:"level"`
	XP         int64     `json:"xp"`
	Questions  int64     `json:"questions"`
	SourceType string    `json:"sourceType"`
	ObtainedAt time.Time `json:"obtainedAt"`
	Active     bool      `json:"active"`
}

func (c Collection) ListSprites(ctx context.Context, uid int64) ([]OwnedSprite, error) {
	rows, err := c.DB.Query(ctx, `
		SELECT s.sprite_id, s.species_no, s.level, s.xp, s.questions, s.source_type,
		       s.obtained_at, COALESCE(s.sprite_id = p.active_sprite, false)
		FROM fp.fp_sprite s
		LEFT JOIN fp.fp_practice_profile p ON p.user_id=s.user_id
		WHERE s.user_id=$1 AND s.status='normal'
		ORDER BY s.obtained_at DESC, s.sprite_id`, uid)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[OwnedSprite])
}

const (
	DexUnseen = "unseen"
	DexSeen   = "seen"
	DexOwned  = "owned"
)

type dexProgress struct {
	State      string
	PityMisses int64
}

// dexProgressBySpecies returns encountered species only. Historical sightings survive
// consumption, while ownership means at least one individual remains.
func (c Collection) dexProgressBySpecies(ctx context.Context, uid int64) (map[int]dexProgress, error) {
	rows, err := c.DB.Query(ctx, `
		SELECT d.species_no, owned.species_no IS NOT NULL, COALESCE(p.misses, 0)
		FROM fp.fp_sprite_dex d
		LEFT JOIN fp.fp_capture_pity p USING (user_id, species_no)
		LEFT JOIN (SELECT DISTINCT species_no FROM fp.fp_sprite WHERE user_id=$1 AND status='normal') owned
		    ON owned.species_no=d.species_no
		WHERE d.user_id=$1`, uid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	states := make(map[int]dexProgress)
	for rows.Next() {
		var speciesNo int
		var owned bool
		progress := dexProgress{State: DexSeen}
		if err := rows.Scan(&speciesNo, &owned, &progress.PityMisses); err != nil {
			return nil, err
		}
		if owned {
			progress.State = DexOwned
		}
		states[speciesNo] = progress
	}
	return states, rows.Err()
}

type Balances struct {
	Advanced int64 `json:"advanced"`
	Master   int64 `json:"master"`
}

func (c Collection) BallBalances(ctx context.Context, uid int64) (Balances, error) {
	var b Balances
	err := c.DB.QueryRow(ctx, `
		SELECT COALESCE(MAX(balance) FILTER (WHERE ball_kind=$2), 0),
		       COALESCE(MAX(balance) FILTER (WHERE ball_kind=$3), 0)
		FROM fp.fp_ball_balance WHERE user_id=$1`, uid, BallAdvanced, BallMaster).Scan(&b.Advanced, &b.Master)
	return b, err
}

var ErrFeatureNotAvailable = errors.New("sprite features unavailable to this experiment group")

func (c Collection) SetActive(ctx context.Context, uid int64, spriteID string) error {
	return pgx.BeginFunc(ctx, c.DB, func(tx pgx.Tx) error {
		return SetActiveSprite(ctx, tx, uid, spriteID)
	})
}

// SetActiveSprite locks the target until the transaction commits, so callers
// can select a just-granted individual in the same transaction.
func SetActiveSprite(ctx context.Context, tx pgx.Tx, uid int64, spriteID string) error {
	// Settlement and selection take the account lock before any sprite lock.
	// The chosen individual stays current until its award commits.
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", -uid); err != nil {
		return err
	}
	if err := lockNormalSprite(ctx, tx, uid, spriteID); err != nil {
		return err
	}
	// Writing a new row version on a real switch makes a REPEATABLE READ
	// consumer with an older snapshot fail its sprite lock with SQLSTATE
	// 40001, even when its snapshot predates the entire profile.
	tag, err := tx.Exec(ctx, `
		WITH selected AS (
			INSERT INTO fp.fp_practice_profile AS p (user_id, active_sprite) VALUES ($1, $2)
			ON CONFLICT (user_id) DO UPDATE SET active_sprite=EXCLUDED.active_sprite
			WHERE p.experiment_group='full' AND p.active_sprite IS DISTINCT FROM EXCLUDED.active_sprite
			RETURNING active_sprite
		)
		UPDATE fp.fp_sprite SET status='normal' FROM selected WHERE sprite_id=selected.active_sprite`, uid, spriteID)
	if err != nil || tag.RowsAffected() != 0 {
		return err
	}
	// The upsert locked the existing profile but skipped the write. A
	// replay is successful; a control assignment made during the HTTP
	// group check must still deny the change.
	var enabled bool
	err = tx.QueryRow(ctx, "SELECT experiment_group='full' FROM fp.fp_practice_profile WHERE user_id=$1", uid).Scan(&enabled)
	if err == nil && !enabled {
		return ErrFeatureNotAvailable
	}
	return err
}

func lockNormalSprite(ctx context.Context, tx pgx.Tx, uid int64, spriteID string) error {
	tag, err := tx.Exec(ctx, `SELECT 1 FROM fp.fp_sprite
		WHERE user_id=$1 AND sprite_id=$2 AND status='normal' FOR UPDATE`, uid, spriteID)
	if err == nil && tag.RowsAffected() == 0 {
		return ErrSpriteUnavailable
	}
	return err
}
