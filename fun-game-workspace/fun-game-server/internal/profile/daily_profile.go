package profile

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// DailyUpdate contains the settings the learner can save during onboarding or later.
type DailyUpdate struct {
	Role      *string `json:"role"`
	Grade     *int    `json:"grade"`
	BookID    *string `json:"bookId"`
	TrainerID *string `json:"trainerId"`
	SkinID    *string `json:"skinId"`
	Nickname  *string `json:"nickname"`
}

type DailyProfile struct {
	Role                string               `json:"role"`
	Grade               *int                 `json:"grade"`
	BookID              *string              `json:"bookId"`
	TrainerID           *string              `json:"trainerId"`
	SkinID              *string              `json:"skinId"`
	Nickname            *string              `json:"nickname"`
	OnboardingStep      int                  `json:"onboardingStep"`
	ExperimentGroup     string               `json:"experimentGroup"`
	MembershipTier      *string              `json:"membershipTier"`
	MembershipExpiresAt *time.Time           `json:"membershipExpiresAt"`
	ActiveSprite        *ActiveSpriteSummary `json:"activeSprite"`
}

type ActiveSpriteSummary struct {
	SpriteID  string `json:"spriteId"`
	SpeciesNo int    `json:"speciesNo"`
	Level     int    `json:"level"`
	XP        int64  `json:"xp"`
	Questions int64  `json:"questions"`
}

type DailyRepo interface {
	GetDaily(ctx context.Context, uid int64) (*DailyProfile, error)
	SaveDaily(ctx context.Context, uid int64, update DailyUpdate, initialGroup string, contentVersion int) (*DailyProfile, error)
}

type pgRepo struct{ db *pgxpool.Pool }

func NewDailyPGRepo(db *pgxpool.Pool) DailyRepo { return &pgRepo{db: db} }

// Use the same snapshot for the selected sprite and its current progress,
// including when returning a just-saved profile.
const selectDaily = `SELECT p.role, p.grade, p.book_id, p.trainer_id, p.skin_id, p.nickname,
    p.onboarding_step, p.experiment_group, p.membership_tier, p.membership_expires_at,
    (SELECT jsonb_build_object('spriteId', s.sprite_id, 'speciesNo', s.species_no,
                               'level', s.level, 'xp', s.xp, 'questions', s.questions)
     FROM fp.fp_sprite s
     WHERE p.experiment_group = 'full' AND s.user_id = p.user_id
       AND s.sprite_id = p.active_sprite AND s.status = 'normal')
    FROM fp.fp_practice_profile AS p WHERE p.user_id=$1`

func scanDaily(row pgx.Row) (*DailyProfile, error) {
	var p DailyProfile
	err := row.Scan(&p.Role, &p.Grade, &p.BookID, &p.TrainerID, &p.SkinID, &p.Nickname,
		&p.OnboardingStep, &p.ExperimentGroup, &p.MembershipTier, &p.MembershipExpiresAt, &p.ActiveSprite)
	if err != nil {
		return nil, err
	}
	return &p, nil
}

func (r *pgRepo) GetDaily(ctx context.Context, uid int64) (*DailyProfile, error) {
	p, err := scanDaily(r.db.QueryRow(ctx, selectDaily, uid))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return p, err
}

var errBookUnavailable = errors.New("textbook is not open in the selected content release")

// The unique user key serializes first saves and preserves the initial group.
func saveDailySettings(ctx context.Context, tx pgx.Tx, uid int64, u DailyUpdate, initialGroup string, contentVersion int) error {
	if u.BookID != nil {
		var open bool
		err := tx.QueryRow(ctx, `SELECT is_open FROM fp.fp_textbook
			WHERE book_id=$1 AND version <= $2 ORDER BY version DESC LIMIT 1`,
			*u.BookID, contentVersion).Scan(&open)
		if errors.Is(err, pgx.ErrNoRows) || (err == nil && !open) {
			return errBookUnavailable
		}
		if err != nil {
			return err
		}
	}
	_, err := tx.Exec(ctx, `
	INSERT INTO fp.fp_practice_profile AS p
	    (user_id, role, grade, book_id, trainer_id, skin_id, nickname, experiment_group)
	VALUES ($1, COALESCE($2, 'student'), $3, $4, $5, $6, $7, $8)
	ON CONFLICT (user_id) DO UPDATE SET
	    role = COALESCE($2, p.role), grade = COALESCE(EXCLUDED.grade, p.grade),
	    book_id = COALESCE(EXCLUDED.book_id, p.book_id),
	    trainer_id = COALESCE(EXCLUDED.trainer_id, p.trainer_id),
	    skin_id = COALESCE(EXCLUDED.skin_id, p.skin_id),
	    nickname = COALESCE(EXCLUDED.nickname, p.nickname)`,
		uid, u.Role, u.Grade, u.BookID, u.TrainerID, u.SkinID, u.Nickname, initialGroup)
	return err
}

func (r *pgRepo) SaveDaily(ctx context.Context, uid int64, u DailyUpdate, initialGroup string, contentVersion int) (*DailyProfile, error) {
	var p *DailyProfile
	err := pgx.BeginFunc(ctx, r.db, func(tx pgx.Tx) error {
		if err := saveDailySettings(ctx, tx, uid, u, initialGroup, contentVersion); err != nil {
			return err
		}
		var err error
		// The upsert may have waited for the first grant and profile insert.
		// Read at a fresh snapshot while we still hold the profile lock.
		p, err = scanDaily(tx.QueryRow(ctx, selectDaily, uid))
		return err
	})
	if err != nil {
		return nil, err
	}
	return p, nil
}
