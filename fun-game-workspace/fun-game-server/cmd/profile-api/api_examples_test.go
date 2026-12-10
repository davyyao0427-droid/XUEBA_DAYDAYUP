package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"strings"
	"testing"
)

// Section 4 lists GET and PUT separately for both profile and parent control.
// Each example must use a concrete URL that resolves to the documented route.
func TestTask21ClientAPIExamples(t *testing.T) {
	// The listed response keys identify a usable success example for each screen.
	examples := []struct {
		route        string
		responseKeys string // empty for HTTP 204
	}{
		{"GET /api/profile", "newUser profile"},
		{"PUT /api/profile", "newUser profile"},
		{"POST /api/onboarding/{step}", "newUser profile"},
		{"GET /api/config", "version contentVersion"},
		{"GET /api/textbooks", "textbooks"},
		{"GET /api/plan/today", "textbook unit dayNo completedToday bookCompleted rewardPreview"},
		{"POST /api/practice/sessions", "sessionId type bookId unitId completedSteps nextStepNo questions"},
		{"PUT /api/practice/sessions/{id}/progress", "completedSteps nextStepNo"},
		{"POST /api/practice/sessions/{id}/settle", "valid accuracy elapsedMs xp advancedBalls checkedIn milestoneRewards"},
		{"GET /api/vocab/{unitId}", "unitId wordCount words completedLevels totalLevels unitCompleted"},
		{"GET /api/streak", "consecutiveDays totalDays week milestones"},
		{"GET /api/sprites", "sprites"},
		{"PUT /api/sprites/active", "spriteId"},
		{"GET /api/sprites/dex", "cards owned total capture"},
		{"POST /api/sprites/exchange", "spriteId cardNo"},
		{"GET /api/balls", "advanced master"},
		{"POST /api/plaza/join", "sessionId roomId wsUrl token expiresAt capacity tickHz mapHalfSizeCm maxSpeedCmPerSec idleKickSeconds"},
		{"GET /api/fun/permission", "allowed"},
		{"POST /api/fun/runs", "runId encounters rulesVersion levelMultiplier"},
		{"POST /api/fun/runs/{id}/captures", "slot ballKind hit pity spriteId"},
		{"POST /api/fun/runs/{id}/finish", "won elapsedMs sprites"},
		{"GET /api/parent/control", "learningMode funDailyMinutes studyBeforePlay weekend separateWeekend appDailyMinutes"},
		{"PUT /api/parent/control", "learningMode funDailyMinutes studyBeforePlay weekend separateWeekend appDailyMinutes"},
		{"POST /api/parent/extend", "needsRest"},
		{"GET /api/parent/report", "today last7Days topMistakes"},
		{"POST /api/heartbeat", "needsRest"},
		{"POST /api/feedback", ""},
		{"GET /api/explore/loadout", "version trainer companion"},
		{"PUT /api/explore/loadout", ""},
	}
	doc, err := os.ReadFile("../../docs/practice-api.md")
	if err != nil {
		t.Fatal(err)
	}
	sections := make(map[string]string)
	for _, section := range strings.Split(string(doc), "\n### ")[1:] {
		title, body, _ := strings.Cut(section, "\n")
		if _, exists := sections[title]; exists {
			t.Fatalf("duplicate example for %s", title)
		}
		sections[title] = body
	}

	t.Setenv("FUN_PRACTICE_CONFIG", "")
	t.Setenv("PLAZA_INTERNAL_TOKEN", "test-plaza-01")
	mux := dailyMux(t, "local", "", nil)
	for _, example := range examples {
		route := example.route
		t.Run(route, func(t *testing.T) {
			section, found := sections[route]
			if !found {
				t.Fatal("missing endpoint documentation")
			}
			requestBlock := exampleBlock21(t, section, "http")
			headers, body, _ := strings.Cut(requestBlock, "\n\n")
			start, _, _ := strings.Cut(headers, "\n")
			method, path, valid := strings.Cut(start, " ")
			if !valid || !strings.HasPrefix(path, "/api/") || strings.ContainsAny(path, "{}") {
				t.Fatalf("expected concrete request URL, got %q", start)
			}
			req := httptest.NewRequest(method, path, strings.NewReader(body))
			if _, pattern := mux.Handler(req); pattern != route {
				t.Fatalf("%s resolves to %q, want %q", start, pattern, route)
			}
			switch {
			case method == http.MethodGet && body != "":
				t.Fatal("unexpected GET request body")
			case method != http.MethodGet:
				exampleObject21(t, body)
			}
			if route == "POST /api/sprites/exchange" && !strings.Contains(headers, "\nIdempotency-Key: ") {
				t.Fatal("exchange request is missing Idempotency-Key")
			}
			if example.responseKeys == "" {
				if !strings.Contains(section, "**204 No Content**") || strings.Contains(section, "```json") {
					t.Fatal("expected a 204 example without a body")
				}
				return
			}
			if !strings.Contains(section, "**200 OK**") {
				t.Fatal("missing success status")
			}
			response := exampleObject21(t, exampleBlock21(t, section, "json"))
			for _, key := range strings.Fields(example.responseKeys) {
				if _, ok := response[key]; !ok {
					t.Errorf("documented response is missing %q", key)
				}
			}
			if route == "GET /api/config" {
				req.Header.Set("X-User-Id", "21001")
				rec := httptest.NewRecorder()
				mux.ServeHTTP(rec, req)
				if rec.Code != http.StatusOK || !reflect.DeepEqual(response, exampleObject21(t, rec.Body.String())) {
					t.Fatal("documented v1 configuration differs from the HTTP response")
				}
			}
		})
	}
}

func exampleBlock21(t *testing.T, section, language string) string {
	t.Helper()
	_, rest, found := strings.Cut(section, "```"+language+"\n")
	block, _, closed := strings.Cut(rest, "\n```")
	if !found || !closed {
		t.Fatalf("missing fenced %s example", language)
	}
	return block
}

func exampleObject21(t *testing.T, body string) map[string]any {
	t.Helper()
	var obj map[string]any
	if err := json.Unmarshal([]byte(body), &obj); err != nil || obj == nil {
		t.Fatalf("invalid JSON object in example: %s", body)
	}
	return obj
}
