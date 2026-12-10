package plaza

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/platform/httpsrv"
)

const usageClockAllowance = 5 * time.Second

type usageReport struct {
	SessionID string `json:"sessionId"`
	UserID    int64  `json:"userId"`
	ElapsedMS *int64 `json:"elapsedMs"`
	Ended     *bool  `json:"ended"`
}

// RegisterUsage accepts cumulative plaza time from an authenticated node.
func RegisterUsage(mux *http.ServeMux, db *pgxpool.Pool, serverClock clock.Clock, token string) {
	mux.HandleFunc("POST /internal/plaza/usage", func(w http.ResponseWriter, r *http.Request) {
		if strings.TrimSpace(token) == "" {
			httpsrv.WriteError(w, r, httpsrv.CodePlazaUnavailable)
			return
		}
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Internal-Token")), []byte(token)) != 1 {
			httpsrv.WriteError(w, r, httpsrv.CodeSessionInvalid)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
		defer cancel()
		deadline, _ := ctx.Deadline()
		controller := http.NewResponseController(w)
		if err := controller.SetReadDeadline(deadline); err == nil {
			defer controller.SetReadDeadline(time.Time{})
		}
		var report usageReport
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10))
		dec.DisallowUnknownFields()
		if dec.Decode(&report) != nil || dec.Decode(new(any)) != io.EOF || report.SessionID == "" ||
			report.UserID <= 0 || report.ElapsedMS == nil || *report.ElapsedMS < 0 || report.Ended == nil {
			httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
			return
		}
		err := recordUsage(ctx, db, serverClock, report)
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			http.NotFound(w, r)
		case err != nil:
			httpsrv.WriteError(w, r, httpsrv.CodeDependencyUnavailable)
		default:
			w.WriteHeader(http.StatusNoContent)
		}
	})
}

func recordUsage(ctx context.Context, db *pgxpool.Pool, serverClock clock.Clock, report usageReport) error {
	return withAccountLock(ctx, db, report.UserID, func(tx pgx.Tx) error {
		var created time.Time
		var counted, lastElapsed int64
		var status string
		err := tx.QueryRow(ctx, `SELECT created_at, counted_ms, last_elapsed_ms, status
			FROM fp.fp_plaza_session WHERE user_id=$1 AND session_id=$2 FOR UPDATE`,
			report.UserID, report.SessionID).Scan(&created, &counted, &lastElapsed, &status)
		if err != nil || status != "reserved" {
			return err
		}

		now := serverClock.Now()
		total := counted
		if elapsed := *report.ElapsedMS; elapsed > lastElapsed {
			// Remember the raw high-water mark as well as the credited total.
			// A retry of a clipped report must not earn more as the clock advances.
			lastElapsed = elapsed
			ceiling := now.Sub(created).Milliseconds() + usageClockAllowance.Milliseconds()
			total = max(counted, min(elapsed, ceiling))
		} else if !*report.Ended {
			return nil
		}
		if delta := total - counted; delta > 0 {
			_, err := tx.Exec(ctx, `INSERT INTO fp.fp_user_daily AS d (user_id, day, fun_ms)
				VALUES ($1, $2::date, $3)
				ON CONFLICT (user_id, day) DO UPDATE SET fun_ms=d.fun_ms+EXCLUDED.fun_ms`,
				report.UserID, clock.Day(now), delta)
			if err != nil {
				return err
			}
		}
		// A final report can carry the same elapsed time as the preceding heartbeat.
		_, err = tx.Exec(ctx, `UPDATE fp.fp_plaza_session SET counted_ms=$2, last_elapsed_ms=$3,
			last_reported_at=$4, ended_at=CASE WHEN $5 THEN $4::timestamptz ELSE NULL END,
			status=CASE WHEN $5 THEN 'ended' ELSE status END WHERE session_id=$1`,
			report.SessionID, total, lastElapsed, now, *report.Ended)
		return err
	})
}
