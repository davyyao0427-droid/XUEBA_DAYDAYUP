package profile_test

import (
	"context"
	"os"
	"reflect"
	"strconv"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"xueba.local/server/internal/asset"
	"xueba.local/server/internal/profile"
)

func dailySpriteDB05(t *testing.T) (*pgxpool.Pool, int64) {
	t.Helper()
	dsn := os.Getenv("FUN_PROFILE_TEST_PG_DSN")
	if dsn == "" {
		t.Skip("requires isolated migrated PostgreSQL")
	}
	ctx := context.Background()
	db, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal("invalid test database configuration")
	}
	t.Cleanup(db.Close)
	uid := time.Now().UnixNano()
	t.Cleanup(func() {
		for _, table := range []string{"fp_practice_profile", "fp_sprite_dex", "fp_sprite"} {
			if _, err := db.Exec(ctx, "DELETE FROM fp."+table+" WHERE user_id=$1", uid); err != nil {
				t.Error(err)
			}
		}
	})
	return db, uid
}

func Test05DailyProfileActiveSpriteSnapshot(t *testing.T) {
	ctx := context.Background()
	db, uid := dailySpriteDB05(t)
	repo := profile.NewDailyPGRepo(db)
	grade := 3
	update := profile.DailyUpdate{Grade: &grade}
	saved, err := repo.SaveDaily(ctx, uid, update, "full", 1)
	if err != nil || saved.ActiveSprite != nil {
		t.Fatalf("new profile: %+v, %v", saved, err)
	}

	var id string
	err = pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		var err error
		id, err = asset.GrantSprite(ctx, tx, uid, 129, "starter", strconv.FormatInt(uid, 10), time.Now())
		if err != nil {
			return err
		}
		if _, err := asset.AddExperience(ctx, tx, uid, id, 125, []int{100, 200}); err != nil {
			return err
		}
		if err := asset.AddQuestions(ctx, tx, uid, id, 17); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, "UPDATE fp.fp_practice_profile SET active_sprite=$2 WHERE user_id=$1", uid, id)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	check := func(want *profile.ActiveSpriteSummary) {
		t.Helper()
		got, err := repo.GetDaily(ctx, uid)
		if err != nil || !reflect.DeepEqual(got.ActiveSprite, want) {
			t.Fatalf("read: profile=%+v, want active sprite %+v, err=%v", got, want, err)
		}
		got, err = repo.SaveDaily(ctx, uid, update, "full", 1)
		if err != nil || !reflect.DeepEqual(got.ActiveSprite, want) {
			t.Fatalf("save: profile=%+v, want active sprite %+v, err=%v", got, want, err)
		}
	}
	check(&profile.ActiveSpriteSummary{SpriteID: id, SpeciesNo: 129, Level: 2, XP: 25, Questions: 17})
	if _, err := db.Exec(ctx, "UPDATE fp.fp_practice_profile SET experiment_group='control' WHERE user_id=$1", uid); err != nil {
		t.Fatal(err)
	}
	check(nil)

	// A stale selection is possible in pre-existing records. Insert it explicitly
	// so this regression remains independent of the current selection safeguards.
	err = pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "UPDATE fp.fp_practice_profile SET active_sprite=NULL WHERE user_id=$1", uid); err != nil {
			return err
		}
		if err := asset.ConsumeSprite(ctx, tx, uid, id); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, "UPDATE fp.fp_practice_profile SET experiment_group='full', active_sprite=$2 WHERE user_id=$1", uid, id)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	check(nil)
}

func Test05ProfileSaveWaitingForFirstGrantReturnsActiveSprite(t *testing.T) {
	db, uid := dailySpriteDB05(t)
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	tx, err := db.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	id, err := asset.GrantSprite(ctx, tx, uid, 129, "starter", strconv.FormatInt(uid, 10), time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if err := asset.SetActiveSprite(ctx, tx, uid, id); err != nil {
		t.Fatal(err)
	}
	type result struct {
		profile *profile.DailyProfile
		err     error
	}
	saved := make(chan result, 1)
	repo := profile.NewDailyPGRepo(db)
	grade := 4
	go func() {
		p, err := repo.SaveDaily(ctx, uid, profile.DailyUpdate{Grade: &grade}, "full", 1)
		saved <- result{p, err}
	}()
	// Commit only after the concurrent save acquired its statement snapshot
	// and PostgreSQL reports that it is waiting on our uncommitted insert.
	for {
		var waiting bool
		err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype='transactionid'
			AND transactionid=pg_current_xact_id()::text::xid AND NOT granted)`).Scan(&waiting)
		if err != nil {
			t.Fatal(err)
		}
		if waiting {
			break
		}
		select {
		case r := <-saved:
			t.Fatalf("save returned before grant was committed: %+v, %v", r.profile, r.err)
		case <-time.After(5 * time.Millisecond):
		}
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	r := <-saved
	if r.err != nil {
		t.Fatal(r.err)
	}
	want := profile.ActiveSpriteSummary{SpriteID: id, SpeciesNo: 129, Level: 1}
	if r.profile.ActiveSprite == nil || *r.profile.ActiveSprite != want {
		t.Fatalf("concurrent save returned active sprite %+v, want %+v", r.profile.ActiveSprite, want)
	}
	reloaded, err := repo.GetDaily(ctx, uid)
	if err != nil || !reflect.DeepEqual(reloaded, r.profile) || r.profile.Grade == nil || *r.profile.Grade != grade {
		t.Fatalf("saved profile %+v, reloaded %+v, err=%v", r.profile, reloaded, err)
	}
}
