package parent

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"

	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/platform/httpsrv"
)

func Register(mux *http.ServeMux, db *pgxpool.Pool, rules *content.Store, serverClock clock.Clock, sessions *httpsrv.PracticeSession) {
	handle := func(pattern string, serve func(http.ResponseWriter, *http.Request, int64)) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			uid, code := sessions.Verify(r)
			if code != "" {
				httpsrv.WriteError(w, r, code)
				return
			}
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			serve(w, r, uid)
		})
	}
	serveControl := func(w http.ResponseWriter, r *http.Request, uid int64) {
		var c Control
		var err error
		if r.Method == http.MethodPut {
			var ok bool
			c, ok = decodeControl(http.MaxBytesReader(w, r.Body, 4<<10), rules.Snapshot().Tiers["free"].ParentOptions)
			if !ok {
				httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
				return
			}
			err = save(r.Context(), db, uid, c, serverClock)
		} else {
			c, err = Read(r.Context(), db, uid)
		}
		writeResult(w, r, c, err)
	}
	handle("GET /api/parent/control", serveControl)
	handle("PUT /api/parent/control", serveControl)
	handle("GET /api/parent/report", func(w http.ResponseWriter, r *http.Request, uid int64) {
		query, err := url.ParseQuery(r.URL.RawQuery)
		ranges := query["range"]
		if err != nil || (ranges != nil && !slices.Equal(ranges, []string{"7d"})) {
			httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
			return
		}
		result, err := readReport(r.Context(), db, uid, serverClock.Now())
		writeResult(w, r, result, err)
	})
	handle("POST /api/heartbeat", func(w http.ResponseWriter, r *http.Request, uid int64) {
		if !httpsrv.EmptyRequest(w, r) {
			httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
			return
		}
		result, err := heartbeat(r.Context(), db, uid, serverClock, rules.Snapshot().Tiers["free"].MaxHeartbeatSeconds)
		writeResult(w, r, result, err)
	})
	handle("POST /api/parent/extend", func(w http.ResponseWriter, r *http.Request, uid int64) {
		var req struct {
			Minutes int `json:"minutes"`
		}
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10))
		dec.DisallowUnknownFields()
		options := rules.Snapshot().Tiers["free"].ParentOptions.ExtensionMinutes
		if dec.Decode(&req) != nil || dec.Decode(new(any)) != io.EOF || !slices.Contains(options, req.Minutes) {
			httpsrv.WriteError(w, r, httpsrv.CodeBadRequest)
			return
		}
		result, err := extend(r.Context(), db, uid, serverClock, req.Minutes)
		writeResult(w, r, result, err)
	})
}

func writeResult(w http.ResponseWriter, r *http.Request, result any, err error) {
	if err != nil {
		httpsrv.WriteError(w, r, httpsrv.CodeDependencyUnavailable)
		return
	}
	_ = json.NewEncoder(w).Encode(result)
}

// PUT replaces the whole object. Omitted fields default, while explicit null
// is a valid choice only for an optional time window.
func decodeControl(r io.Reader, options content.ParentOptions) (Control, bool) {
	c := DefaultControl()
	body, err := io.ReadAll(r)
	if err != nil {
		return Control{}, false
	}
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.DisallowUnknownFields()
	if dec.Decode(&c) != nil || !c.valid(options) {
		return Control{}, false
	}
	// Go silently ignores null decoded into a bool, number, string, or struct.
	// Inspect the supplied fields as well so malformed values cannot loosen limits.
	var fields map[string]any
	if json.Unmarshal(body, &fields) != nil || fields == nil || !validNulls(fields) {
		return Control{}, false
	}
	return c, true
}

func validNulls(fields map[string]any) bool {
	for name, value := range fields {
		if value == nil && !strings.EqualFold(name, "allowedWindow") {
			return false
		}
		if child, ok := value.(map[string]any); ok && !validNulls(child) {
			return false
		}
	}
	return true
}
