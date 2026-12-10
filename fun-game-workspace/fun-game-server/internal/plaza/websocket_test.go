package plaza

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"xueba.local/server/internal/content"
)

type wsFixture struct {
	rooms   *Rooms
	handler *websocketHandler
	url     string
	seconds atomic.Int64
	next    int
}

func startWS(t *testing.T, showNick bool) *wsFixture {
	t.Helper()
	f := &wsFixture{}
	cfg := content.PlazaConfig{Capacity: 20, TickHz: 10, MapHalfSizeCm: 2000, ReserveSeconds: 30, MaxRoomsPerNode: 200, ShowNicknames: showNick}
	f.rooms = NewRooms(func() content.PlazaConfig { return cfg }, func() time.Time { return time.Unix(f.seconds.Load(), 0) })
	f.handler = newWebsocketHandler(f.rooms)
	mux := http.NewServeMux()
	mux.Handle("GET /plaza/ws", f.handler)
	server := httptest.NewServer(mux)
	f.url = "ws" + strings.TrimPrefix(server.URL, "http") + "/plaza/ws"
	t.Cleanup(func() {
		server.Close()
		f.handler.Close()
		f.rooms.Close()
	})
	return f
}

func (f *wsFixture) reserve(t *testing.T, user int64) Reservation {
	t.Helper()
	f.next++
	seat, err := f.rooms.Reserve(ReserveRequest{
		SessionID: fmt.Sprintf("%032x", f.next), UserID: user, Nickname: fmt.Sprintf("用户%d", user),
		TrainerID: "trainer", SkinID: "skin", SpeciesNo: 23, Level: 7, MaxStayMs: 72500,
	})
	if err != nil {
		t.Fatal(err)
	}
	return seat
}

func (f *wsFixture) connect(t *testing.T) *websocket.Conn {
	t.Helper()
	dialer := websocket.Dialer{HandshakeTimeout: 2 * time.Second}
	conn, _, err := dialer.Dial(f.url, http.Header{"Origin": []string{"http://localhost:7456"}})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	return conn
}

func wsSend(t *testing.T, c *websocket.Conn, msg any) {
	t.Helper()
	c.SetWriteDeadline(time.Now().Add(2 * time.Second))
	if err := c.WriteJSON(msg); err != nil {
		t.Fatal(err)
	}
}

func wsHello(t *testing.T, c *websocket.Conn, token string, version int) {
	t.Helper()
	wsSend(t, c, map[string]any{"t": "hello", "token": token, "v": version})
}

func wsRead(t *testing.T, c *websocket.Conn, kind string) map[string]any {
	t.Helper()
	c.SetReadDeadline(time.Now().Add(2 * time.Second))
	for {
		mt, raw, err := c.ReadMessage()
		if err != nil || mt != websocket.TextMessage || len(raw) > 8<<10 {
			t.Fatalf("reading %s: type=%d bytes=%d err=%v", kind, mt, len(raw), err)
		}
		var msg map[string]any
		if err := json.Unmarshal(raw, &msg); err != nil {
			t.Fatal(err)
		}
		if msg["t"] == "snap" && kind != "snap" {
			continue
		}
		if msg["t"] != kind {
			t.Fatalf("expected %s, got %v", kind, msg["t"])
		}
		return msg
	}
}

func wsClosed(t *testing.T, c *websocket.Conn, wait time.Duration) {
	t.Helper()
	c.SetReadDeadline(time.Now().Add(wait))
	_, _, err := c.ReadMessage()
	var timed net.Error
	if err == nil || (errors.As(err, &timed) && timed.Timeout()) {
		t.Fatalf("expected server to close connection, got %v", err)
	}
}

func wsKicked(t *testing.T, c *websocket.Conn, reason string) {
	t.Helper()
	if msg := wsRead(t, c, "kick"); msg["r"] != reason {
		t.Fatalf("kick = %v, want %s", msg, reason)
	}
	wsClosed(t, c, 2*time.Second)
}

func TestPlaza03WebSocketRoomEvents(t *testing.T) {
	for _, display := range []bool{true, false} {
		t.Run(fmt.Sprintf("showNick_%t", display), func(t *testing.T) {
			f := startWS(t, display)
			first := f.reserve(t, 1)
			c1 := f.connect(t)
			wsHello(t, c1, first.Token, 1)
			w1 := wsRead(t, c1, "welcome")
			if w1["room"] != first.RoomID || w1["slot"] != float64(first.Slot) || w1["cap"] != float64(20) || w1["hz"] != float64(10) || w1["showNick"] != display || w1["stayMs"] != float64(72500) || !reflect.DeepEqual(w1["ps"], []any{}) {
				t.Fatalf("first welcome = %v", w1)
			}
			second := f.reserve(t, 2)
			c2 := f.connect(t)
			wsHello(t, c2, second.Token, 1)
			w2 := wsRead(t, c2, "welcome")
			if second.RoomID != first.RoomID || second.Slot == first.Slot || w2["room"] != first.RoomID || w2["slot"] != float64(second.Slot) {
				t.Fatalf("second welcome = %v", w2)
			}

			positions := make([][]any, 2)
			for i, welcome := range []map[string]any{w1, w2} {
				pos, ok := welcome["you"].([]any)
				if !ok || len(pos) != 3 {
					t.Fatalf("spawn = %v", welcome["you"])
				}
				x, xOK := pos[0].(float64)
				z, zOK := pos[1].(float64)
				if !xOK || !zOK || math.Abs(x) > 2000 || math.Abs(z) > 2000 {
					t.Fatalf("spawn outside plaza: %v", pos)
				}
				positions[i] = pos
			}
			if reflect.DeepEqual(positions[0], positions[1]) {
				t.Fatal("both slots have identical spawn")
			}
			wantPlayer := func(slot int, nick string, pos []any) []any {
				if !display {
					nick = ""
				}
				return []any{float64(slot), nick, "trainer", "skin", float64(23), float64(7), pos[0], pos[1], pos[2], float64(0)}
			}
			if !reflect.DeepEqual(w2["ps"], []any{wantPlayer(first.Slot, "用户1", positions[0])}) {
				t.Fatalf("welcome roster = %v", w2["ps"])
			}
			join := wsRead(t, c1, "join")
			if !reflect.DeepEqual(join["p"], wantPlayer(second.Slot, "用户2", positions[1])) {
				t.Fatalf("join = %v", join)
			}
			wsSend(t, c2, map[string]string{"t": "leave"})
			if left := wsRead(t, c1, "left"); left["s"] != float64(second.Slot) {
				t.Fatalf("left = %v", left)
			}
			wsClosed(t, c2, 2*time.Second)
			third := f.reserve(t, 3)
			c3 := f.connect(t)
			wsHello(t, c3, third.Token, 1)
			wsRead(t, c3, "welcome")
			wsRead(t, c1, "join")
			c3.Close()
			if left := wsRead(t, c1, "left"); left["s"] != float64(third.Slot) {
				t.Fatalf("disconnect = %v", left)
			}
			wsSend(t, c1, map[string]any{"t": "ping", "c": 17})
			if msg := wsRead(t, c1, "pong"); msg["c"] != float64(17) {
				t.Fatalf("pong = %v", msg)
			}
		})
	}
}

func TestPlaza03WebSocketTokenAndVersion(t *testing.T) {
	f := startWS(t, true)
	seat := f.reserve(t, 1)
	for _, tc := range []struct {
		name, token, reason string
		version             int
	}{
		{"unknown", strings.Repeat("0", 32), "TOKEN_INVALID", 1},
		{"wrongVersion", seat.Token, "BAD_MESSAGE", 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c := f.connect(t)
			wsHello(t, c, tc.token, tc.version)
			wsKicked(t, c, tc.reason)
		})
	}
	otherNode := startWS(t, true)
	cross := otherNode.connect(t)
	wsHello(t, cross, seat.Token, 1)
	wsKicked(t, cross, "TOKEN_INVALID")
	active := f.connect(t)
	wsHello(t, active, seat.Token, 1)
	wsRead(t, active, "welcome")
	again := f.connect(t)
	wsHello(t, again, seat.Token, 1)
	wsKicked(t, again, "TOKEN_INVALID")
	expired := f.reserve(t, 2)
	f.seconds.Add(30)
	late := f.connect(t)
	wsHello(t, late, expired.Token, 1)
	wsKicked(t, late, "TOKEN_INVALID")
}

func TestPlaza03WebSocketReplaceSession(t *testing.T) {
	f := startWS(t, true)
	admit := func(uid int64) (*websocket.Conn, Reservation) {
		t.Helper()
		s := f.reserve(t, uid)
		c := f.connect(t)
		wsHello(t, c, s.Token, 1)
		wsRead(t, c, "welcome")
		return c, s
	}
	observer, _ := admit(5)
	old, s1 := admit(1)
	wsRead(t, observer, "join")
	fresh, s2 := admit(1)
	wsKicked(t, old, "REPLACED")
	if msg := wsRead(t, observer, "left"); msg["s"] != float64(s1.Slot) {
		t.Fatalf("left = %v", msg)
	}
	if msg := wsRead(t, observer, "join"); msg["p"].([]any)[0] != float64(s2.Slot) {
		t.Fatalf("join = %v", msg)
	}
	wsSend(t, fresh, map[string]any{"t": "ping", "c": 9})
	wsRead(t, fresh, "pong")
	if players, rooms := f.rooms.Counts(); players != 2 || rooms != 1 {
		t.Fatalf("after replacement players=%d rooms=%d", players, rooms)
	}
}

func TestPlaza03WebSocketHelloDeadline(t *testing.T) {
	f := startWS(t, true)
	notHello := f.connect(t)
	wsSend(t, notHello, map[string]any{"t": "ping", "c": 1})
	wsClosed(t, notHello, time.Second)
	idle := f.connect(t)
	start := time.Now()
	wsClosed(t, idle, 7*time.Second)
	if elapsed := time.Since(start); elapsed < 4500*time.Millisecond || elapsed > 6500*time.Millisecond {
		t.Fatalf("hello timeout = %v", elapsed)
	}
}

func TestPlaza03WebSocketShutdown(t *testing.T) {
	f := startWS(t, true)
	s := f.reserve(t, 1)
	active := f.connect(t)
	wsHello(t, active, s.Token, 1)
	wsRead(t, active, "welcome")
	waiting := f.connect(t)
	f.handler.Close()
	wsClosed(t, active, time.Second)
	wsClosed(t, waiting, time.Second)
	if players, rooms := f.rooms.Counts(); players != 0 || rooms != 0 {
		t.Fatalf("after shutdown players=%d rooms=%d", players, rooms)
	}
}
