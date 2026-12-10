package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/httpsrv"
)

func TestPlaza01ConfigRequiredFieldsAndRanges(t *testing.T) {
	cfg := task03Fixture(t)
	path := filepath.Join(t.TempDir(), "rules.json")
	task03Write(t, path, cfg)
	store, err := content.OpenConfig(path)
	if err != nil {
		t.Fatal(err)
	}
	want := content.PlazaConfig{
		Capacity: 20, TickHz: 10, MapHalfSizeCm: 2000, MaxSpeedCmPerSec: 1000,
		IdleKickSeconds: 600, ReserveSeconds: 30, UsageReportSeconds: 60,
		MaxRoomsPerNode: 200, ShowNicknames: true, BackgroundLeaveSeconds: 30,
	}
	if got := store.Snapshot().Plaza; got != want {
		t.Fatalf("shipped plaza config = %+v, want %+v", got, want)
	}
	checkInvalid := func(t *testing.T, field string) {
		t.Helper()
		task03Write(t, path, cfg)
		if _, err := content.OpenConfig(path); err == nil || !strings.Contains(err.Error(), field) {
			t.Fatalf("expected invalid %s to prevent opening config, got %v", field, err)
		}
	}
	plaza := cfg["plaza"].(map[string]any)
	delete(cfg, "plaza")
	checkInvalid(t, "plaza")
	cfg["plaza"] = plaza
	for _, field := range []string{"capacity", "tickHz", "mapHalfSizeCm", "maxSpeedCmPerSec", "idleKickSeconds", "reserveSeconds", "usageReportSeconds", "maxRoomsPerNode", "showNicknames", "backgroundLeaveSeconds"} {
		t.Run(field, func(t *testing.T) {
			saved := plaza[field]
			defer func() { plaza[field] = saved }()
			delete(plaza, field)
			checkInvalid(t, field)
			if field != "showNicknames" {
				for _, value := range []int{0, -1} {
					plaza[field] = value
					checkInvalid(t, field)
				}
			}
		})
	}
}

func TestPlaza01PublicConfigFollowsLastValidRelease(t *testing.T) {
	cfg := task03Fixture(t)
	path := filepath.Join(t.TempDir(), "rules.json")
	task03Write(t, path, cfg)
	store, err := content.OpenConfig(path)
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	content.RegisterConfig(mux, store, httpsrv.NewPracticeSession("local", "", nil), true)
	check := func(want map[string]any) {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/api/config", nil)
		req.Header.Set("X-User-Id", "72")
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		var reply struct{ Plaza map[string]any }
		if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &reply) != nil || !reflect.DeepEqual(reply.Plaza, want) {
			t.Fatalf("GET /api/config returned %d, plaza = %v, want %v", rec.Code, reply.Plaza, want)
		}
	}
	want := map[string]any{
		"capacity": float64(20), "idleKickSeconds": float64(600),
		"showNicknames": true, "backgroundLeaveSeconds": float64(30),
	}
	check(want)
	plaza := cfg["plaza"].(map[string]any)
	want["capacity"], want["idleKickSeconds"] = float64(24), float64(360)
	want["showNicknames"], want["backgroundLeaveSeconds"] = false, float64(15)
	for key, value := range want {
		plaza[key] = value
	}
	task03Write(t, path, cfg)
	if err := store.Reload(); err != nil {
		t.Fatal(err)
	}
	check(want)
	plaza["tickHz"] = 0
	plaza["capacity"] = 1
	task03Write(t, path, cfg)
	if err := store.Reload(); err == nil {
		t.Fatal("invalid plaza reload succeeded")
	}
	check(want)
}
