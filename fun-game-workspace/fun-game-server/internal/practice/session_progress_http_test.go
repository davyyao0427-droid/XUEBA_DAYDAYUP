package practice

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/platform/httpsrv"
)

func Test09ProgressRejectsInvalidRequestsBeforeWriting(t *testing.T) {
	mux := http.NewServeMux()
	RegisterSessions(mux, nil, nil, clock.Clock{}, httpsrv.NewPracticeSession("local", "", nil), true)
	const session = "0123456789abcdef0123456789abcdef"
	const valid = `{"steps":[{"stepNo":1,"questionId":"q","type":"PK-T2","itemId":"w","isCorrect":false,"elapsedMs":0}]}`
	for _, tc := range []struct {
		name, sessionID, body string
	}{
		{"invalid session ID", "malformed", valid},
		{"empty body", session, ""},
		{"null list", session, `{"steps":null}`},
		{"empty batch", session, `{"steps":[]}`},
		{"null step", session, `{"steps":[null]}`},
		{"trailing data", session, valid + "{}"},
		{"unknown field", session, strings.Replace(valid, `"stepNo"`, `"answer":"text","stepNo"`, 1)},
		{"missing elapsed time", session, strings.Replace(valid, `,"elapsedMs":0`, "", 1)},
		{"null elapsed time", session, strings.Replace(valid, `"elapsedMs":0`, `"elapsedMs":null`, 1)},
		{"negative elapsed time", session, strings.Replace(valid, `"elapsedMs":0`, `"elapsedMs":-1`, 1)},
		{"zero step number", session, strings.Replace(valid, `"stepNo":1`, `"stepNo":0`, 1)},
		{"step number overflows column", session, strings.Replace(valid, `"stepNo":1`, `"stepNo":2147483648`, 1)},
		{"missing question", session, strings.Replace(valid, `"questionId":"q",`, "", 1)},
		{"missing type", session, strings.Replace(valid, `"type":"PK-T2",`, "", 1)},
		{"missing knowledge point", session, strings.Replace(valid, `"itemId":"w",`, "", 1)},
		{"oversize body", session, valid + strings.Repeat(" ", maxProgressBytes)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodPut, "/api/practice/sessions/"+tc.sessionID+"/progress", strings.NewReader(tc.body))
			r.Header.Set("X-User-Id", "9")
			w := httptest.NewRecorder()
			mux.ServeHTTP(w, r)
			var body struct{ Error, Message, RequestID string }
			if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
				t.Fatal(err)
			}
			if w.Code != http.StatusBadRequest || body.Error != "BAD_REQUEST" || body.RequestID == "" || body.Message == "" {
				t.Fatalf("got status %d, code %q, missing error envelope: %v", w.Code, body.Error, body.RequestID == "" || body.Message == "")
			}
			if w.Header().Get("Cache-Control") != "no-store" {
				t.Fatal("missing no-store response header")
			}
		})
	}
}
