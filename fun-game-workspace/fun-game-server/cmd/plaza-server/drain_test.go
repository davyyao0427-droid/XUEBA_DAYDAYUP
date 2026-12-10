package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"syscall"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"xueba.local/server/internal/plaza"
)

func TestPlaza04ProcessDrain(t *testing.T) {
	for _, trigger := range []string{"admin", "SIGTERM"} {
		t.Run(trigger, func(t *testing.T) {
			p := startRegisteredProcess(t)
			node := p.registration(t)
			client := &http.Client{Timeout: 2 * time.Second}
			t.Cleanup(client.CloseIdleConnections)
			post := func(path string, input any, want int, out any) {
				t.Helper()
				raw, err := json.Marshal(input)
				if err != nil {
					t.Fatal(err)
				}
				req, err := http.NewRequestWithContext(p.ctx, "POST", node.AdminURL+path, bytes.NewReader(raw))
				if err != nil {
					t.Fatal(err)
				}
				req.Header.Set("X-Internal-Token", processToken)
				res, err := client.Do(req)
				if err != nil {
					t.Fatal(err)
				}
				defer res.Body.Close()
				if res.StatusCode != want {
					t.Fatalf("POST %s: %d, want %d", path, res.StatusCode, want)
				}
				if out != nil {
					if err := json.NewDecoder(res.Body).Decode(out); err != nil {
						t.Fatal(err)
					}
				}
			}
			reserve := func(i int) plaza.ReserveRequest {
				return plaza.ReserveRequest{SessionID: fmt.Sprintf("%032x", i), UserID: int64(i), SpeciesNo: 2, Level: 1}
			}

			// An extra connection beyond the first batch keeps the real listener up
			// while we verify the registry record and a direct reservation refusal.
			var sockets []*websocket.Conn
			for i := 1; i <= 101; i++ {
				var seat plaza.Reservation
				post("/internal/plaza/reserve", reserve(i), http.StatusOK, &seat)
				ws, _, err := websocket.DefaultDialer.DialContext(p.ctx, node.WSURL, nil)
				if err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() { ws.Close() })
				if err := ws.WriteJSON(map[string]any{"t": "hello", "v": 1, "token": seat.Token}); err != nil {
					t.Fatal(err)
				}
				var welcome struct{ T string }
				ws.SetReadDeadline(time.Now().Add(2 * time.Second))
				if err := ws.ReadJSON(&welcome); err != nil || welcome.T != "welcome" {
					t.Fatalf("expected admission before drain: %v", err)
				}
				sockets = append(sockets, ws)
			}
			start := time.Now()
			if trigger == "SIGTERM" {
				if err := p.cmd.Process.Signal(syscall.SIGTERM); err != nil {
					t.Fatal(err)
				}
			} else {
				post("/internal/plaza/drain", nil, http.StatusAccepted, nil)
			}
			p.await(t, "draining registration", time.Second, func() bool { return p.registration(t).Draining })
			post("/internal/plaza/reserve", reserve(102), http.StatusConflict, nil)
			for i, ws := range sockets {
				ws.SetReadDeadline(time.Now().Add(3 * time.Second))
				for {
					var event struct{ T, R string }
					if err := ws.ReadJSON(&event); err != nil {
						t.Fatalf("socket %d closed before DRAINING: %v", i, err)
					}
					if event.T == "kick" {
						if event.R != "DRAINING" {
							t.Fatalf("socket %d: kick reason %s", i, event.R)
						}
						break
					}
				}
			}
			if elapsed := time.Since(start); elapsed < time.Second {
				t.Fatalf("all 101 connections received kicks after only %s", elapsed)
			}
			p.expectExit(t)
		})
	}
}
