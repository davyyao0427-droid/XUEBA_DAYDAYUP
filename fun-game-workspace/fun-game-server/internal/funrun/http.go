package funrun

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"xueba.local/server/internal/asset"
	"xueba.local/server/internal/content"
	"xueba.local/server/internal/parent"
	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/platform/httpsrv"
)

var runIDPattern = regexp.MustCompile("^[0-9a-f]{32}$")

// Register applies the same account and experiment-group checks to all fun routes.
func Register(mux *http.ServeMux, db *pgxpool.Pool, rules *content.Store, serverClock clock.Clock, access func(*http.Request) (int64, httpsrv.ErrorCode)) {
	handle := func(pattern string, serve func(http.ResponseWriter, *http.Request, int64)) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			uid, code := access(r)
			if code != "" {
				httpsrv.WriteError(w, r, code)
				return
			}
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			serve(w, r, uid)
		})
	}
	handle("GET /api/fun/permission", func(w http.ResponseWriter, r *http.Request, uid int64) {
		ctx := r.Context()
		err := pgx.BeginTxFunc(ctx, db, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
			return parent.CheckFunStart(ctx, tx, uid, serverClock.Now())
		})
		var reason httpsrv.ErrorCode
		if err != nil && !errors.As(err, &reason) {
			httpsrv.WriteError(w, r, httpsrv.CodeDependencyUnavailable)
			return
		}
		_ = json.NewEncoder(w).Encode(struct {
			Allowed bool              `json:"allowed"`
			Reason  httpsrv.ErrorCode `json:"reason,omitempty"`
		}{err == nil, reason})
	})
	handle("POST /api/fun/runs", func(w http.ResponseWriter, r *http.Request, uid int64) {
		if !httpsrv.EmptyRequest(w, r) {
			httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
			return
		}
		result, err := startRun(r.Context(), db, uid, rules, serverClock)
		var reason httpsrv.ErrorCode
		switch {
		case errors.As(err, &reason):
			httpsrv.WriteError(w, r, reason)
		case errors.Is(err, asset.ErrSpriteUnavailable):
			httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
		case errors.Is(err, asset.ErrFeatureNotAvailable):
			httpsrv.WriteError(w, r, httpsrv.CodeFeatureNotAvailable)
		case err != nil:
			httpsrv.WriteError(w, r, httpsrv.CodeDependencyUnavailable)
		default:
			_ = json.NewEncoder(w).Encode(result)
		}
	})
	handle("POST /api/fun/runs/{id}/captures", func(w http.ResponseWriter, r *http.Request, uid int64) {
		var req struct {
			Slot     *int   `json:"slot"`
			BallKind string `json:"ballKind"`
		}
		runID := r.PathValue("id")
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<10))
		dec.DisallowUnknownFields()
		if !runIDPattern.MatchString(runID) || dec.Decode(&req) != nil || dec.Decode(new(any)) != io.EOF || req.Slot == nil {
			httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
			return
		}
		result, err := capture(r.Context(), db, uid, runID, *req.Slot, req.BallKind, rules, serverClock, secureRoll)
		switch {
		case errors.Is(err, errCaptureUnavailable), errors.Is(err, asset.ErrInsufficientBalls):
			httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
		case errors.Is(err, asset.ErrFeatureNotAvailable):
			httpsrv.WriteError(w, r, httpsrv.CodeFeatureNotAvailable)
		case err != nil:
			httpsrv.WriteError(w, r, httpsrv.CodeDependencyUnavailable)
		default:
			_ = json.NewEncoder(w).Encode(result)
		}
	})
	handle("POST /api/fun/runs/{id}/finish", func(w http.ResponseWriter, r *http.Request, uid int64) {
		// Explicit null reports a voluntary exit. An omitted outcome is invalid.
		var req struct {
			Won json.RawMessage `json:"won"`
		}
		var won *bool
		runID := r.PathValue("id")
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<10))
		dec.DisallowUnknownFields()
		if !runIDPattern.MatchString(runID) || dec.Decode(&req) != nil || dec.Decode(new(any)) != io.EOF || json.Unmarshal(req.Won, &won) != nil {
			httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
			return
		}
		result, err := finishRun(r.Context(), db, uid, runID, won, serverClock)
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
		case err != nil:
			httpsrv.WriteError(w, r, httpsrv.CodeDependencyUnavailable)
		default:
			_ = json.NewEncoder(w).Encode(result)
		}
	})
}
