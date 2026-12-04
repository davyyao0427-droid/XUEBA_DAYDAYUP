package funrun

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"xueba.local/server/internal/asset"
	"xueba.local/server/internal/content"
	"xueba.local/server/internal/parent"
	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/platform/id"
	"xueba.local/server/internal/profile"
)

type startResult struct {
	RunID           string      `json:"runId"`
	LevelMultiplier float64     `json:"levelMultiplier"`
	Encounters      []Encounter `json:"encounters"`
	RulesVersion    int         `json:"rulesVersion"`
}

func startRun(ctx context.Context, db *pgxpool.Pool, uid int64, rules *content.Store, serverClock clock.Clock) (startResult, error) {
	var run startResult
	err := pgx.BeginTxFunc(ctx, db, pgx.TxOptions{IsoLevel: pgx.ReadCommitted}, func(tx pgx.Tx) error {
		// Use the same account lock as sprite selection and practice rewards.
		// Read the snapshot and sample the clock after any competing start commits.
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", -uid); err != nil {
			return err
		}
		var group string
		var speciesNo, level int
		var firstRun bool
		err := tx.QueryRow(ctx, `SELECT p.experiment_group, COALESCE(s.species_no, 0), COALESCE(s.level, 0),
			NOT EXISTS (SELECT FROM fp.fp_run WHERE user_id=$1 AND first_run)
			FROM fp.fp_practice_profile p
			LEFT JOIN fp.fp_sprite s ON s.sprite_id=p.active_sprite AND s.user_id=p.user_id AND s.status='normal'
			WHERE p.user_id=$1`, uid).Scan(&group, &speciesNo, &level, &firstRun)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		if group == profile.ControlGroup {
			return asset.ErrFeatureNotAvailable
		}
		now := serverClock.Now()
		if err := parent.CheckFunStart(ctx, tx, uid, now); err != nil {
			return err
		}
		if speciesNo == 0 {
			return asset.ErrSpriteUnavailable
		}

		if err := closeAccountRun(ctx, tx, uid, nil, now, nil); err != nil {
			return err
		}
		cfg := rules.Snapshot()
		tier := cfg.Tiers["free"]
		run.RunID, err = id.New()
		if err != nil {
			return err
		}
		run.LevelMultiplier = tier.LevelMultiplier(level)
		run.RulesVersion = cfg.Version
		run.Encounters = generateEncounters(run.RunID, cfg, firstRun)
		_, err = tx.Exec(ctx, `INSERT INTO fp.fp_run
			(run_id,user_id,started_at,expires_at,species_no,level,encounters,rules_version,first_run)
			VALUES ($1,$2,$3,$3::timestamptz + $4::bigint * interval '1 second',$5,$6,$7,$8,$9)`,
			run.RunID, uid, now, tier.RunTimeoutSeconds, speciesNo, level, run.Encounters, cfg.Version, firstRun)
		return err
	})
	return run, err
}
