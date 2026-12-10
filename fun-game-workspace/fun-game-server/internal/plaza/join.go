package plaza

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"xueba.local/server/internal/content"
	"xueba.local/server/internal/parent"
	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/platform/httpsrv"
	"xueba.local/server/internal/platform/id"
	"xueba.local/server/internal/profile"
)

type joinResult struct {
	SessionID        string    `json:"sessionId"`
	RoomID           string    `json:"roomId"`
	WSURL            string    `json:"wsUrl"`
	Token            string    `json:"token"`
	ExpiresAt        time.Time `json:"expiresAt"`
	Capacity         int       `json:"capacity"`
	TickHz           int       `json:"tickHz"`
	MapHalfSizeCm    int       `json:"mapHalfSizeCm"`
	MaxSpeedCmPerSec int       `json:"maxSpeedCmPerSec"`
	IdleKickSeconds  int       `json:"idleKickSeconds"`
}

// RegisterJoin installs the public, session-authenticated profile-api endpoint.
func RegisterJoin(mux *http.ServeMux, db *pgxpool.Pool, rules *content.Store, serverClock clock.Clock, sessions profile.DailySessionVerifier, local bool, seats SeatAllocator) {
	mux.HandleFunc("POST /api/plaza/join", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		// Allow a best-effort replacement and up to three two-second node attempts.
		ctx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
		defer cancel()
		r = r.WithContext(ctx)
		controller := http.NewResponseController(w)
		if deadline, ok := ctx.Deadline(); ok && controller.SetReadDeadline(deadline) == nil {
			defer controller.SetReadDeadline(time.Time{})
		}
		uid, group, code := profile.DailyIdentity(r, sessions, local)
		if code != "" {
			httpsrv.WriteError(w, r, code)
			return
		}
		if seats == nil {
			httpsrv.WriteError(w, r, httpsrv.CodePlazaUnavailable)
			return
		}
		var body *struct {
			PreferRoomID string `json:"preferRoomId"`
		}
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024))
		dec.DisallowUnknownFields()
		var preferred string
		if err := dec.Decode(&body); err != io.EOF {
			if err != nil || body == nil || dec.Decode(new(any)) != io.EOF {
				httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
				return
			}
			preferred = body.PreferRoomID
			if preferred != "" && !validID(preferred) {
				httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
				return
			}
		}
		result, err := join(ctx, db, seats, uid, group, preferred, rules.Snapshot().Plaza, serverClock)
		if err != nil {
			if !errors.As(err, &code) {
				code = httpsrv.CodeDependencyUnavailable
			}
			httpsrv.WriteError(w, r, code)
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_ = json.NewEncoder(w).Encode(result)
	})
}

// All account writes take the same lock as forest runs, sprite selection and parent settings.
func withAccountLock(ctx context.Context, db *pgxpool.Pool, uid int64, fn func(pgx.Tx) error) error {
	return pgx.BeginTxFunc(ctx, db, pgx.TxOptions{IsoLevel: pgx.ReadCommitted}, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", -uid); err != nil {
			return err
		}
		return fn(tx)
	})
}

func join(ctx context.Context, db *pgxpool.Pool, seats SeatAllocator, uid int64, group, preferred string, cfg content.PlazaConfig, serverClock clock.Clock) (joinResult, error) {
	req := ReserveRequest{UserID: uid, PreferRoomID: preferred}
	err := withAccountLock(ctx, db, uid, func(tx pgx.Tx) error {
		// Allocate the DB transaction ID after taking the account lock. The Redis
		// mapping uses this order if two nodes finish reserving in reverse order.
		err := tx.QueryRow(ctx, `SELECT p.experiment_group, COALESCE(p.nickname,''), COALESCE(p.trainer_id,''),
			COALESCE(p.skin_id,''), COALESCE(s.species_no,0), COALESCE(s.level,0), lpad(pg_current_xact_id()::text,20,'0')
			FROM fp.fp_practice_profile p
			LEFT JOIN fp.fp_sprite s ON s.sprite_id=p.active_sprite AND s.user_id=p.user_id AND s.status='normal'
			WHERE p.user_id=$1`, uid).Scan(&group, &req.Nickname, &req.TrainerID, &req.SkinID, &req.SpeciesNo, &req.Level, &req.Order)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		if group == profile.ControlGroup {
			return httpsrv.CodeFeatureNotAvailable
		}
		if req.SpeciesNo == 0 {
			return httpsrv.CodeBadRequest
		}
		now := serverClock.Now()
		var reason httpsrv.ErrorCode
		req.MaxStayMs, reason, err = parent.FunStayLimit(ctx, tx, uid, now)
		if err != nil {
			return err
		}
		req.StayReason = string(reason)
		req.SessionID, err = id.New()
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `INSERT INTO fp.fp_plaza_session (session_id,user_id,created_at) VALUES ($1,$2,$3)`,
			req.SessionID, uid, now)
		return err
	})
	if err != nil {
		return joinResult{}, err
	}

	res, reserveErr := seats.Reserve(ctx, req, cfg)
	if reserveErr == nil {
		err = withAccountLock(ctx, db, uid, func(tx pgx.Tx) error {
			_, err := tx.Exec(ctx, `UPDATE fp.fp_plaza_session SET node_id=$2,room_id=$3 WHERE session_id=$1`,
				req.SessionID, res.NodeID, res.RoomID)
			return err
		})
		if err == nil {
			reserveErr = seats.Activate(ctx, uid, req.SessionID, res)
		}
	}
	if reserveErr != nil || err != nil {
		// A disconnected client cannot receive its token. Close the bookkeeping
		// even when the request deadline or client cancellation caused the failure.
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 4*time.Second)
		defer cancel()
		if dbErr := withAccountLock(cleanup, db, uid, func(tx pgx.Tx) error {
			_, dbErr := tx.Exec(cleanup, `UPDATE fp.fp_plaza_session SET status='unused', ended_at=$2
				WHERE session_id=$1 AND status='reserved'`, req.SessionID, serverClock.Now())
			return dbErr
		}); dbErr != nil {
			err = dbErr
		}
		if res.NodeID != "" {
			_ = seats.Kick(cleanup, res.NodeID, req.SessionID)
		}
		if err != nil {
			return joinResult{}, err
		}
		return joinResult{}, httpsrv.CodePlazaUnavailable
	}
	return joinResult{
		SessionID: req.SessionID, RoomID: res.RoomID, WSURL: res.WSURL, Token: res.Token, ExpiresAt: res.ExpiresAt,
		Capacity: cfg.Capacity, TickHz: cfg.TickHz, MapHalfSizeCm: cfg.MapHalfSizeCm,
		MaxSpeedCmPerSec: cfg.MaxSpeedCmPerSec, IdleKickSeconds: cfg.IdleKickSeconds,
	}, nil
}
