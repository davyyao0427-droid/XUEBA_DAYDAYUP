package parent

import (
	"context"
	"errors"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/clock"
)

// Window uses Shanghai wall-clock time. A window ending before its start
// wraps past midnight; a nil window permits the whole day.
type Window struct {
	Start string `json:"start"`
	End   string `json:"end"`
}

type DaySettings struct {
	FunDailyMinutes int     `json:"funDailyMinutes"`
	AllowedWindow   *Window `json:"allowedWindow,omitempty"`
	StudyBeforePlay bool    `json:"studyBeforePlay"`
}

type Control struct {
	DaySettings
	LearningMode    string      `json:"learningMode"`
	SeparateWeekend bool        `json:"separateWeekend"`
	Weekend         DaySettings `json:"weekend"`
	AppDailyMinutes int         `json:"appDailyMinutes"`
}

func DefaultControl() Control { return Control{LearningMode: "free"} }

func (day DaySettings) valid(opt content.ParentOptions) bool {
	if !slices.Contains(opt.FunDailyMinutes, day.FunDailyMinutes) || !slices.Contains(opt.StudyBeforePlay, day.StudyBeforePlay) {
		return false
	}
	w := day.AllowedWindow
	if w == nil {
		return true
	}
	const layout = "15:04"
	if w.Start == w.End || len(w.Start) != len(layout) || len(w.End) != len(layout) {
		return false
	}
	_, startErr := time.Parse(layout, w.Start)
	_, endErr := time.Parse(layout, w.End)
	return startErr == nil && endErr == nil
}

func (c Control) valid(opt content.ParentOptions) bool {
	return slices.Contains(opt.LearningModes, c.LearningMode) && slices.Contains(opt.AppDailyMinutes, c.AppDailyMinutes) &&
		slices.Contains(opt.SeparateWeekend, c.SeparateWeekend) && c.DaySettings.valid(opt) && c.Weekend.valid(opt)
}

type controlReader interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

// Read returns the unrestricted default for accounts that have never saved settings.
func Read(ctx context.Context, db controlReader, uid int64) (Control, error) {
	var c Control
	err := db.QueryRow(ctx, "SELECT settings FROM fp.fp_parent_control WHERE user_id=$1", uid).Scan(&c)
	if errors.Is(err, pgx.ErrNoRows) {
		return DefaultControl(), nil
	}
	return c, err
}

// Serialize account changes with practice settlements, fun starts and parent edits.
// Read the server clock after acquiring the lock so waiting requests use the right day.
func withParentLock(ctx context.Context, db *pgxpool.Pool, uid int64, serverClock clock.Clock, fn func(pgx.Tx, time.Time) error) error {
	return pgx.BeginTxFunc(ctx, db, pgx.TxOptions{IsoLevel: pgx.ReadCommitted}, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", -uid); err != nil {
			return err
		}
		return fn(tx, serverClock.Now())
	})
}

func writeAudit(ctx context.Context, tx pgx.Tx, uid int64, now time.Time, before, after any) error {
	_, err := tx.Exec(ctx, `INSERT INTO fp.fp_parent_control_log(user_id,changed_at,before_settings,after_settings)
		VALUES ($1,$2,$3,$4)`, uid, now, before, after)
	return err
}

func save(ctx context.Context, db *pgxpool.Pool, uid int64, next Control, serverClock clock.Clock) error {
	return withParentLock(ctx, db, uid, serverClock, func(tx pgx.Tx, now time.Time) error {
		prev, err := Read(ctx, tx, uid)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO fp.fp_parent_control(user_id,settings) VALUES ($1,$2)
			ON CONFLICT (user_id) DO UPDATE SET settings=EXCLUDED.settings`, uid, next); err != nil {
			return err
		}
		return writeAudit(ctx, tx, uid, now, prev, next)
	})
}
