package asset

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

func Test04CallerRollbackRestoresAllAssetsTogether(t *testing.T) {
	ctx := context.Background()
	pool := testPool04(t)
	uid := newUser04(t, pool)
	id := starter04(t, pool, uid)
	at := time.Now()
	inTx04(t, pool, func(tx pgx.Tx) error {
		if _, err := ChangeBalls(ctx, tx, uid, BallAdvanced, 2, "starter", "onboard:ball", at); err != nil {
			return err
		}
		return SetPity(ctx, tx, uid, 130, 3)
	})
	costs := levelCosts04(t)
	abort := errors.New("caller rejected settlement")
	err := pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		if _, err := ChangeBalls(ctx, tx, uid, BallAdvanced, -1, "capture", "capture:0", at); err != nil {
			return err
		}
		if _, err := GrantSprite(ctx, tx, uid, 130, "capture", strconv.FormatInt(uid, 10)+":0", at); err != nil {
			return err
		}
		if err := SetPity(ctx, tx, uid, 130, 0); err != nil {
			return err
		}
		if _, err := AddExperience(ctx, tx, uid, id, 120, costs); err != nil {
			return err
		}
		if err := AddQuestions(ctx, tx, uid, id, 4); err != nil {
			return err
		}
		if err := ConsumeSprite(ctx, tx, uid, id); err != nil {
			return err
		}
		return abort
	})
	if !errors.Is(err, abort) {
		t.Fatalf("expected caller rollback, got %v", err)
	}
	// Read committed state from outside the transaction, including the untouched
	// starter's dex entry and the single original credit.
	for _, check := range []struct {
		query string
		want  int64
	}{
		{"SELECT count(*) FROM fp.fp_sprite WHERE user_id=$1", 1},
		{"SELECT count(*) FROM fp.fp_sprite WHERE user_id=$1 AND status='normal' AND level=1 AND xp=0 AND questions=0", 1},
		{"SELECT count(*) FROM fp.fp_sprite_dex WHERE user_id=$1", 1},
		{"SELECT count(*) FROM fp.fp_sprite_dex WHERE user_id=$1 AND species_no=129 AND first_owned_at IS NOT NULL", 1},
		{"SELECT balance FROM fp.fp_ball_balance WHERE user_id=$1 AND ball_kind='advanced'", 2},
		{"SELECT count(*) FROM fp.fp_asset_ledger WHERE user_id=$1", 1},
		{"SELECT misses FROM fp.fp_capture_pity WHERE user_id=$1 AND species_no=130", 3},
	} {
		var got int64
		if err := pool.QueryRow(ctx, check.query, uid).Scan(&got); err != nil || got != check.want {
			t.Errorf("%s: got %d, want %d, err=%v", check.query, got, check.want, err)
		}
	}
	// A rolled-back operation leaves its business key available for retry.
	inTx04(t, pool, func(tx pgx.Tx) error {
		balance, err := ChangeBalls(ctx, tx, uid, BallAdvanced, -1, "capture", "capture:0", at)
		if err == nil && balance != 1 {
			return fmt.Errorf("retry returned balance %d, want 1", balance)
		}
		return err
	})
}
