package practice

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"xueba.local/server/internal/platform/httpsrv"
	"xueba.local/server/internal/profile"
)

const maxProgressBytes = 64 << 10

var (
	sessionIDPattern   = regexp.MustCompile("^[0-9a-f]{32}$")
	errInvalidProgress = errors.New("invalid practice progress")
)

type submittedStep struct {
	StepNo     int32  `json:"stepNo"`
	QuestionID string `json:"questionId"`
	Type       string `json:"type"`
	ItemID     string `json:"itemId"`
	IsCorrect  *bool  `json:"isCorrect"`
	ElapsedMS  *int64 `json:"elapsedMs"`
	IsRepeat   bool   `json:"isRepeat"`
}

func progressHandler(db *pgxpool.Pool, sessions profile.DailySessionVerifier, local bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		uid, _, code := profile.DailyIdentity(r, sessions, local)
		if code != "" {
			httpsrv.WriteError(w, r, code)
			return
		}
		sessionID := r.PathValue("id")
		if !sessionIDPattern.MatchString(sessionID) {
			httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
			return
		}
		steps, err := decodeProgress(http.MaxBytesReader(w, r.Body, maxProgressBytes))
		if err != nil {
			httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
			return
		}
		ctx := r.Context()
		var result progressCursor
		err = pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
			completed, err := saveProgress(ctx, tx, uid, sessionID, steps)
			if err != nil {
				return err
			}
			result, err = readProgressCursor(ctx, tx, sessionID, completed)
			return err
		})
		switch {
		case errors.Is(err, errInvalidProgress):
			httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
		case err != nil:
			httpsrv.WriteError(w, r, httpsrv.CodeDependencyUnavailable)
		default:
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			_ = json.NewEncoder(w).Encode(result)
		}
	}
}

func decodeProgress(body io.Reader) ([]submittedStep, error) {
	var request struct {
		Steps []submittedStep `json:"steps"`
	}
	dec := json.NewDecoder(body)
	dec.DisallowUnknownFields()
	if dec.Decode(&request) != nil || dec.Decode(new(any)) != io.EOF || len(request.Steps) == 0 {
		return nil, errInvalidProgress
	}
	for _, s := range request.Steps {
		if s.StepNo <= 0 || s.QuestionID == "" || s.Type == "" || s.ItemID == "" || s.ElapsedMS == nil || *s.ElapsedMS < 0 {
			return nil, errInvalidProgress
		}
	}
	return request.Steps, nil
}
