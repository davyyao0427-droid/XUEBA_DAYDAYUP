package httpsrv

import (
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func Test01ErrorEnvelope(t *testing.T) {
	for _, tc := range []struct {
		code     ErrorCode
		wantCode string
		status   int
	}{
		{CodeBadRequest, "BAD_REQUEST", 400},
		{CodeSessionInvalid, "SESSION_INVALID", 401},
		{CodeBanned, "BANNED", 403},
		{CodeAccountNotConfigured, "ACCOUNT_NOT_CONFIGURED", 503},
		{CodeFeatureNotAvailable, "FEATURE_NOT_AVAILABLE", 403},
		{CodePlanNotDone, "PLAN_NOT_DONE", 409},
		{CodePlazaUnavailable, "PLAZA_UNAVAILABLE", 503},
		{CodeDependencyUnavailable, "DEPENDENCY_UNAVAILABLE", 503},
		{CodeInternal, "INTERNAL", 500},
		{"unmapped private detail", "INTERNAL", 500},
	} {
		t.Run(tc.wantCode, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/", nil)
			w := httptest.NewRecorder()
			WriteError(w, req, tc.code)

			var body map[string]string
			if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
				t.Fatal(err)
			}
			if w.Code != tc.status || w.Header().Get("Content-Type") != "application/json; charset=utf-8" {
				t.Fatalf("unexpected HTTP response: %d, %s", w.Code, w.Header().Get("Content-Type"))
			}
			if len(body) != 3 || body["error"] != tc.wantCode || strings.TrimSpace(body["message"]) == "" ||
				body["requestId"] == "" || body["requestId"] != w.Header().Get("X-Request-Id") {
				t.Fatalf("unexpected K04 envelope: %v", body)
			}
			if strings.Contains(w.Body.String(), "unmapped private detail") {
				t.Fatal("unregistered error text reached the client")
			}
		})
	}
}

func Test01RequestIDPropagation(t *testing.T) {
	server := &Server{}
	var seen string
	handler := server.trace(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen = TraceID(r.Context())
		WriteError(w, r, CodeBadRequest)
	}))
	generated := make(map[string]bool)
	for _, tc := range []struct {
		name  string
		ids   []string
		reuse bool
	}{
		{"valid", []string{"client.01-retry_A"}, true},
		{"absent", nil, false},
		{"blank", []string{""}, false},
		{"duplicate", []string{"id-one", "id-two"}, false},
		{"too-long", []string{strings.Repeat("a", 65)}, false},
		{"invalid-character", []string{"bad id"}, false},
		{"cookie", []string{"cookie-value"}, false},
		{"bearer", []string{"bearer-value"}, false},
		{"internal-token", []string{"internal-value"}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/", nil)
			req.Header.Set("Authorization", "Bearer bearer-value")
			req.Header.Set("X-Internal-Token", "internal-value")
			req.AddCookie(&http.Cookie{Name: "ps_session", Value: "cookie-value"})
			for _, v := range tc.ids {
				req.Header.Add("X-Request-Id", v)
			}
			w := httptest.NewRecorder()
			handler.ServeHTTP(w, req)
			var body struct {
				RequestID string `json:"requestId"`
			}
			if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
				t.Fatal(err)
			}
			if seen == "" || seen != body.RequestID || seen != w.Header().Get("X-Request-Id") {
				t.Fatalf("request ID differs across context, body and header")
			}
			if tc.reuse {
				if seen != tc.ids[0] {
					t.Fatal("lost caller's request ID")
				}
				return
			}
			b, err := hex.DecodeString(seen)
			if err != nil || len(b) != 16 || generated[seen] {
				t.Fatalf("expected a fresh 128-bit request ID, got %q", seen)
			}
			generated[seen] = true
		})
	}
}

func Test01IdempotencyKeyFromHeader(t *testing.T) {
	for _, tc := range []struct {
		name    string
		headers []string
		want    string
	}{
		{"missing", nil, ""},
		{"blank", []string{" \t"}, ""},
		{"opaque", []string{"  exchange:Case-01\t"}, "exchange:Case-01"},
		{"ambiguous", []string{"a", "b"}, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodPost, "/?Idempotency-Key=query", strings.NewReader(`{"idempotencyKey":"body"}`))
			r.Header.Set("X-Request-Id", "trace-only")
			for _, v := range tc.headers {
				r.Header.Add("Idempotency-Key", v)
			}
			if got := IdempotencyKey(r); got != tc.want {
				t.Fatalf("key = %q, want %q", got, tc.want)
			}
		})
	}
}
