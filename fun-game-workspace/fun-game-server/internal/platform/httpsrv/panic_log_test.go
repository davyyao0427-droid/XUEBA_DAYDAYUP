package httpsrv

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/prometheus/client_golang/prometheus"
)

func Test01RecoveredPanicLogsRequestIDAndCodeOnly(t *testing.T) {
	var logs bytes.Buffer
	prior := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&logs, &slog.HandlerOptions{Level: slog.LevelError})))
	t.Cleanup(func() { slog.SetDefault(prior) })

	s := New("test-01-panic")
	t.Cleanup(func() {
		prometheus.Unregister(s.reqTotal)
		prometheus.Unregister(s.reqDur)
	})
	s.Mux.HandleFunc("POST /test/{id}", func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		panic(fmt.Errorf("%s %s %s %s", r.Header.Get("Authorization"), r.Header.Get("Cookie"), r.Header.Get("X-Internal-Token"), body))
	})
	req := httptest.NewRequest("POST", "/test/path-secret?query=query-secret", strings.NewReader("learner-secret"))
	req.Header.Set("Authorization", "Bearer token-secret")
	req.Header.Set("Cookie", "ps_session=session-secret")
	req.Header.Set("X-Internal-Token", "internal-secret")
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, req)
	id := rec.Header().Get("X-Request-Id")
	if rec.Code != http.StatusInternalServerError || id == "" {
		t.Fatalf("missing 500 response with request ID, got status %d", rec.Code)
	}
	var entry map[string]any
	if err := json.Unmarshal(logs.Bytes(), &entry); err != nil {
		t.Fatalf("expected one structured error log: %v", err)
	}
	if entry["trace_id"] != id || entry["error_code"] != "INTERNAL" {
		t.Fatalf("log does not identify the failed request")
	}
	if strings.Contains(logs.String(), "-secret") || strings.Contains(rec.Body.String(), "-secret") {
		t.Error("sensitive request or panic data was emitted")
	}
}

func Test01PanicAfterResponseStartedAbortsStream(t *testing.T) {
	rec := httptest.NewRecorder()
	w := &statusRecorder{ResponseWriter: rec, code: http.StatusOK}
	req := withTrace(w, httptest.NewRequest(http.MethodGet, "/", nil))
	defer func() {
		if p := recover(); p != http.ErrAbortHandler {
			t.Fatalf("expected HTTP stream abort, got %v", p)
		}
		if rec.Body.String() != "partial" {
			t.Errorf("unexpected bytes appended to committed response: %q", rec.Body)
		}
	}()
	serveSafely(w, req, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, "partial")
		panic("private handler error")
	}))
}
