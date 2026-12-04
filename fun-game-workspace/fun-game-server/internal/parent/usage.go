package parent

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"xueba.local/server/internal/platform/clock"
)

type allowance struct {
	Control
	ExtensionDay    string `json:"extensionDay"`
	ExtendedMinutes int    `json:"extendedMinutes"`
}

func readAllowance(ctx context.Context, tx pgx.Tx, uid int64, day string) (allowance, error) {
	a := allowance{Control: DefaultControl(), ExtensionDay: day}
	err := tx.QueryRow(ctx, `SELECT settings, CASE WHEN extension_day=$2::date THEN extended_minutes ELSE 0 END
		FROM fp.fp_parent_control WHERE user_id=$1`, uid, day).Scan(&a.Control, &a.ExtendedMinutes)
	if errors.Is(err, pgx.ErrNoRows) {
		return a, nil
	}
	return a, err
}

type usageStatus struct {
	NeedsRest bool `json:"needsRest"`
}

func (a allowance) status(usedMS int64) usageStatus {
	limitMS := (int64(a.AppDailyMinutes) + int64(a.ExtendedMinutes)) * time.Minute.Milliseconds()
	return usageStatus{NeedsRest: a.AppDailyMinutes > 0 && usedMS >= limitMS}
}

func extend(ctx context.Context, db *pgxpool.Pool, uid int64, serverClock clock.Clock, minutes int) (usageStatus, error) {
	var status usageStatus
	err := withParentLock(ctx, db, uid, serverClock, func(tx pgx.Tx, now time.Time) error {
		day := clock.Day(now)
		before, err := readAllowance(ctx, tx, uid, day)
		if err != nil {
			return err
		}
		after := before
		after.ExtendedMinutes += minutes
		if _, err := tx.Exec(ctx, `INSERT INTO fp.fp_parent_control(user_id,settings,extension_day,extended_minutes)
			VALUES ($1,$2,$3::date,$4) ON CONFLICT (user_id) DO UPDATE
			SET extension_day=EXCLUDED.extension_day, extended_minutes=EXCLUDED.extended_minutes`,
			uid, after.Control, day, after.ExtendedMinutes); err != nil {
			return err
		}
		if err := writeAudit(ctx, tx, uid, now, before, after); err != nil {
			return err
		}
		var usedMS int64
		if err := tx.QueryRow(ctx, `SELECT COALESCE((SELECT app_ms FROM fp.fp_user_daily WHERE user_id=$1 AND day=$2::date),0)`,
			uid, day).Scan(&usedMS); err != nil {
			return err
		}
		status = after.status(usedMS)
		return nil
	})
	return status, err
}

func heartbeat(ctx context.Context, db *pgxpool.Pool, uid int64, serverClock clock.Clock, maxSeconds int) (usageStatus, error) {
	var status usageStatus
	err := withParentLock(ctx, db, uid, serverClock, func(tx pgx.Tx, now time.Time) error {
		// Rounding each endpoint preserves whole milliseconds across frequent heartbeats.
		now = now.Truncate(time.Millisecond)
		var last time.Time
		err := tx.QueryRow(ctx, `SELECT last_heartbeat_at FROM fp.fp_user_daily
			WHERE user_id=$1 AND last_heartbeat_at IS NOT NULL ORDER BY day DESC LIMIT 1`, uid).Scan(&last)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		start := now
		if err == nil && last.Before(now) {
			start = last.In(now.Location())
			if now.Sub(start)/time.Second >= time.Duration(maxSeconds) {
				start = now.Add(-time.Duration(maxSeconds) * time.Second)
			}
		}
		// Only the trailing capped interval counts. Attribute its parts to the
		// Shanghai days they actually occupy, including when the cap spans midnight.
		today := clock.Day(now)
		for clock.Day(start) != today {
			y, m, d := start.Date()
			midnight := time.Date(y, m, d+1, 0, 0, 0, 0, start.Location())
			if _, err := addUsage(ctx, tx, uid, clock.Day(start), midnight.Sub(start).Milliseconds(), nil); err != nil {
				return err
			}
			start = midnight
		}
		usedMS, err := addUsage(ctx, tx, uid, today, now.Sub(start).Milliseconds(), &now)
		if err != nil {
			return err
		}
		a, err := readAllowance(ctx, tx, uid, today)
		if err != nil {
			return err
		}
		status = a.status(usedMS)
		return nil
	})
	return status, err
}

// A split interval may add time to a day without a heartbeat of its own.
// GREATEST preserves the latest observation if the server clock moves back.
func addUsage(ctx context.Context, tx pgx.Tx, uid int64, day string, ms int64, heartbeatAt *time.Time) (int64, error) {
	var usedMS int64
	err := tx.QueryRow(ctx, `INSERT INTO fp.fp_user_daily AS d (user_id,day,app_ms,last_heartbeat_at)
		VALUES ($1,$2::date,$3,$4) ON CONFLICT (user_id,day) DO UPDATE
		SET app_ms=d.app_ms+EXCLUDED.app_ms, last_heartbeat_at=GREATEST(d.last_heartbeat_at,EXCLUDED.last_heartbeat_at)
		RETURNING app_ms`, uid, day, ms, heartbeatAt).Scan(&usedMS)
	return usedMS, err
}
