package practice

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/platform/httpsrv"
	"xueba.local/server/internal/profile"
)

type startRequest struct {
	Type    string `json:"type"`
	UnitID  string `json:"unitId"`
	LevelNo int    `json:"levelNo"`
}

func (r startRequest) valid() bool {
	switch r.Type {
	case vocab:
		return validUnitID(r.UnitID) && r.LevelNo >= 1 && r.LevelNo <= content.LevelsPerUnit
	case dailyPK, replayPK, onboarding:
		return r.UnitID == "" && r.LevelNo == 0
	}
	return false
}

func RegisterSessions(mux *http.ServeMux, db *pgxpool.Pool, rules *content.Store, serverClock clock.Clock, sessions profile.DailySessionVerifier, local bool) {
	mux.HandleFunc("GET /api/vocab/{unitId}", vocabHandler(db, rules, sessions, local))
	mux.HandleFunc("POST /api/practice/sessions/{id}/settle", settlementHandler(db, rules, serverClock, sessions, local))
	mux.HandleFunc("PUT /api/practice/sessions/{id}/progress", progressHandler(db, sessions, local))
	mux.HandleFunc("POST /api/practice/sessions", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		uid, _, code := profile.DailyIdentity(r, sessions, local)
		if code != "" {
			httpsrv.WriteError(w, r, code)
			return
		}
		var request startRequest
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10))
		dec.DisallowUnknownFields()
		if dec.Decode(&request) != nil || dec.Decode(new(any)) != io.EOF || !request.valid() {
			httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
			return
		}

		var result practiceSession
		ctx := r.Context()
		err := pgx.BeginTxFunc(ctx, db, pgx.TxOptions{IsoLevel: pgx.ReadCommitted}, func(tx pgx.Tx) error {
			// CompletePlanDay uses the same user lock. Sample the clock after
			// acquiring it so a waiter across midnight sees the new day.
			if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", -uid); err != nil {
				return err
			}
			var err error
			result, err = startSession(ctx, tx, uid, request, rules.Snapshot(), serverClock.Now())
			switch {
			case errors.Is(err, errPlanNotDone):
				code = httpsrv.CodePlanNotDone
			case errors.Is(err, errStartUnavailable), errors.Is(err, errNoLearnedDay), errors.Is(err, errVocabUnavailable):
				code = httpsrv.CodeBadRequest
			default:
				return err
			}
			// A refused start still expires yesterday's open sessions.
			return nil
		})
		if err != nil {
			code = httpsrv.CodeDependencyUnavailable
		}
		if code != "" {
			httpsrv.WriteError(w, r, code)
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_ = json.NewEncoder(w).Encode(result)
	})
}
