package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/httpsrv"
	"xueba.local/server/internal/testdb"
)

func testAPI(t *testing.T) profileAPI {
	t.Helper()
	rules, err := content.OpenPracticeConfig("../../" + content.DefaultPracticeConfig)
	if err != nil {
		t.Fatal(err)
	}
	return profileAPI{rules: rules}
}

func dailyMux(t *testing.T, env, verifyURL string, db *pgxpool.Pool) *http.ServeMux {
	t.Helper()
	t.Setenv("FUN_ENV", env)
	t.Setenv("ACCOUNT_VERIFY_URL", verifyURL)
	t.Setenv("FUN_MAIN_BASE_URL", "")
	t.Setenv("FUN_MAIN_INTERNAL_TOKEN", "")
	srv := &httpsrv.Server{Mux: http.NewServeMux()}
	if err := testAPI(t).setup(srv, db, nil); err != nil {
		t.Fatal(err)
	}
	return srv.Mux
}

func dailyRequest(mux *http.ServeMux, method, uid, group, bearer, payload string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, "/api/profile", strings.NewReader(payload))
	req.Header.Set("Content-Type", "application/json")
	if uid != "" {
		req.Header.Set("X-User-Id", uid)
	}
	if group != "" {
		req.Header.Set("X-Experiment-Group", group)
	}
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	return rec
}

func dailyError(t *testing.T, rec *httptest.ResponseRecorder, status int, code string) {
	t.Helper()
	var reply map[string]string
	if rec.Code != status || json.Unmarshal(rec.Body.Bytes(), &reply) != nil || len(reply) != 3 ||
		reply["error"] != code || reply["message"] == "" || reply["requestId"] == "" || reply["requestId"] != rec.Header().Get("X-Request-Id") {
		t.Fatalf("want %d %s; got %d %s", status, code, rec.Code, rec.Body)
	}
}

func Test02ProfileRequiresSession(t *testing.T) {
	for _, env := range []string{"local", "test"} {
		mux := dailyMux(t, env, "", nil)
		for _, method := range []string{"GET", "PUT"} {
			dailyError(t, dailyRequest(mux, method, "", "", "", ""), 401, "SESSION_INVALID")
			if env != "local" {
				dailyError(t, dailyRequest(mux, method, "72", "control", "", ""), 401, "SESSION_INVALID")
				dailyError(t, dailyRequest(mux, method, "72", "control", "fixture", ""), 503, "ACCOUNT_NOT_CONFIGURED")
			}
		}
	}
}

func Test02ProfileDatabaseFailure(t *testing.T) {
	// Closing the pool injects an actual read/write failure without relying on a database.
	db, err := pgxpool.New(context.Background(), "postgres://localhost/unused")
	if err != nil {
		t.Fatal(err)
	}
	db.Close()
	mux := dailyMux(t, "local", "", db)
	for _, method := range []string{"GET", "PUT"} {
		dailyError(t, dailyRequest(mux, method, "72", "", "", `{"nickname":"猫"}`), 503, "DEPENDENCY_UNAVAILABLE")
	}
}

func Test02ProfileRejectsInvalidUpdates(t *testing.T) {
	mux := dailyMux(t, "local", "", nil)
	for _, payload := range []string{
		`{}`, `null`, `{"nickname":""}`, `{"nickname":"  "}`, `{"nickname":"一二三四五六七八九十甲乙丙"}`,
		`{"grade":0}`, `{"role":"teacher"}`, `{"trainerId":"missing"}`, `{"skinId":"missing"}`, `{"bookId":" "}`,
		`{"nickname":"猫","userId":2}`, `{"experimentGroup":"control"}`, `{"onboardingStep":6}`,
		`{"membershipTier":"paid"}`, `{"membershipExpiresAt":null}`, `{"role":"parent"}{}`,
	} {
		t.Run(payload, func(t *testing.T) {
			dailyError(t, dailyRequest(mux, "PUT", "72", "", "", payload), 400, "BAD_REQUEST")
		})
	}
	dailyError(t, dailyRequest(mux, "GET", "72", "unknown", "", ""), 400, "BAD_REQUEST")
}

type dailyReply struct {
	NewUser *bool
	Profile map[string]any
}

func expectDaily(t *testing.T, rec *httptest.ResponseRecorder, newUser bool) map[string]any {
	t.Helper()
	var reply dailyReply
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &reply) != nil || reply.NewUser == nil || *reply.NewUser != newUser || reply.Profile == nil {
		t.Fatalf("want newUser=%t, got %d %s", newUser, rec.Code, rec.Body)
	}
	return reply.Profile
}

func Test02ProfileLifecycleAndNicknameBoundaries(t *testing.T) {
	db := testdb.New(t)
	book := testdb.ReadTextbook(t, "../../config/content/example-textbook.json")
	book.BookID = "demo"
	testdb.ImportTextbook(t, db, book)
	id := time.Now().UnixNano()
	uid := strconv.FormatInt(id, 10)
	mux := dailyMux(t, "local", "", db)
	for _, group := range []string{"", "control"} {
		p := expectDaily(t, dailyRequest(mux, "GET", uid, group, "", ""), true)
		want := "full"
		if group != "" {
			want = group
		}
		if p["experimentGroup"] != want || p["onboardingStep"] != float64(0) || p["role"] != "student" {
			t.Fatalf("wrong initial profile: %v", p)
		}
	}
	payload := `{"role":"parent","grade":3,"bookId":"demo","trainerId":"blue","skinId":"classic","nickname":" 猫 "}`
	p := expectDaily(t, dailyRequest(mux, "PUT", uid, "control", "", payload), false)
	if p["nickname"] != "猫" {
		t.Fatalf("one-character nickname: %v", p)
	}
	twelve := strings.Repeat("芽", 11) + "🐾"
	settings := fmt.Sprintf(`{"trainerId":"orange","skinId":"knight","nickname":%q}`, twelve)
	for i := 0; i < 2; i++ {
		expectDaily(t, dailyRequest(mux, "PUT", uid, "", "", settings), false)
	}
	dailyError(t, dailyRequest(mux, "PUT", uid, "", "", fmt.Sprintf(`{"nickname":%q}`, twelve+"花")), 400, "BAD_REQUEST")
	p = expectDaily(t, dailyRequest(mux, "GET", uid, "full", "", ""), false)
	for key, want := range map[string]any{"role": "parent", "grade": float64(3), "bookId": "demo", "trainerId": "orange", "skinId": "knight",
		"nickname": twelve, "onboardingStep": float64(0), "experimentGroup": "control", "membershipTier": nil, "membershipExpiresAt": nil} {
		if got, present := p[key]; !present || got != want {
			t.Fatalf("saved profile field %s = %v, want %v", key, got, want)
		}
	}

	// The remote session selects a different account even when both local-only headers are present.
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer local-fixture" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		fmt.Fprintf(w, `{"user_id":%d,"banned":false}`, id+1)
	}))
	defer upstream.Close()
	remote := dailyMux(t, "test", upstream.URL+"/verify", db)
	expectDaily(t, dailyRequest(remote, "GET", uid, "control", "local-fixture", ""), true)
	p = expectDaily(t, dailyRequest(remote, "PUT", uid, "control", "local-fixture", `{"nickname":"月"}`), false)
	if p["experimentGroup"] != "full" || p["role"] != "student" {
		t.Fatalf("wrong verified user's defaults: %v", p)
	}
	if p := expectDaily(t, dailyRequest(mux, "GET", uid, "", "", ""), false); p["nickname"] != twelve {
		t.Fatal("one account's update affected another")
	}
}
