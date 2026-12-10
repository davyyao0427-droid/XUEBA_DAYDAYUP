package plaza

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"xueba.local/server/internal/content"
)

func TestPlaza04NodeMetricsAndLogPrivacy(t *testing.T) {
	const token = "internal-credentials-for-metric-test"
	t.Setenv("PLAZA_INTERNAL_TOKEN", token)
	var attempts atomic.Int32
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if attempts.Add(1) == 1 {
			w.WriteHeader(503)
			return
		}
		w.WriteHeader(204)
	}))
	defer api.Close()
	rooms := NewRooms(func() content.PlazaConfig {
		return content.PlazaConfig{Capacity: 1, TickHz: 10, ReserveSeconds: 30, MaxRoomsPerNode: 1, UsageReportSeconds: 60, MapHalfSizeCm: 2000, MaxSpeedCmPerSec: 1000}
	}, time.Now)
	var logs bytes.Buffer
	rooms.metrics.log = slog.New(slog.NewJSONHandler(&logs, nil))
	usage, err := newUsageReporter(api.URL, token)
	if err != nil {
		t.Fatal(err)
	}
	rooms.usage = usage
	listener := func() net.Listener {
		l, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		return l
	}
	public, admin := listener(), listener()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- serve(ctx, public, admin, rooms, func() bool { return true }, func() {}) }()
	defer func() {
		cancel()
		if err := <-done; err != nil {
			t.Error(err)
		}
	}()
	client := &http.Client{Timeout: 2 * time.Second}
	defer client.CloseIdleConnections()
	request := func(method, path string, body []byte, want int) []byte {
		t.Helper()
		req, err := http.NewRequest(method, "http://"+admin.Addr().String()+path, bytes.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("X-Internal-Token", token)
		resp, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != want {
			t.Fatalf("%s status %d, want %d", method, resp.StatusCode, want)
		}
		raw, err := io.ReadAll(resp.Body)
		if err != nil {
			t.Fatal(err)
		}
		return raw
	}
	scrape := func() map[string]float64 {
		t.Helper()
		values := make(map[string]float64)
		for _, line := range strings.Split(string(request("GET", "/metrics", nil, 200)), "\n") {
			if fields := strings.Fields(line); len(fields) == 2 && strings.HasPrefix(fields[0], "fp_plaza_") {
				v, err := strconv.ParseFloat(fields[1], 64)
				if err != nil {
					t.Fatal(err)
				}
				values[fields[0]] = v
			}
		}
		return values
	}
	req := roomReq03(42, "")
	req.Nickname = "指标测试保密昵称"
	data, err := json.Marshal(req)
	if err != nil {
		t.Fatal(err)
	}
	const reserve = "/internal/plaza/reserve"
	var seat Reservation
	if err := json.Unmarshal(request("POST", reserve, data, 200), &seat); err != nil {
		t.Fatal(err)
	}
	request("POST", reserve, data, 409)
	c, _, err := websocket.DefaultDialer.Dial("ws://"+public.Addr().String()+"/plaza/ws", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	wsHello(t, c, seat.Token, 1)
	wsRead(t, c, "welcome")
	wsRead(t, c, "snap")
	wsSend(t, c, map[string]any{"t": "move", "x": 1001, "z": 0, "d": 3, "m": 1})
	snap := wsRead(t, c, "snap")
	ps := snap["ps"].([]any)
	if len(ps) != 1 || ps[0].([]any)[1] != float64(1001) {
		t.Fatal("missing accepted movement")
	}
	deadline := time.Now().Add(3 * time.Second)
	for {
		m := scrape()
		if m["fp_plaza_messages_received_per_second"] > 0 && m["fp_plaza_messages_sent_per_second"] > 0 {
			if m["fp_plaza_players"] != 1 || m["fp_plaza_rooms"] != 1 || m["fp_plaza_tick_duration_seconds_count"] < 2 {
				t.Fatal("live occupancy or tick histogram missing")
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("message rates missing")
		}
		time.Sleep(15 * time.Millisecond)
	}
	request("DELETE", "/internal/plaza/sessions/"+req.SessionID, nil, 204)
	wsKicked(t, c, "REPLACED")
	for attempts.Load() < 2 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	m := scrape()
	for name, want := range map[string]float64{
		"fp_plaza_usage_failures_total": 1, `fp_plaza_kicks_total{reason="REPLACED"}`: 1,
		`fp_plaza_reservations_total{result="accepted"}`: 1, `fp_plaza_reservations_total{result="rejected"}`: 1,
		"fp_plaza_players": 0, "fp_plaza_rooms": 0, "fp_plaza_messages_received_total": 2,
	} {
		if got, ok := m[name]; !ok || got != want {
			t.Errorf("metric %s=%v present=%v, want %v", name, got, ok, want)
		}
	}
	var record map[string]any
	if err := json.Unmarshal(logs.Bytes(), &record); err != nil || record["reason"] != "REPLACED" {
		t.Fatalf("missing kick log (%v)", err)
	}
	for _, secret := range []string{req.Nickname, token, seat.Token, req.SessionID} {
		if strings.Contains(logs.String(), secret) {
			t.Fatal("log disclosed a private field")
		}
	}
}
