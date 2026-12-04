package httpsrv

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"
)

func Test02PracticeSessionModes(t *testing.T) {
	for _, tc := range []struct {
		name, env, testID, auth string
		uid                     int64
		code                    ErrorCode
	}{
		{"local-id", "local", "23", "", 23, ""},
		{"local-missing-id", "local", "", "Bearer local-test", 0, CodeSessionInvalid},
		{"local-zero-id", "local", "0", "", 0, CodeSessionInvalid},
		{"local-malformed-id", "local", "23,24", "", 0, CodeSessionInvalid},
		{"missing", "dev", "", "", 0, CodeSessionInvalid},
		{"ignores-test-id", "dev", "23", "", 0, CodeSessionInvalid},
		{"bad-scheme", "dev", "", "Basic local-test", 0, CodeSessionInvalid},
		{"empty-bearer", "dev", "", "Bearer ", 0, CodeSessionInvalid},
		{"invalid-bearer", "dev", "", "Bearer one two", 0, CodeSessionInvalid},
		{"missing-verifier", "dev", "23", "Bearer local-test", 0, CodeAccountNotConfigured},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, "/api/profile", nil)
			if tc.testID != "" {
				r.Header.Set("X-User-Id", tc.testID)
			}
			if tc.auth != "" {
				r.Header.Set("Authorization", tc.auth)
			}
			uid, code := NewPracticeSession(tc.env, "", nil).Verify(r)
			if uid != tc.uid || code != tc.code {
				t.Fatalf("got (%d, %s), want (%d, %s)", uid, code, tc.uid, tc.code)
			}
		})
	}
}

func Test02PracticeAccountEndpoint(t *testing.T) {
	const fixture = "example-session"
	t.Setenv("FUN_MAIN_INTERNAL_TOKEN", "internal-test")
	t.Setenv("FUN_MAIN_BASE_URL", "")
	for _, tc := range []struct {
		name         string
		status       int
		reply        string
		uid          int64
		code         ErrorCode
		mainEndpoint bool
	}{
		{"exact-url", 200, `{"user_id":37,"banned":false}`, 37, "", false},
		{"old-stub-format", 200, `{"user_id":37,"grade":3,"region":"test","banned":false}`, 37, "", true},
		{"rejected", 401, "", 0, CodeSessionInvalid, false},
		{"forbidden", 403, "", 0, CodeBanned, false},
		{"banned-account", 200, `{"user_id":37,"banned":true}`, 0, CodeBanned, false},
		{"dependency-error", 503, "", 0, CodeDependencyUnavailable, false},
		{"invalid-verification", 200, `{"user_id":0,"banned":false}`, 0, CodeDependencyUnavailable, false},
		{"unusable-reply", 200, `{}`, 0, CodeDependencyUnavailable, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path := "/testing/sdk/session?mode=fixture"
			if tc.mainEndpoint {
				path = "/internal/game/session"
			}
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				body, err := io.ReadAll(r.Body)
				if err != nil || string(body) != "{}" || r.Method != http.MethodPost || r.URL.RequestURI() != path {
					t.Error("incorrect account verification request")
				}
				if r.Header.Get("Authorization") != "Bearer "+fixture || r.Header.Get("X-Request-Id") != "practice-02" || r.Header.Get("X-User-Id") != "" {
					t.Error("incorrect verification headers")
				}
				if (r.Header.Get("X-Internal-Token") == "internal-test") != tc.mainEndpoint {
					t.Error("incorrect internal authentication for endpoint")
				}
				w.WriteHeader(tc.status)
				_, _ = io.WriteString(w, tc.reply)
			}))
			defer srv.Close()
			t.Setenv("FUN_MAIN_BASE_URL", srv.URL)
			sessions := NewPracticeSession("dev", srv.URL+path, nil)
			r := httptest.NewRequest(http.MethodGet, "/api/profile", nil)
			r.Header.Set("Authorization", "Bearer "+fixture)
			r.Header.Set("X-User-Id", "93")
			r.Header.Set("X-Request-Id", "practice-02")
			r = withTrace(httptest.NewRecorder(), r)
			uid, code := sessions.Verify(r)
			if uid != tc.uid || code != tc.code {
				t.Fatalf("got (%d, %s), want (%d, %s)", uid, code, tc.uid, tc.code)
			}
		})
	}
}

func Test02PracticeSessionRedis(t *testing.T) {
	addr := os.Getenv("FUN_PROFILE_TEST_REDIS_ADDR")
	if addr == "" {
		t.Skip("requires isolated Redis")
	}
	ctx := context.Background()
	rdb := redis.NewClient(&redis.Options{Addr: addr})
	defer rdb.Close()

	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch calls.Add(1) {
		case 1:
			w.WriteHeader(http.StatusUnauthorized)
		case 2:
			_, _ = io.WriteString(w, `{"user_id":37,"banned":false}`)
		default:
			w.WriteHeader(http.StatusServiceUnavailable)
		}
	}))
	defer srv.Close()
	sessions := NewPracticeSession("dev", srv.URL, rdb)
	fixture := "token-for-cache-test"
	key := sessions.cacheKey(fixture)
	if strings.Contains(key, fixture) {
		t.Fatal("cache key contains credential")
	}
	defer rdb.Del(ctx, key)
	r := httptest.NewRequest(http.MethodGet, "/api/profile", nil)
	r.Header.Set("Authorization", "Bearer "+fixture)
	if _, code := sessions.Verify(r); code != CodeSessionInvalid {
		t.Fatalf("expected invalid session, got %s", code)
	}
	if n, err := rdb.Exists(ctx, key).Result(); err != nil || n != 0 {
		t.Fatal("rejected verification must leave no cache entry")
	}
	for i := 0; i < 2; i++ {
		if uid, code := sessions.Verify(r); uid != 37 || code != "" {
			t.Fatalf("expected verified identity, got (%d, %s)", uid, code)
		}
	}
	if calls.Load() != 2 {
		t.Fatal("cache hit called upstream")
	}
	if ttl, err := rdb.TTL(ctx, key).Result(); err != nil || ttl <= 0 || ttl > 3*time.Minute {
		t.Fatalf("unexpected session cache TTL: %v", ttl)
	}
	if other := NewPracticeSession("dev", srv.URL+"/other", rdb); other.cacheKey(fixture) == key {
		t.Fatal("cache key must distinguish account endpoints")
	}
	if err := rdb.Del(ctx, key).Err(); err != nil {
		t.Fatal(err)
	}
	if _, code := sessions.Verify(r); code != CodeDependencyUnavailable {
		t.Fatalf("expected upstream failure on cache miss, got %s", code)
	}
}

func Test02PracticeLocalAccountStub(t *testing.T) {
	base := os.Getenv("FUN_PROFILE_TEST_STUB_URL")
	if base == "" {
		t.Skip("requires the local mainproject-stub")
	}
	t.Setenv("FUN_MAIN_BASE_URL", base)
	t.Setenv("FUN_MAIN_INTERNAL_TOKEN", "test-profile-06")
	verifyURL := strings.TrimSuffix(base, "/") + "/internal/game/session"
	account := NewPracticeSession("dev", verifyURL, nil)
	for _, tc := range []struct {
		fixture string
		uid     int64
		code    ErrorCode
	}{
		{"local-student-a", 10001, ""},
		{"local-student-b", 10002, ""},
		{"local-banned", 0, CodeBanned},
		{"unknown-fixture", 0, CodeSessionInvalid},
	} {
		t.Run(tc.fixture, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, "/api/profile", nil)
			r.Header.Set("Authorization", "Bearer "+tc.fixture)
			r.Header.Set("X-User-Id", "90000")
			uid, code := account.Verify(r)
			if uid != tc.uid || code != tc.code {
				t.Fatalf("got (%d, %s), want (%d, %s)", uid, code, tc.uid, tc.code)
			}
		})
	}
}
