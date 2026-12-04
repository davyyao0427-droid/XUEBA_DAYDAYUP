package profile

import (
	"context"
	"errors"
	"reflect"
	"testing"
	"time"

	"xueba.local/server/internal/testdb"
)

func Test02DailyProfileConcurrentPartialSaves(t *testing.T) {
	ctx := context.Background()
	db := testdb.New(t)
	sample := testdb.ReadTextbook(t, "../../config/content/example-textbook.json")
	version := testdb.ImportTextbook(t, db, sample)
	uid := time.Now().UnixNano()
	repo := NewDailyPGRepo(db)
	if p, err := repo.GetDaily(ctx, uid); !errors.Is(err, ErrNotFound) || p != nil {
		t.Fatalf("first read = %+v, %v", p, err)
	}

	role, grade := "parent", 3
	book, trainer, skin, nickname := sample.BookID, "green", "classic", "小树"
	updates := []DailyUpdate{
		{Role: &role, Grade: &grade},
		{BookID: &book},
		{TrainerID: &trainer, SkinID: &skin, Nickname: &nickname},
	}
	start := make(chan struct{})
	results := make(chan error, len(updates))
	for _, u := range updates {
		go func() {
			<-start
			_, err := repo.SaveDaily(ctx, uid, u, "control", version)
			results <- err
		}()
	}
	close(start)
	for range updates {
		if err := <-results; err != nil {
			t.Errorf("concurrent save: %v", err)
		}
	}
	if t.Failed() {
		return
	}
	want := &DailyProfile{
		Role: role, Grade: &grade, BookID: &book, TrainerID: &trainer,
		SkinID: &skin, Nickname: &nickname, ExperimentGroup: "control",
	}
	got, err := repo.GetDaily(ctx, uid)
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("reloaded concurrent saves = %+v, %v; want %+v", got, err, want)
	}

	// Settings and retries must not overwrite server-controlled fields.
	expiry := time.Date(2027, 1, 15, 0, 0, 0, 0, time.UTC)
	tier := "reserved-test-tier"
	if _, err := db.Exec(ctx, `UPDATE fp.fp_practice_profile SET
		onboarding_step=4,membership_tier=$2,membership_expires_at=$3 WHERE user_id=$1`, uid, tier, expiry); err != nil {
		t.Fatal(err)
	}
	want.MembershipTier = &tier
	want.OnboardingStep = 4
	for range 2 {
		got, err = repo.SaveDaily(ctx, uid, DailyUpdate{Nickname: &nickname}, "full", version)
		if err != nil || got.MembershipExpiresAt == nil || !got.MembershipExpiresAt.Equal(expiry) {
			t.Fatalf("save lost reserved expiry: %+v, %v", got, err)
		}
		want.MembershipExpiresAt = got.MembershipExpiresAt
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("retry changed saved profile: %+v; want %+v", got, want)
		}
	}
}
