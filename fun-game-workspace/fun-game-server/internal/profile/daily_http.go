package profile

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"xueba.local/server/internal/content"
	"xueba.local/server/internal/explore"
	"xueba.local/server/internal/platform/httpsrv"
)

// DailySessionVerifier resolves the request to the account that owns the profile.
type DailySessionVerifier interface {
	Verify(*http.Request) (int64, httpsrv.ErrorCode)
}

type dailyHandler struct {
	repo     DailyRepo
	sessions DailySessionVerifier
	local    bool
	rules    *content.Store
}

type dailyResponse struct {
	NewUser bool          `json:"newUser"`
	Profile *DailyProfile `json:"profile"`
}

const (
	experimentGroupHeader = "X-Experiment-Group"
	defaultGroup          = "full"
	ControlGroup          = "control"
	maxProfileUpdateBytes = 4 << 10
)

func RegisterDaily(mux *http.ServeMux, repo DailyRepo, sessions DailySessionVerifier, local bool, rules *content.Store) {
	h := dailyHandler{repo: repo, sessions: sessions, local: local, rules: rules}
	mux.HandleFunc("GET /api/profile", h.serve)
	mux.HandleFunc("PUT /api/profile", h.serve)
}

// initialGroup applies only before the first save. Production group assignment
// is server-managed and never comes from a request header.
func initialGroup(r *http.Request, local bool) (string, httpsrv.ErrorCode) {
	groups := r.Header.Values(experimentGroupHeader)
	if !local || len(groups) == 0 {
		return defaultGroup, ""
	}
	if len(groups) != 1 || (groups[0] != defaultGroup && groups[0] != ControlGroup) {
		return "", httpsrv.CodeBadRequest
	}
	return groups[0], ""
}

// DailyIdentity resolves the account and the default group for an unsaved profile.
func DailyIdentity(r *http.Request, sessions DailySessionVerifier, local bool) (int64, string, httpsrv.ErrorCode) {
	uid, code := sessions.Verify(r)
	if code != "" {
		return 0, "", code
	}
	group, code := initialGroup(r, local)
	return uid, group, code
}

// SpriteAccess authenticates the account and checks its saved experiment group
// without creating a profile or reading the user's assets.
func SpriteAccess(sessions DailySessionVerifier, db *pgxpool.Pool, local bool) func(*http.Request) (int64, httpsrv.ErrorCode) {
	return func(r *http.Request) (int64, httpsrv.ErrorCode) {
		uid, group, code := DailyIdentity(r, sessions, local)
		if code != "" {
			return 0, code
		}
		err := db.QueryRow(r.Context(),
			"SELECT experiment_group FROM fp.fp_practice_profile WHERE user_id=$1", uid).Scan(&group)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return 0, httpsrv.CodeDependencyUnavailable
		}
		if group == ControlGroup {
			return 0, httpsrv.CodeFeatureNotAvailable
		}
		return uid, ""
	}
}

func (h dailyHandler) serve(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	uid, group, code := DailyIdentity(r, h.sessions, h.local)
	if code != "" {
		httpsrv.WriteError(w, r, code)
		return
	}

	var p *DailyProfile
	var err error
	if r.Method == http.MethodPut {
		var update DailyUpdate
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxProfileUpdateBytes))
		dec.DisallowUnknownFields()
		if dec.Decode(&update) != nil || dec.Decode(new(any)) != io.EOF || !update.normalizeAndValidate() {
			httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
			return
		}
		p, err = h.repo.SaveDaily(r.Context(), uid, update, group, h.rules.Snapshot().ContentVersion)
	} else {
		p, err = h.repo.GetDaily(r.Context(), uid)
		if errors.Is(err, ErrNotFound) {
			// Defaults are a read-only preview until the first successful save.
			writeJSON(w, dailyResponse{NewUser: true, Profile: &DailyProfile{Role: "student", ExperimentGroup: group}})
			return
		}
	}
	if errors.Is(err, errBookUnavailable) {
		httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
		return
	}
	if err != nil {
		httpsrv.WriteError(w, r, httpsrv.CodeDependencyUnavailable)
		return
	}
	writeJSON(w, dailyResponse{Profile: p})
}

func (u *DailyUpdate) normalizeAndValidate() bool {
	if *u == (DailyUpdate{}) {
		return false
	}
	if u.Role != nil && *u.Role != "student" && *u.Role != "parent" {
		return false
	}
	if u.Grade != nil && *u.Grade <= 0 {
		return false
	}
	if u.BookID != nil && (strings.TrimSpace(*u.BookID) == "" || strings.ContainsRune(*u.BookID, '\x00')) {
		return false
	}
	if (u.TrainerID != nil && !explore.ValidTrainerID(*u.TrainerID)) || (u.SkinID != nil && !explore.ValidSkinID(*u.SkinID)) {
		return false
	}
	if u.Nickname != nil {
		trimmed := strings.TrimSpace(*u.Nickname)
		if !validNicknameLength(trimmed) || strings.ContainsRune(trimmed, '\x00') {
			return false
		}
		u.Nickname = &trimmed
	}
	return true
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(v)
}
