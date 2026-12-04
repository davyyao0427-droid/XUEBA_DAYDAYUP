package profile

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5/pgxpool"

	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/platform/httpsrv"
)

const (
	maxFeedbackCharacters = 500
	maxFeedbackJSONBytes  = 8 << 10 // Allows 500 JSON-escaped surrogate pairs.
)

func RegisterFeedback(mux *http.ServeMux, db *pgxpool.Pool, serverClock clock.Clock, sessions DailySessionVerifier) {
	mux.HandleFunc("POST /api/feedback", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		uid, code := sessions.Verify(r)
		if code != "" {
			httpsrv.WriteError(w, r, code)
			return
		}
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxFeedbackJSONBytes))
		if err != nil || !utf8.Valid(body) {
			httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
			return
		}
		var input struct {
			Text string `json:"text"`
		}
		decoder := json.NewDecoder(bytes.NewReader(body))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&input) != nil || decoder.Decode(new(any)) != io.EOF ||
			strings.TrimSpace(input.Text) == "" || strings.ContainsRune(input.Text, '\x00') ||
			utf8.RuneCountInString(input.Text) > maxFeedbackCharacters {
			httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
			return
		}
		_, err = db.Exec(r.Context(), `INSERT INTO fp.fp_feedback (user_id,body,submitted_at) VALUES ($1,$2,$3)`, uid, input.Text, serverClock.Now())
		if err != nil {
			httpsrv.WriteError(w, r, httpsrv.CodeDependencyUnavailable)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
}
