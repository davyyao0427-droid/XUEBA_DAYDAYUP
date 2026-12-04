package funrun

import (
	"context"
	"crypto/rand"
	"encoding/binary"
	"errors"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"xueba.local/server/internal/asset"
	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/profile"
)

var errCaptureUnavailable = errors.New("capture unavailable")

type captureResult struct {
	Slot        int     `json:"slot"`
	BallKind    string  `json:"ballKind"`
	Probability float64 `json:"probability"`
	Roll        float64 `json:"roll"`
	Pity        bool    `json:"pity"`
	Hit         bool    `json:"hit"`
	SpriteID    *string `json:"spriteId"`
}

// A float64 can represent each of these 2^53 equally likely values exactly.
func secureRoll() (float64, error) {
	var bytes [8]byte
	if _, err := rand.Read(bytes[:]); err != nil {
		return 0, err
	}
	return float64(binary.BigEndian.Uint64(bytes[:])>>11) / (1 << 53), nil
}

func capture(ctx context.Context, db *pgxpool.Pool, uid int64, runID string, slot int, ballKind string, rules *content.Store, serverClock clock.Clock, roll func() (float64, error)) (captureResult, error) {
	var result captureResult
	err := pgx.BeginTxFunc(ctx, db, pgx.TxOptions{IsoLevel: pgx.ReadCommitted}, func(tx pgx.Tx) error {
		// Take the same account lock as startRun and ChangeBalls before locking
		// the run. A waiting retry then sees the first throw's committed audit.
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", -uid); err != nil {
			return err
		}
		var started, expires time.Time
		var ended bool
		var encounters []Encounter
		var group string
		err := tx.QueryRow(ctx, `SELECT r.started_at, r.expires_at, r.ended_at IS NOT NULL,
			r.encounters, p.experiment_group FROM fp.fp_run r
			JOIN fp.fp_practice_profile p ON p.user_id=r.user_id
			WHERE r.user_id=$1 AND r.run_id=$2 FOR UPDATE OF r`, uid, runID).
			Scan(&started, &expires, &ended, &encounters, &group)
		if errors.Is(err, pgx.ErrNoRows) {
			return errCaptureUnavailable
		}
		if err != nil {
			return err
		}
		if group == profile.ControlGroup {
			return asset.ErrFeatureNotAvailable
		}
		if slot < 0 || slot >= len(encounters) {
			return errCaptureUnavailable
		}
		tier := rules.Snapshot().Tiers["free"]
		var multiplier float64
		switch ballKind {
		case "normal":
			multiplier = tier.Capture.BallMultiplier.Normal
		case asset.BallAdvanced:
			multiplier = tier.Capture.BallMultiplier.Advanced
		case asset.BallMaster:
			multiplier = tier.Capture.BallMultiplier.Master
		default:
			return errCaptureUnavailable
		}

		err = tx.QueryRow(ctx, `SELECT slot, ball_kind, probability, roll, pity, hit, sprite_id
			FROM fp.fp_run_capture WHERE run_id=$1 AND slot=$2`, runID, slot).
			Scan(&result.Slot, &result.BallKind, &result.Probability, &result.Roll, &result.Pity, &result.Hit, &result.SpriteID)
		if !errors.Is(err, pgx.ErrNoRows) {
			return err // Includes a successful replay, even after the run has closed.
		}
		now := serverClock.Now()
		if ended || !now.Before(expires) || now.Sub(started).Seconds() < float64(tier.MinCaptureSeconds) {
			return errCaptureUnavailable
		}
		encounter := encounters[slot]
		result, err = resolveCapture(ctx, tx, uid, runID, encounter, ballKind, multiplier, tier.Capture, now, roll)
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `INSERT INTO fp.fp_run_capture
			(run_id,slot,ball_kind,probability,roll,pity,hit,sprite_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
			runID, slot, result.BallKind, result.Probability, result.Roll, result.Pity, result.Hit, result.SpriteID)
		return err
	})
	if err != nil {
		return captureResult{}, err
	}
	return result, nil
}

func resolveCapture(ctx context.Context, tx pgx.Tx, uid int64, runID string, encounter Encounter, ballKind string, multiplier float64, rules content.Capture, now time.Time, roll func() (float64, error)) (captureResult, error) {
	result := captureResult{Slot: encounter.Slot, BallKind: ballKind}
	key := runID + ":" + strconv.Itoa(encounter.Slot)
	if ballKind != "normal" {
		if _, err := asset.ChangeBalls(ctx, tx, uid, ballKind, -1, "capture", key, now); err != nil {
			return result, err
		}
	}

	misses, err := asset.PityForUpdate(ctx, tx, uid, encounter.CardNo)
	if err != nil {
		return result, err
	}
	var base float64
	switch encounter.Rarity {
	case "R":
		base = rules.Base.R
	case "SR":
		base = rules.Base.SR
	case "SSR":
		base = rules.Base.SSR
	default:
		return result, errors.New("unknown encounter rarity")
	}
	result.Probability = min(rules.MaxProbability, max(rules.MinProbability, base*multiplier))
	result.Pity = misses >= int64(rules.PityMisses)
	if result.Pity || encounter.Guaranteed {
		result.Probability = 1
	}
	result.Roll, err = roll()
	if err != nil {
		return result, err
	}
	result.Hit = result.Roll < result.Probability
	if result.Hit {
		spriteID, err := asset.GrantSprite(ctx, tx, uid, encounter.CardNo, "capture", key, now)
		if err != nil {
			return result, err
		}
		result.SpriteID = &spriteID
		misses = 0
	} else {
		if err := asset.MarkSeen(ctx, tx, uid, encounter.CardNo, now); err != nil {
			return result, err
		}
		misses++
	}
	return result, asset.SetPity(ctx, tx, uid, encounter.CardNo, misses)
}
