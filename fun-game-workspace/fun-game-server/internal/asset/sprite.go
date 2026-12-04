package asset

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"xueba.local/server/internal/explore"
	"xueba.local/server/internal/platform/id"
)

var (
	ErrSpriteSourceConflict = errors.New("sprite source already used for a different grant")
	ErrSpriteUnavailable    = errors.New("sprite is missing, consumed or belongs to another user")
)

// GrantSprite records a new individual and its first ownership in the caller's
// transaction. Replaying its global source key returns the original sprite ID,
// including after that sprite has been consumed.
func GrantSprite(ctx context.Context, tx pgx.Tx, userID int64, speciesNo int, sourceType, sourceRef string, at time.Time) (string, error) {
	if userID <= 0 || !explore.ValidCompanionNo(speciesNo) || strings.TrimSpace(sourceRef) == "" || at.IsZero() {
		return "", errors.New("invalid sprite grant")
	}
	spriteID, err := id.New()
	if err != nil {
		return "", err
	}
	tag, err := tx.Exec(ctx, `
		INSERT INTO fp.fp_sprite(sprite_id, user_id, species_no, source_type, source_ref, obtained_at)
		VALUES ($1, $2, $3, $4, $5, $6)
		ON CONFLICT (source_type, source_ref) DO NOTHING`,
		spriteID, userID, speciesNo, sourceType, sourceRef, at)
	if err != nil {
		return "", err
	}
	if tag.RowsAffected() == 0 {
		// A separate READ COMMITTED statement sees a concurrent winner
		// even when it committed after our INSERT acquired its snapshot.
		err := tx.QueryRow(ctx, `
			SELECT sprite_id FROM fp.fp_sprite
			WHERE source_type=$1 AND source_ref=$2 AND user_id=$3 AND species_no=$4`,
			sourceType, sourceRef, userID, speciesNo).Scan(&spriteID)
		if errors.Is(err, pgx.ErrNoRows) {
			return "", ErrSpriteSourceConflict
		}
		if err != nil {
			return "", err
		}
		return spriteID, nil
	}
	if err := MarkOwned(ctx, tx, userID, speciesNo, at); err != nil {
		return "", err
	}
	return spriteID, nil
}

type ExperienceResult struct {
	LevelBefore int
	XPBefore    int64
	Level       int
	XP          int64 // Balance within the current level.
	Granted     int64 // Actual reward accepted before the level cap.
	MaxLevel    bool
}

// AddExperience uses LevelXP from the caller's validated rules snapshot. The
// sprite lock serializes settlement against other rewards and consumption.
func AddExperience(ctx context.Context, tx pgx.Tx, userID int64, spriteID string, amount int64, levelXP []int) (ExperienceResult, error) {
	if amount < 0 || len(levelXP) == 0 {
		return ExperienceResult{}, errors.New("invalid experience award or level costs")
	}
	var level int
	var xp int64
	err := tx.QueryRow(ctx, `
		SELECT level, xp FROM fp.fp_sprite
		WHERE user_id=$1 AND sprite_id=$2 AND status='normal' FOR UPDATE`,
		userID, spriteID).Scan(&level, &xp)
	if errors.Is(err, pgx.ErrNoRows) {
		return ExperienceResult{}, ErrSpriteUnavailable
	}
	if err != nil {
		return ExperienceResult{}, err
	}
	result := ExperienceResult{LevelBefore: level, XPBefore: xp, Level: level, XP: xp, MaxLevel: level > len(levelXP)}
	if result.MaxLevel {
		return result, nil
	}
	for result.Level <= len(levelXP) {
		cost := int64(levelXP[result.Level-1])
		if cost <= 0 {
			return ExperienceResult{}, errors.New("level cost must be positive")
		}
		// A hot reload can lower this level's cost below the stored XP.
		// Carry existing XP forward before charging any of today's award.
		if result.XP < cost {
			used := min(amount-result.Granted, cost-result.XP)
			result.XP += used
			result.Granted += used
			if result.XP < cost {
				break
			}
		}
		result.XP -= cost
		result.Level++
	}
	if result.Level > len(levelXP) {
		result.MaxLevel = true
		result.XP = 0
	}
	if result.Level != level || result.XP != xp {
		_, err := tx.Exec(ctx, "UPDATE fp.fp_sprite SET level=$2, xp=$3 WHERE sprite_id=$1",
			spriteID, result.Level, result.XP)
		if err != nil {
			return ExperienceResult{}, err
		}
	}
	return result, nil
}

func AddQuestions(ctx context.Context, tx pgx.Tx, userID int64, spriteID string, count int64) error {
	if count < 0 {
		return errors.New("question count cannot be negative")
	}
	tag, err := tx.Exec(ctx, `
		UPDATE fp.fp_sprite SET questions=questions+$3
		WHERE user_id=$1 AND sprite_id=$2 AND status='normal'`, userID, spriteID, count)
	if err == nil && tag.RowsAffected() == 0 {
		return ErrSpriteUnavailable
	}
	return err
}

// ConsumeSprite retains the source key and dex history. The caller checks its
// exchange rules within the same transaction before consuming the materials.
func ConsumeSprite(ctx context.Context, tx pgx.Tx, userID int64, spriteID string) error {
	// Take the same row lock as SetActive first. Reading the profile in a
	// subsequent READ COMMITTED statement sees a selection that committed
	// while we waited for this sprite.
	if err := lockNormalSprite(ctx, tx, userID, spriteID); err != nil {
		return err
	}
	tag, err := tx.Exec(ctx, `
		UPDATE fp.fp_sprite SET status='consumed' WHERE user_id=$1 AND sprite_id=$2
		AND NOT EXISTS (SELECT 1 FROM fp.fp_practice_profile WHERE user_id=$1 AND active_sprite=$2)`, userID, spriteID)
	if err == nil && tag.RowsAffected() == 0 {
		return ErrSpriteUnavailable
	}
	return err
}
