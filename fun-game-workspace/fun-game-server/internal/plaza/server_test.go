package plaza

import (
	"context"
	"io"
	"net"
	"net/http"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"xueba.local/server/internal/content"
)

func TestPlaza01Listeners(t *testing.T) {
	listen := func() net.Listener {
		t.Helper()
		l, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { l.Close() })
		return l
	}
	public, admin := listen(), listen()
	t.Setenv("PLAZA_INTERNAL_TOKEN", allocatorTestToken)
	rooms := NewRooms(func() content.PlazaConfig { return allocatorConfig }, time.Now)
	t.Cleanup(rooms.Close)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	done := make(chan error, 1)
	go func() { done <- serve(ctx, public, admin, rooms, func() bool { return true }, func() {}) }()
	t.Cleanup(func() {
		cancel()
		select {
		case err := <-done:
			if err != nil {
				t.Errorf("serve: %v", err)
			}
		case <-time.After(5 * time.Second):
			t.Error("server failed to stop")
		}
	})
	client := &http.Client{Timeout: 2 * time.Second}
	defer client.CloseIdleConnections()
	for _, tc := range []struct {
		listener net.Listener
		method   string
		want     int
	}{
		{admin, "GET", 200},
		{public, "GET", 404},
		{admin, "POST", 405},
	} {
		req, err := http.NewRequestWithContext(ctx, tc.method, "http://"+tc.listener.Addr().String()+"/healthz", nil)
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("X-Internal-Token", allocatorTestToken)
		res, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(res.Body)
		res.Body.Close()
		if err != nil || res.StatusCode != tc.want {
			t.Fatalf("%s %s: status %d, read error %v", tc.method, req.URL, res.StatusCode, err)
		}
		if tc.want == 200 && (string(body) != `{"ok":true}` || res.Header.Get("Content-Type") != "application/json") {
			t.Errorf("health response: %q, type %q", body, res.Header.Get("Content-Type"))
		}
	}
	conn, _, err := websocket.DefaultDialer.DialContext(ctx, "ws://"+public.Addr().String()+"/plaza/ws", nil)
	if err != nil {
		t.Fatalf("public websocket: %v", err)
	}
	conn.Close()

	// The admin listener must never upgrade a connection, even with its internal credential.
	headers := http.Header{"X-Internal-Token": []string{allocatorTestToken}}
	conn, res, err := websocket.DefaultDialer.DialContext(ctx, "ws://"+admin.Addr().String()+"/plaza/ws", headers)
	if conn != nil {
		conn.Close()
		t.Fatal("unexpected websocket upgrade on admin port")
	}
	if res == nil || err != websocket.ErrBadHandshake {
		t.Fatalf("expected a refused admin handshake, got %v", err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusNotFound {
		t.Fatalf("admin websocket status = %d", res.StatusCode)
	}
}
