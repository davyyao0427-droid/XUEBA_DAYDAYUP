package main

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestPlaza01ProfileWithoutToken(t *testing.T) {
	t.Setenv("PLAZA_INTERNAL_TOKEN", "")
	var diagnostics bytes.Buffer
	original := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&diagnostics, nil)))
	t.Cleanup(func() { slog.SetDefault(original) })

	mux := dailyMux(t, "local", "", nil)
	if !strings.Contains(diagnostics.String(), "PLAZA_INTERNAL_TOKEN is required") {
		t.Fatalf("missing startup diagnostic: %s", diagnostics.String())
	}
	req := httptest.NewRequest(http.MethodGet, "/api/config", nil)
	req.Header.Set("X-User-Id", "72")
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	var config map[string]json.RawMessage
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &config) != nil {
		t.Fatalf("legacy config unavailable, status %d", rec.Code)
	}
	if _, enabled := config["plaza"]; enabled || config["heartbeatSeconds"] == nil {
		t.Fatal("missing token must disable only the plaza section")
	}
}
