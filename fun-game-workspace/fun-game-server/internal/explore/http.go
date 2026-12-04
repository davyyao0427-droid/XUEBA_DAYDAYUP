package explore

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"xueba.local/server/internal/mainproject"
	"xueba.local/server/internal/platform/httpsrv"
)

type handler struct {
	sessions  *mainproject.Sessions
	store     store
	syncToken string
}

func Register(mux *http.ServeMux, db *pgxpool.Pool, sessions *mainproject.Sessions, syncToken string) {
	h := handler{sessions: sessions, store: store{db}, syncToken: syncToken}
	mux.HandleFunc("GET /api/explore/loadout", h.account(h.read))
	mux.HandleFunc("PUT /api/explore/loadout", h.account(h.save))
	mux.HandleFunc("PUT /internal/explore/skins", h.skins)
}

func fail(w http.ResponseWriter, code int, reason string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": reason})
}

func sessionFrom(r *http.Request) string {
	var session string
	if c, err := r.Cookie("ps_session"); err == nil {
		session = c.Value
	}
	if auth := r.Header.Get("Authorization"); auth != "" {
		scheme, value, ok := strings.Cut(auth, " ")
		if !ok || !strings.EqualFold(scheme, "Bearer") || (session != "" && value != session) {
			return ""
		}
		return value
	}
	return session
}

func (h handler) account(next func(http.ResponseWriter, *http.Request, int64)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		// The Cocos client gives up after 8s; bound both identity validation and the subsequent SQL.
		ctx, cancel := context.WithTimeout(r.Context(), 6*time.Second)
		defer cancel()
		uid, err := h.sessions.UserID(ctx, sessionFrom(r), httpsrv.TraceID(ctx))
		switch {
		case errors.Is(err, mainproject.ErrInvalidSession):
			fail(w, 401, "SESSION_INVALID")
		case errors.Is(err, mainproject.ErrBanned):
			fail(w, 403, "BANNED")
		case err != nil:
			fail(w, 503, "DEPENDENCY_UNAVAILABLE")
		default:
			next(w, r.WithContext(ctx), uid)
		}
	}
}

func (h handler) read(w http.ResponseWriter, r *http.Request, uid int64) {
	result, err := h.store.get(r.Context(), uid)
	if err != nil {
		fail(w, 503, "DEPENDENCY_UNAVAILABLE")
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(result)
}

func decode(w http.ResponseWriter, r *http.Request, out any) bool {
	contentType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || contentType != "application/json" {
		fail(w, 415, "JSON_REQUIRED")
		return false
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10))
	dec.DisallowUnknownFields()
	if dec.Decode(out) != nil || dec.Decode(new(any)) != io.EOF {
		fail(w, 400, "INVALID_PAYLOAD")
		return false
	}
	return true
}

func (h handler) save(w http.ResponseWriter, r *http.Request, uid int64) {
	if r.Header.Get("Sec-Fetch-Site") == "cross-site" {
		fail(w, 403, "ORIGIN_REJECTED")
		return
	}
	if origin := r.Header.Get("Origin"); origin != "" {
		u, err := url.Parse(origin)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || !strings.EqualFold(u.Host, r.Host) {
			fail(w, 403, "ORIGIN_REJECTED")
			return
		}
	}
	var choice selection
	if !decode(w, r, &choice) {
		return
	}
	if !choice.valid() {
		fail(w, 400, "INVALID_SELECTION")
		return
	}
	err := h.store.save(r.Context(), uid, choice)
	switch {
	case errors.Is(err, errSkinLocked):
		fail(w, 403, "SKIN_LOCKED")
	case err != nil:
		fail(w, 503, "DEPENDENCY_UNAVAILABLE")
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

// Only the trusted rewards backend may change ownership. A player cannot self-grant a skin.
func (h handler) skins(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if h.syncToken == "" {
		fail(w, 503, "SYNC_UNCONFIGURED")
		return
	}
	if subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Internal-Token")), []byte(h.syncToken)) != 1 {
		fail(w, 401, "UNAUTHORIZED")
		return
	}
	var grant struct {
		UserID     json.Number `json:"userId"`
		OwnedSkins []string    `json:"ownedSkins"`
	}
	if !decode(w, r, &grant) {
		return
	}
	uid, err := grant.UserID.Int64()
	if err != nil || uid <= 0 || grant.OwnedSkins == nil {
		fail(w, 400, "INVALID_ENTITLEMENT")
		return
	}
	knight := false
	for _, skin := range grant.OwnedSkins {
		switch skin {
		case "classic":
		case "knight":
			knight = true
		default:
			fail(w, 400, "INVALID_ENTITLEMENT")
			return
		}
	}
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	if err := h.store.setKnight(ctx, uid, knight); err != nil {
		fail(w, 503, "DEPENDENCY_UNAVAILABLE")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
