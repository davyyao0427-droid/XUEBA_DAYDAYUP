package profile

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strconv"

	"github.com/jackc/pgx/v5"

	"xueba.local/server/internal/asset"
	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/platform/httpsrv"
)

// Serialize profile progression, practice settlement and asset grants for this
// account. The receipt commits together with all effects of the accepted step.
func advanceOnboarding(ctx context.Context, tx pgx.Tx, uid int64, group string, step int, in onboardingInput, rules *content.Store, serverClock clock.Clock) (json.RawMessage, error) {
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", -uid); err != nil {
		return nil, err
	}
	var progress int
	err := tx.QueryRow(ctx, `SELECT onboarding_step, experiment_group FROM fp.fp_practice_profile
		WHERE user_id=$1 FOR UPDATE`, uid).Scan(&progress, &group)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	if group == ControlGroup && (step == starterStep || step == ballsStep) {
		return nil, httpsrv.CodeFeatureNotAvailable
	}

	cfg := rules.Snapshot()
	acceptedCard := step != starterStep || slices.Contains(cfg.Tiers["free"].StarterCards, in.cardNo)
	var receipt json.RawMessage
	if step <= progress {
		err := tx.QueryRow(ctx, `SELECT response FROM fp.fp_onboarding_receipt
			WHERE user_id=$1 AND step=$2`, uid, step).Scan(&receipt)
		// Even after a rules reload, the originally selected card can be retried.
		if err == nil && !acceptedCard {
			var saved dailyResponse
			if err := json.Unmarshal(receipt, &saved); err != nil {
				return nil, err
			}
			if saved.Profile == nil || saved.Profile.ActiveSprite == nil || saved.Profile.ActiveSprite.SpeciesNo != in.cardNo {
				return nil, httpsrv.CodeBadRequest
			}
		}
		return receipt, err
	}
	if step != progress+1 || !acceptedCard {
		return nil, httpsrv.CodeBadRequest
	}

	if err := applyOnboardingStep(ctx, tx, uid, group, step, in, cfg, serverClock); err != nil {
		return nil, err
	}

	progress = step
	if group == ControlGroup && (step == trainerStep || step == quizStep) {
		progress++ // The next step would grant a sprite or balls. Skip it permanently.
	}
	if _, err := tx.Exec(ctx, `UPDATE fp.fp_practice_profile SET onboarding_step=$2 WHERE user_id=$1`, uid, progress); err != nil {
		return nil, err
	}
	p, err := scanDaily(tx.QueryRow(ctx, selectDaily, uid))
	if err != nil {
		return nil, err
	}
	err = tx.QueryRow(ctx, `INSERT INTO fp.fp_onboarding_receipt(user_id,step,response) VALUES ($1,$2,$3)
		RETURNING response`, uid, step, dailyResponse{Profile: p}).Scan(&receipt)
	return receipt, err
}

func applyOnboardingStep(ctx context.Context, tx pgx.Tx, uid int64, group string, step int, in onboardingInput, cfg *content.Config, serverClock clock.Clock) error {
	switch step {
	case identityStep, textbookStep, trainerStep:
		return saveDailySettings(ctx, tx, uid, in.settings, group, cfg.ContentVersion)
	case starterStep:
		spriteID, err := asset.GrantSprite(ctx, tx, uid, in.cardNo, "starter", strconv.FormatInt(uid, 10), serverClock.Now())
		if err != nil {
			return err
		}
		return asset.SetActiveSprite(ctx, tx, uid, spriteID)
	case quizStep:
		// Practice allows one settlement, including an invalid round with zero XP.
		var settled bool
		err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM fp.fp_practice_session
			WHERE user_id=$1 AND type='onboarding' AND status='settled')`, uid).Scan(&settled)
		if err == nil && !settled {
			return httpsrv.CodeBadRequest
		}
		return err
	case ballsStep:
		amount := cfg.Tiers["free"].OnboardingAdvancedBalls
		if amount == 0 {
			return nil
		}
		_, err := asset.ChangeBalls(ctx, tx, uid, asset.BallAdvanced, int64(amount), "starter", "onboard:ball", serverClock.Now())
		return err
	default:
		return httpsrv.CodeBadRequest
	}
}
