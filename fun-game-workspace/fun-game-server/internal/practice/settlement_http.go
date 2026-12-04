package practice

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/platform/httpsrv"
	"xueba.local/server/internal/profile"
)

func settlementHandler(db *pgxpool.Pool, rules *content.Store, serverClock clock.Clock, sessions profile.DailySessionVerifier, local bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		uid, group, code := profile.DailyIdentity(r, sessions, local)
		if code != "" {
			httpsrv.WriteError(w, r, code)
			return
		}
		id := r.PathValue("id")
		if !sessionIDPattern.MatchString(id) || !httpsrv.EmptyRequest(w, r) {
			httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
			return
		}
		ctx := r.Context()
		var receipt json.RawMessage
		err := pgx.BeginTxFunc(ctx, db, pgx.TxOptions{IsoLevel: pgx.ReadCommitted}, func(tx pgx.Tx) error {
			var err error
			receipt, err = settleSession(ctx, tx, uid, group, id, rules, serverClock)
			return err
		})
		switch {
		case errors.Is(err, errInvalidProgress):
			httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
		case err != nil:
			httpsrv.WriteError(w, r, httpsrv.CodeDependencyUnavailable)
		default:
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			_, _ = w.Write(receipt)
		}
	}
}
