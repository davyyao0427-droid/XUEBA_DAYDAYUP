package profile

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/platform/httpsrv"
)

const (
	identityStep = iota + 1
	textbookStep
	trainerStep
	starterStep
	quizStep
	ballsStep
)

type onboardingInput struct {
	settings DailyUpdate
	cardNo   int
}

func readOnboardingInput(w http.ResponseWriter, r *http.Request, step int) (in onboardingInput, valid bool) {
	if step == quizStep || step == ballsStep {
		return in, httpsrv.EmptyRequest(w, r)
	}

	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxProfileUpdateBytes))
	decoder.DisallowUnknownFields()
	switch step {
	case identityStep:
		var fields struct {
			Role  *string `json:"role"`
			Grade *int    `json:"grade"`
		}
		if decoder.Decode(&fields) != nil || fields.Grade == nil {
			return in, false
		}
		if fields.Role == nil {
			student := "student"
			fields.Role = &student
		}
		in.settings = DailyUpdate{Role: fields.Role, Grade: fields.Grade}
	case textbookStep:
		var fields struct {
			BookID *string `json:"bookId"`
		}
		if decoder.Decode(&fields) != nil || fields.BookID == nil {
			return in, false
		}
		in.settings = DailyUpdate{BookID: fields.BookID}
	case trainerStep:
		var fields struct {
			TrainerID *string `json:"trainerId"`
			SkinID    *string `json:"skinId"`
			Nickname  *string `json:"nickname"`
		}
		if decoder.Decode(&fields) != nil || fields.TrainerID == nil || fields.SkinID == nil || fields.Nickname == nil {
			return in, false
		}
		in.settings = DailyUpdate{TrainerID: fields.TrainerID, SkinID: fields.SkinID, Nickname: fields.Nickname}
	case starterStep:
		var fields struct {
			CardNo int `json:"cardNo"`
		}
		if decoder.Decode(&fields) != nil || fields.CardNo <= 0 {
			return in, false
		}
		in.cardNo = fields.CardNo
	default:
		return in, false
	}
	valid = decoder.Decode(new(any)) == io.EOF && (step == starterStep || in.settings.normalizeAndValidate())
	return in, valid
}

func RegisterOnboarding(mux *http.ServeMux, db *pgxpool.Pool, rules *content.Store, serverClock clock.Clock, sessions DailySessionVerifier, local bool) {
	mux.HandleFunc("POST /api/onboarding/{step}", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		uid, group, code := DailyIdentity(r, sessions, local)
		if code != "" {
			httpsrv.WriteError(w, r, code)
			return
		}
		pathStep := r.PathValue("step")
		step, err := strconv.Atoi(pathStep)
		if err != nil || strconv.Itoa(step) != pathStep {
			httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
			return
		}
		in, valid := readOnboardingInput(w, r, step)
		if !valid {
			httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
			return
		}

		ctx := r.Context()
		var receipt json.RawMessage
		err = pgx.BeginTxFunc(ctx, db, pgx.TxOptions{IsoLevel: pgx.ReadCommitted}, func(tx pgx.Tx) error {
			var err error
			receipt, err = advanceOnboarding(ctx, tx, uid, group, step, in, rules, serverClock)
			return err
		})
		switch {
		case errors.Is(err, errBookUnavailable), errors.Is(err, httpsrv.CodeBadRequest):
			httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
		case errors.Is(err, httpsrv.CodeFeatureNotAvailable):
			httpsrv.WriteError(w, r, httpsrv.CodeFeatureNotAvailable)
		case err != nil:
			httpsrv.WriteError(w, r, httpsrv.CodeDependencyUnavailable)
		default:
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			_, _ = w.Write(receipt)
		}
	})
}
