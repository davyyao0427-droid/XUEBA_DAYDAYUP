package explore

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5/pgxpool"
)

var errSkinLocked = errors.New("skin not owned")

type store struct{ db *pgxpool.Pool }

func (s store) get(ctx context.Context, uid int64) (loadout, error) {
	// Legacy profiles have a chosen avatar but no forest selection. An entitlement can arrive first.
	const query = `SELECT COALESCE(l.trainer_id,
                    CASE WHEN p.avatar_id ~ '^av_(blue|orange|green|purple)_(classic|knight)$'
                         THEN split_part(p.avatar_id, '_', 2) ELSE 'blue' END),
                 l.equipped_skin, COALESCE(l.knight_owned,false), COALESCE(l.companion_no,174)
               FROM (VALUES ($1::bigint)) AS u(id)
               LEFT JOIN fp.fp_user_profile p ON p.user_id=u.id
               LEFT JOIN fp.fp_explore_loadout l ON l.user_id=u.id`
	out := loadout{Version: 1}
	var knight bool
	err := s.db.QueryRow(ctx, query, uid).Scan(&out.Trainer.ID, &out.Trainer.EquippedSkin, &knight, &out.Companion.No)
	out.Trainer.OwnedSkins = []string{"classic"}
	if knight {
		out.Trainer.OwnedSkins = append(out.Trainer.OwnedSkins, "knight")
	}
	return out, err
}

func (s store) save(ctx context.Context, uid int64, sel selection) error {
	// Both reward updates and selection changes lock the same row. A rejected choice rolls back
	// the first-time insert as well, and an ownership change cannot race a knight equip.
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, `INSERT INTO fp.fp_explore_loadout(user_id) VALUES($1)
                         ON CONFLICT(user_id) DO NOTHING`, uid); err != nil {
		return err
	}
	updated, err := tx.Exec(ctx, `UPDATE fp.fp_explore_loadout
                            SET trainer_id=$2, equipped_skin=$3, companion_no=$4
                            WHERE user_id=$1 AND ($3::text IS DISTINCT FROM 'knight' OR knight_owned)`,
		uid, sel.Trainer.ID, sel.Trainer.EquippedSkin, sel.Companion.No)
	if err != nil {
		return err
	}
	if updated.RowsAffected() == 0 {
		return errSkinLocked
	}
	return tx.Commit(ctx)
}

func (s store) setKnight(ctx context.Context, uid int64, owned bool) error {
	_, err := s.db.Exec(ctx, `INSERT INTO fp.fp_explore_loadout AS l(user_id,knight_owned) VALUES($1,$2)
                        ON CONFLICT(user_id) DO UPDATE SET knight_owned=EXCLUDED.knight_owned,
                          equipped_skin=CASE WHEN NOT EXCLUDED.knight_owned AND l.equipped_skin='knight'
                                             THEN NULL ELSE l.equipped_skin END`, uid, owned)
	return err
}
