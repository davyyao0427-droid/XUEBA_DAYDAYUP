package practice

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/platform/httpsrv"
	"xueba.local/server/internal/profile"
)

type planResponse struct {
	Textbook       content.TextbookCard `json:"textbook"`
	Unit           *content.UnitPreview `json:"unit"`
	DayNo          int                  `json:"dayNo"`
	CompletedToday bool                 `json:"completedToday"`
	BookCompleted  bool                 `json:"bookCompleted"`
	RewardPreview  struct {
		XP            int `json:"xp"`
		AdvancedBalls int `json:"advancedBalls"`
	} `json:"rewardPreview"`
}

// Mark the saved book if it is open in this release. New users and profiles
// whose old choice is unavailable see the first open book without a write.
func selectCurrent(cards []content.TextbookCard, saved string) *content.TextbookCard {
	var current *content.TextbookCard
	for i := range cards {
		if !cards[i].Open {
			continue
		}
		if cards[i].BookID == saved {
			current = &cards[i]
			break
		}
		if current == nil {
			current = &cards[i]
		}
	}
	if current != nil {
		current.Current = true
	}
	return current
}

func RegisterPlans(mux *http.ServeMux, db *pgxpool.Pool, rules *content.Store, serverClock clock.Clock, sessions profile.DailySessionVerifier, local bool) {
	read := func(catalogOnly bool) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			uid, group, code := profile.DailyIdentity(r, sessions, local)
			if code != "" {
				httpsrv.WriteError(w, r, code)
				return
			}
			cfg := rules.Snapshot()
			now := serverClock.Now()
			ctx := r.Context()
			var body any
			err := pgx.BeginTxFunc(ctx, db, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
				var err error
				body, err = readPlanView(ctx, tx, uid, group, cfg, now, catalogOnly)
				return err
			})
			if err != nil {
				httpsrv.WriteError(w, r, httpsrv.CodeDependencyUnavailable)
				return
			}
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			_ = json.NewEncoder(w).Encode(body)
		}
	}
	mux.HandleFunc("GET /api/textbooks", read(true))
	mux.HandleFunc("GET /api/plan/today", read(false))
	mux.HandleFunc("GET /api/streak", streakHandler(db, rules, serverClock, sessions, local))
}

// Read the selection, daily limit and content in the same database snapshot.
func readPlanView(ctx context.Context, tx pgx.Tx, uid int64, group string, cfg *content.Config, now time.Time, catalogOnly bool) (any, error) {
	selection, err := readBookSelection(ctx, tx, uid, group, cfg.ContentVersion)
	if err != nil {
		return nil, err
	}
	if catalogOnly {
		return struct {
			Textbooks []content.TextbookCard `json:"textbooks"`
		}{selection.cards}, nil
	}
	if selection.current == nil {
		return nil, errors.New("no open textbook in the configured release")
	}
	return todayPlan(ctx, tx, now, uid, *selection.current, selection.group, cfg)
}

type bookSelection struct {
	cards   []content.TextbookCard
	current *content.TextbookCard
	grade   int
	group   string
}

func readBookSelection(ctx context.Context, tx pgx.Tx, uid int64, initialGroup string, version int) (bookSelection, error) {
	selection := bookSelection{group: initialGroup}
	var saved string
	err := tx.QueryRow(ctx, `SELECT COALESCE(book_id, ''), COALESCE(grade, 0), experiment_group
		FROM fp.fp_practice_profile WHERE user_id=$1`, uid).Scan(&saved, &selection.grade, &selection.group)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return selection, err
	}
	selection.cards, err = content.TextbookCards(ctx, tx, version)
	selection.current = selectCurrent(selection.cards, saved)
	return selection, err
}

func todayPlan(ctx context.Context, tx pgx.Tx, now time.Time, uid int64, book content.TextbookCard, group string, cfg *content.Config) (planResponse, error) {
	position, err := ReadPlanPosition(ctx, tx, uid, book, now)
	if err != nil {
		return planResponse{}, err
	}
	plan := planResponse{Textbook: book, CompletedToday: position.CompletedToday, BookCompleted: position.BookCompleted}
	if plan.BookCompleted {
		return plan, nil
	}
	unit, err := content.UnitPlan(ctx, tx, book, position.UnitNo)
	if err != nil {
		return planResponse{}, err
	}
	plan.Unit, plan.DayNo = &unit, position.DayNo
	if group != profile.ControlGroup {
		reward := cfg.Tiers["free"].Rewards.DailyPK
		plan.RewardPreview.XP, plan.RewardPreview.AdvancedBalls = reward.XP, reward.AdvancedBalls
	}
	return plan, nil
}
