package practice

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"xueba.local/server/internal/asset"
	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/profile"
)

type settlementResult struct {
	roundAssessment
	XP                int64               `json:"xp"`
	AdvancedBalls     int                 `json:"advancedBalls"`
	SpriteID          string              `json:"spriteId,omitempty"`
	LevelBefore       int                 `json:"levelBefore,omitempty"`
	LevelAfter        int                 `json:"levelAfter,omitempty"`
	XPBefore          int64               `json:"xpBefore"`
	XPAfter           int64               `json:"xpAfter"`
	MaxLevel          bool                `json:"maxLevel"`
	SpriteUnavailable bool                `json:"spriteUnavailable"`
	DailyCapReached   bool                `json:"dailyCapReached"`
	CheckedIn         bool                `json:"checkedIn"`
	MilestoneRewards  []content.Milestone `json:"milestoneRewards"`
}

type settlingSession struct {
	practiceSession
	userID       int64
	version      int
	unitNo       int
	startedAt    time.Time
	group        string
	activeSprite string
}

func settleSession(ctx context.Context, tx pgx.Tx, uid int64, group, id string, rules *content.Store, serverClock clock.Clock) (json.RawMessage, error) {
	// Serialize starts, day changes, active sprite selections and rewards for
	// this account. The session row lock also serializes progress uploads.
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", -uid); err != nil {
		return nil, err
	}
	var s settlingSession
	s.SessionID, s.userID = id, uid
	var status string
	var receipt json.RawMessage
	err := tx.QueryRow(ctx, `SELECT s.status, s.settlement_result, s.started_at, s.type,
		s.version, s.book_id, s.unit_no, s.unit_id, COALESCE(s.day_no,0), COALESCE(s.level_no,0), s.questions, s.opponent,
		COALESCE(p.experiment_group, $3), COALESCE(p.active_sprite, '')
		FROM fp.fp_practice_session s LEFT JOIN fp.fp_practice_profile p USING (user_id)
		WHERE s.session_id=$1 AND s.user_id=$2 FOR UPDATE OF s`, id, uid, group).
		Scan(&status, &receipt, &s.startedAt, &s.Type, &s.version, &s.BookID, &s.unitNo,
			&s.UnitID, &s.DayNo, &s.LevelNo, &s.Questions, &s.Opponent, &s.group, &s.activeSprite)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errInvalidProgress
	}
	if err != nil {
		return nil, err
	}
	if status == "settled" {
		if len(receipt) == 0 {
			return nil, errors.New("settled practice session has no receipt")
		}
		return receipt, nil
	}
	if status != "active" {
		return nil, errInvalidProgress
	}

	now := serverClock.Now()
	day := clock.Day(now)
	tier := rules.Snapshot().Tiers["free"]
	assessment, err := readAssessment(ctx, tx, id, s.Questions, s.Opponent, tier)
	if err != nil {
		return nil, err
	}
	// Each submitted duration may have been rounded up to a whole millisecond.
	// Offline gaps and pauses can make wall time longer than the sum of attempts.
	sessionTime := now.Sub(s.startedAt)
	if sessionTime < 0 || assessment.ElapsedMS-int64(assessment.Attempts) > sessionTime.Milliseconds() {
		return nil, errInvalidProgress
	}
	result := settlementResult{roundAssessment: assessment, MilestoneRewards: []content.Milestone{}}
	var totals dailyPracticeTotals
	err = tx.QueryRow(ctx, `SELECT xp_earned, daily_pk_count, replay_pk_count, onboarding_count, vocab_count
		FROM fp.fp_user_daily WHERE user_id=$1 AND day=$2::date FOR UPDATE`, uid, day).
		Scan(&totals.xp, &totals.daily, &totals.replay, &totals.onboarding, &totals.vocab)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}

	if result.Valid {
		reward, err := totals.complete(ctx, tx, s, tier.Rewards)
		if err != nil {
			return nil, err
		}
		if s.group != profile.ControlGroup {
			remaining := max(int64(0), int64(tier.DailyXPCap)-totals.xp)
			if err := applyPracticeAward(ctx, tx, s, tier, now, reward, remaining, &result); err != nil {
				return nil, err
			}
			totals.xp += result.XP
			result.DailyCapReached = totals.xp >= int64(tier.DailyXPCap)
		}
		if s.Type == dailyPK {
			if err := checkIn(ctx, tx, s, now, tier.Milestones, &result); err != nil {
				return nil, err
			}
		}
		if err := recordMistakes(ctx, tx, uid, id, now); err != nil {
			return nil, err
		}
	}
	const maxStudyTime = 30 * time.Minute
	studyTime := min(sessionTime, maxStudyTime)
	_, err = tx.Exec(ctx, `INSERT INTO fp.fp_user_daily AS d
		(user_id,day,xp_earned,daily_pk_count,replay_pk_count,onboarding_count,vocab_count,study_ms,plan_completed)
		VALUES ($1,$2::date,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (user_id,day) DO UPDATE SET
		xp_earned=EXCLUDED.xp_earned, daily_pk_count=EXCLUDED.daily_pk_count,
		replay_pk_count=EXCLUDED.replay_pk_count, onboarding_count=EXCLUDED.onboarding_count,
		vocab_count=EXCLUDED.vocab_count, study_ms=d.study_ms+EXCLUDED.study_ms, plan_completed=d.plan_completed OR EXCLUDED.plan_completed`,
		uid, day, totals.xp, totals.daily, totals.replay, totals.onboarding, totals.vocab, studyTime.Milliseconds(), result.CheckedIn)
	if err != nil {
		return nil, err
	}
	err = tx.QueryRow(ctx, `UPDATE fp.fp_practice_session SET status='settled',
		settled_at=$2, settlement_result=$3 WHERE session_id=$1 RETURNING settlement_result`,
		id, now, result).Scan(&receipt)
	return receipt, err
}

type dailyPracticeTotals struct {
	xp                               int64
	daily, replay, onboarding, vocab int
}

// The caller has validated the round and holds the account lock.
func (d *dailyPracticeTotals) complete(ctx context.Context, tx pgx.Tx, s settlingSession, rewards content.LearningRewards) (content.Reward, error) {
	switch s.Type {
	case dailyPK:
		d.daily++
		if d.daily <= rewards.DailyPK.DailyLimit {
			return rewards.DailyPK, nil
		}
	case replayPK:
		d.replay++
		if d.replay <= rewards.ReplayPK.DailyLimit {
			return rewards.ReplayPK, nil
		}
	case onboarding:
		d.onboarding++
		// The session start enforces the one-time onboarding round.
		return content.Reward{XP: rewards.OnboardingXP}, nil
	case vocab:
		advanced, err := completeVocabLevel(ctx, tx, s)
		if err != nil || !advanced {
			return content.Reward{}, err
		}
		d.vocab++
		if d.vocab <= rewards.Vocabulary.DailyLimit {
			return rewards.Vocabulary, nil
		}
	}
	return content.Reward{}, nil
}

func applyPracticeAward(ctx context.Context, tx pgx.Tx, s settlingSession, tier content.Tier, at time.Time, reward content.Reward, remaining int64, result *settlementResult) error {
	if s.activeSprite == "" {
		result.SpriteUnavailable = true
	} else {
		amount := min(int64(reward.XP), remaining)
		exp, err := asset.AddExperience(ctx, tx, s.userID, s.activeSprite, amount, tier.LevelXP)
		switch {
		case errors.Is(err, asset.ErrSpriteUnavailable):
			result.SpriteUnavailable = true
		case err != nil:
			return err
		default:
			result.SpriteID, result.MaxLevel, result.XP = s.activeSprite, exp.MaxLevel, exp.Granted
			result.LevelBefore, result.LevelAfter = exp.LevelBefore, exp.Level
			result.XPBefore, result.XPAfter = exp.XPBefore, exp.XP
			if err := asset.AddQuestions(ctx, tx, s.userID, s.activeSprite, int64(result.Attempts)); err != nil {
				return err
			}
		}
	}
	result.AdvancedBalls = reward.AdvancedBalls
	if reward.AdvancedBalls > 0 {
		_, err := asset.ChangeBalls(ctx, tx, s.userID, asset.BallAdvanced, int64(reward.AdvancedBalls),
			"practice", "practice:"+s.SessionID, at)
		return err
	}
	return nil
}
