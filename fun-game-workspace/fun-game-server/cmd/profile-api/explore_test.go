package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"xueba.local/server/internal/platform/httpsrv"
)

const explorePath = "/api/explore/loadout"
const grantPath = "/internal/explore/skins"

func forestRoutes(t *testing.T, pool *pgxpool.Pool, session http.HandlerFunc) *http.ServeMux {
	t.Helper()
	upstream := httptest.NewServer(session)
	t.Cleanup(upstream.Close)
	t.Setenv("FUN_MAIN_BASE_URL", upstream.URL)
	t.Setenv("FUN_MAIN_INTERNAL_TOKEN", "test-main-key")
	t.Setenv("FUN_EXPLORE_SYNC_TOKEN", "test-rewards-key")
	server := &httpsrv.Server{Mux: http.NewServeMux()}
	if err := testAPI(t).setup(server, pool, nil); err != nil {
		t.Fatal(err)
	}
	return server.Mux
}

func forestRequest(h http.Handler, method, path, session, body string, headers map[string]string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if session != "" {
		req.AddCookie(&http.Cookie{Name: "ps_session", Value: session})
	}
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func expectForestStatus(t *testing.T, res *httptest.ResponseRecorder, want int) {
	t.Helper()
	if res.Code != want {
		t.Fatalf("HTTP %d, want %d: %s", res.Code, want, res.Body.String())
	}
	if res.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("personal selection can be cached")
	}
}

func TestM09ExploreIdentity(t *testing.T) {
	mux := forestRoutes(t, nil, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" || r.URL.Path != "/internal/game/session" || r.Header.Get("X-Internal-Token") != "test-main-key" {
			t.Error("wrong session validation request")
			w.WriteHeader(500)
			return
		}
		switch r.Header.Get("Authorization") {
		case "Bearer expired":
			w.WriteHeader(401)
		case "Bearer banned":
			fmt.Fprint(w, `{"user_id":9,"banned":true}`)
		case "Bearer service-down":
			w.WriteHeader(500)
		case "Bearer incomplete":
			fmt.Fprint(w, `{"user_id":9}`)
		default:
			t.Error("unexpected credential reached verifier")
			w.WriteHeader(500)
		}
	})
	for _, tc := range []struct {
		token string
		want  int
	}{{"", 401}, {"expired", 401}, {"banned", 403}, {"service-down", 503}, {"incomplete", 503}} {
		t.Run("session-"+tc.token, func(t *testing.T) {
			res := forestRequest(mux, "GET", explorePath, tc.token, "", map[string]string{"X-User-Id": "100"})
			expectForestStatus(t, res, tc.want)
		})
	}
	expectForestStatus(t, forestRequest(mux, "PUT", grantPath, "", `{"userId":1,"ownedSkins":["classic","knight"]}`, nil), 401)
}

func TestM09ExplorePostgres(t *testing.T) {
	dsn := os.Getenv("FUN_EXPLORE_TEST_PG_DSN")
	if dsn == "" {
		t.Skip("set FUN_EXPLORE_TEST_PG_DSN to a migrated, isolated test database")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	uid := time.Now().UnixNano()
	other := uid + 1
	if _, err = pool.Exec(ctx, "INSERT INTO fp.fp_user_profile(user_id,avatar_id) VALUES($1,'av_green_classic')", uid); err != nil {
		t.Fatal(err)
	}
	defer func() {
		for _, q := range []string{"DELETE FROM fp.fp_explore_loadout WHERE user_id IN ($1,$2)", "DELETE FROM fp.fp_user_profile WHERE user_id IN ($1,$2)"} {
			if _, err := pool.Exec(ctx, q, uid, other); err != nil {
				t.Error(err)
			}
		}
	}()
	mux := forestRoutes(t, pool, func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Internal-Token") != "test-main-key" {
			w.WriteHeader(403)
			return
		}
		switch r.Header.Get("Authorization") {
		case "Bearer first":
			fmt.Fprintf(w, `{"user_id":"%d","grade":2,"region":"local","banned":false}`, uid)
		case "Bearer second":
			fmt.Fprintf(w, `{"user_id":%d,"banned":false}`, other)
		default:
			w.WriteHeader(401)
		}
	})
	read := func(session, id, skin string, no int, owned []string) {
		t.Helper()
		res := forestRequest(mux, "GET", explorePath+"?userId="+strconv.FormatInt(uid, 10), session, "", map[string]string{"X-User-Id": strconv.FormatInt(uid, 10)})
		expectForestStatus(t, res, 200)
		var response struct {
			Version int
			Trainer struct {
				ID           string
				OwnedSkins   []string
				EquippedSkin string
			}
			Companion struct{ No int }
		}
		if err := json.Unmarshal(res.Body.Bytes(), &response); err != nil {
			t.Fatal(err)
		}
		if response.Version != 1 || response.Trainer.ID != id || response.Trainer.EquippedSkin != skin || response.Companion.No != no || !reflect.DeepEqual(owned, response.Trainer.OwnedSkins) {
			t.Fatalf("unexpected loadout: %s", res.Body.Bytes())
		}
	}
	read("first", "green", "", 174, []string{"classic"})
	read("second", "blue", "", 174, []string{"classic"})
	if _, err = pool.Exec(ctx, "UPDATE fp.fp_user_profile SET avatar_id='av_orange_classic' WHERE user_id=$1", uid); err != nil {
		t.Fatal(err)
	}
	read("first", "orange", "", 174, []string{"classic"})
	selected := `{"version":1,"trainer":{"id":"purple","equippedSkin":"knight"},"companion":{"no":187}}`
	save := func(body string, want int) {
		t.Helper()
		expectForestStatus(t, forestRequest(mux, "PUT", explorePath, "first", body, nil), want)
	}
	save(selected, 403)
	grant := func(skins string, want int) {
		t.Helper()
		body := fmt.Sprintf(`{"userId":"%d","ownedSkins":%s}`, uid, skins)
		res := forestRequest(mux, "PUT", grantPath, "", body, map[string]string{"X-Internal-Token": "test-rewards-key"})
		expectForestStatus(t, res, want)
	}
	grant(`["classic","knight"]`, 204)
	read("first", "orange", "", 174, []string{"classic", "knight"})
	save(selected, 204)
	save(selected, 204)
	read("first", "purple", "knight", 187, []string{"classic", "knight"})
	read("second", "blue", "", 174, []string{"classic"})
	for _, invalid := range []string{
		strings.Replace(selected, `"purple"`, `"gold"`, 1),
		strings.Replace(selected, "187", "131", 1),
		strings.Replace(selected, `"knight"`, `"custom"`, 1),
		strings.Replace(selected, `"id":`, `"ownedSkins":["knight"],"id":`, 1),
		strings.Replace(selected, `"version":1`, `"version":2`, 1),
		selected + "{}", `{"version":1,"trainer":{"id":"blue"}}`,
	} {
		save(invalid, 400)
	}
	read("first", "purple", "knight", 187, []string{"classic", "knight"})
	expectForestStatus(t, forestRequest(mux, "PUT", explorePath, "first", selected, map[string]string{"Origin": "https://different.example"}), 403)
	expectForestStatus(t, forestRequest(mux, "PUT", explorePath, "first", selected, map[string]string{"Content-Type": "text/plain"}), 415)
	grant(`["classic"]`, 204)
	read("first", "purple", "", 187, []string{"classic"})
	save(selected, 403)
	native := forestRequest(mux, "PUT", explorePath, "", `{"version":1,"trainer":{"id":"orange"},"companion":{"no":129}}`, map[string]string{"Authorization": "Bearer second"})
	expectForestStatus(t, native, 204)
	read("second", "orange", "", 129, []string{"classic"})
	// Revoking and equipping contend on the same row. Either write order must leave the skin revoked.
	grant(`["classic","knight"]`, 204)
	start := make(chan struct{})
	equipped := make(chan *httptest.ResponseRecorder, 1)
	revoked := make(chan *httptest.ResponseRecorder, 1)
	go func() { <-start; equipped <- forestRequest(mux, "PUT", explorePath, "first", selected, nil) }()
	go func() {
		<-start
		payload := fmt.Sprintf(`{"userId":"%d","ownedSkins":["classic"]}`, uid)
		revoked <- forestRequest(mux, "PUT", grantPath, "", payload, map[string]string{"X-Internal-Token": "test-rewards-key"})
	}()
	close(start)
	expectForestStatus(t, <-revoked, 204)
	if status := (<-equipped).Code; status != 204 && status != 403 {
		t.Fatalf("unexpected concurrent write result: %d", status)
	}
	read("first", "purple", "", 187, []string{"classic"})
}
