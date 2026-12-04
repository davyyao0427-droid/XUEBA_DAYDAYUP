package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"

	"xueba.local/server/internal/testdb"
)

// Task 00 recorded a single-field error body for the forest client. It still
// consumes that contract alongside the daily-practice API's three-field errors.
func Test21ForestV1ErrorContract(t *testing.T) {
	db := testdb.New(t)
	mux := forestRoutes(t, db, func(w http.ResponseWriter, r *http.Request) {
		switch r.Header.Get("Authorization") {
		case "Bearer forest-fixture":
			fmt.Fprint(w, `{"user_id":21,"banned":false}`)
		case "Bearer banned-fixture":
			fmt.Fprint(w, `{"user_id":22,"banned":true}`)
		default:
			w.WriteHeader(http.StatusServiceUnavailable)
		}
	})
	const valid = `{"version":1,"trainer":{"id":"blue"},"companion":{"no":174}}`
	for _, tc := range []struct {
		name, method, cookie, body string
		headers                    map[string]string
		status                     int
		code                       string
	}{
		{"no session", "GET", "", "", map[string]string{"X-User-Id": "21"}, 401, "SESSION_INVALID"},
		{"inconsistent credentials", "GET", "forest-fixture", "", map[string]string{"Authorization": "Bearer different-fixture"}, 401, "SESSION_INVALID"},
		{"banned", "GET", "banned-fixture", "", nil, 403, "BANNED"},
		{"verifier unavailable", "GET", "unavailable-fixture", "", nil, 503, "DEPENDENCY_UNAVAILABLE"},
		{"invalid selection", "PUT", "forest-fixture", strings.Replace(valid, "174", "131", 1), nil, 400, "INVALID_SELECTION"},
		{"locked skin", "PUT", "forest-fixture", strings.Replace(valid, `"blue"`, `"blue","equippedSkin":"knight"`, 1), nil, 403, "SKIN_LOCKED"},
		{"owned skins read only", "PUT", "forest-fixture", strings.Replace(valid, `"blue"`, `"blue","ownedSkins":["classic"]`, 1), nil, 400, "INVALID_PAYLOAD"},
		{"trailing JSON", "PUT", "forest-fixture", valid + "{}", nil, 400, "INVALID_PAYLOAD"},
		{"body limit", "PUT", "forest-fixture", valid + strings.Repeat(" ", 4097-len(valid)), nil, 400, "INVALID_PAYLOAD"},
		{"media type", "PUT", "forest-fixture", valid, map[string]string{"Content-Type": "text/plain"}, 415, "JSON_REQUIRED"},
		{"cross-site", "PUT", "forest-fixture", valid, map[string]string{"Sec-Fetch-Site": "cross-site"}, 403, "ORIGIN_REJECTED"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			res := forestRequest(mux, tc.method, explorePath, tc.cookie, tc.body, tc.headers)
			expectForestStatus(t, res, tc.status)
			var body map[string]string
			if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil || !reflect.DeepEqual(body, map[string]string{"error": tc.code}) {
				t.Fatalf("unexpected forest error body: %s", res.Body)
			}
		})
	}
}

func Test21ForestSelectionIndependentOfPracticeSprite(t *testing.T) {
	const uid = 21
	db := testdb.New(t)
	t.Setenv("FUN_ENV", "local")
	mux := forestRoutes(t, db, func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer forest-fixture" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		fmt.Fprint(w, `{"user_id":21,"banned":false}`)
	})
	read := func(trainer string, companion int) {
		t.Helper()
		res := forestRequest(mux, "GET", explorePath, "forest-fixture", "", map[string]string{"Authorization": "Bearer forest-fixture"})
		expectForestStatus(t, res, 200)
		want := map[string]any{"version": 1.0, "trainer": map[string]any{"id": trainer, "ownedSkins": []any{"classic"}}, "companion": map[string]any{"no": float64(companion)}}
		var got map[string]any
		if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil || !reflect.DeepEqual(got, want) {
			t.Fatalf("forest selection = %s, want %v", res.Body, want)
		}
	}
	read("blue", 174)
	var stored bool
	if err := db.QueryRow(context.Background(), "SELECT EXISTS (SELECT 1 FROM fp.fp_explore_loadout WHERE user_id=$1)", uid).Scan(&stored); err != nil || stored {
		t.Fatalf("first forest GET wrote a selection: exists=%v, err=%v", stored, err)
	}
	save := func(trainer string, no int) {
		t.Helper()
		body := fmt.Sprintf(`{"version":1,"trainer":{"id":%q},"companion":{"no":%d}}`, trainer, no)
		res := forestRequest(mux, "PUT", explorePath, "forest-fixture", body, nil)
		expectForestStatus(t, res, 204)
		if res.Body.Len() != 0 {
			t.Fatal("expected empty response to saved selection")
		}
	}
	save("green", 187)
	p := expectDaily(t, spriteRequest05(mux, "PUT", "/api/profile", uid, "", `{"nickname":"测试"}`), false)
	if p["activeSprite"] != nil {
		t.Fatal("forest selection created a daily-practice active sprite")
	}
	tx := begin05(t, db)
	sprite := grant05(t, tx, uid, 129, "forest-independent", time.Now())
	if err := tx.Commit(context.Background()); err != nil {
		t.Fatal(err)
	}
	var active struct{ SpriteID string }
	spriteJSON05(t, spriteRequest05(mux, "PUT", "/api/sprites/active", uid, "", fmt.Sprintf(`{"spriteId":%q}`, sprite)), &active)
	if active.SpriteID != sprite {
		t.Fatal("daily-practice selection did not return the granted sprite")
	}
	read("green", 187)
	save("orange", 130)
	read("orange", 130)
	p = expectDaily(t, spriteRequest05(mux, "GET", "/api/profile", uid, "", ""), false)
	summary, _ := p["activeSprite"].(map[string]any)
	if summary["spriteId"] != sprite || summary["speciesNo"] != 129.0 {
		t.Fatal("saving the forest selection changed the daily-practice active sprite")
	}
}
