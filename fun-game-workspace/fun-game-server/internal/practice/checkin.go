package practice

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"xueba.local/server/internal/asset"
	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/profile"
)

func checkIn(ctx context.Context, tx pgx.Tx, s settlingSession, at time.Time, milestones []content.Milestone, result *settlementResult) error {
	// Use the plan transition as the daily gate. Older settlements may have
	// consumed today's practice reward before check-ins were introduced.
	book := content.TextbookCard{BookID: s.BookID, Version: s.version}
	completed, err := CompletePlanDay(ctx, tx, s.userID, book, s.unitNo, s.DayNo, at)
	if err != nil || !completed {
		return err
	}
	result.CheckedIn = true
	var total int
	err = tx.QueryRow(ctx, `INSERT INTO fp.fp_streak AS st
		(user_id, consecutive_days, total_days, last_checkin) VALUES ($1,1,1,$2::date)
		ON CONFLICT (user_id) DO UPDATE SET
			consecutive_days=CASE WHEN st.last_checkin=EXCLUDED.last_checkin-1 THEN st.consecutive_days+1 ELSE 1 END,
			total_days=st.total_days+1, last_checkin=EXCLUDED.last_checkin
		WHERE st.last_checkin < EXCLUDED.last_checkin
		RETURNING total_days`, s.userID, clock.Day(at)).Scan(&total)
	if err != nil || s.group == profile.ControlGroup {
		return err
	}
	for _, milestone := range milestones {
		if milestone.Day == total {
			tag, err := tx.Exec(ctx, `UPDATE fp.fp_streak SET claimed_milestones=array_append(claimed_milestones,$2)
				WHERE user_id=$1 AND NOT ($2=ANY(claimed_milestones))`, s.userID, total)
			if err != nil || tag.RowsAffected() == 0 {
				return err
			}
			if err := grantMilestone(ctx, tx, s.userID, milestone, at); err != nil {
				return err
			}
			result.MilestoneRewards = append(result.MilestoneRewards, milestone)
			break
		}
	}
	return nil
}

func grantMilestone(ctx context.Context, tx pgx.Tx, uid int64, reward content.Milestone, at time.Time) error {
	for _, balls := range []struct {
		kind  string
		count int
	}{{asset.BallAdvanced, reward.AdvancedBalls}, {asset.BallMaster, reward.MasterBalls}} {
		if balls.count > 0 {
			key := fmt.Sprintf("milestone:%d:%s", reward.Day, balls.kind)
			if _, err := asset.ChangeBalls(ctx, tx, uid, balls.kind, int64(balls.count), "milestone", key, at); err != nil {
				return err
			}
		}
	}
	if reward.CardNo != 0 {
		ref := fmt.Sprintf("%d:%d", uid, reward.Day)
		_, err := asset.GrantSprite(ctx, tx, uid, reward.CardNo, "milestone", ref, at)
		return err
	}
	return nil
}
