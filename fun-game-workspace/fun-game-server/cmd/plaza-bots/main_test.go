package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"xueba.local/server/internal/content"
	"xueba.local/server/internal/plaza"
)

// Use the node's real room allocation, admission, movement rules and tick loop.
// The HTTP fixture stands in for the profile database and validates each step.
type localPlaza struct {
	server        *httptest.Server
	rooms         *plaza.Rooms
	mu            sync.Mutex
	steps         map[int64]int
	capacity      int
	beforeReserve func(string)
}

func testPlaza(t *testing.T, capacity int) *localPlaza {
	t.Helper()
	f := &localPlaza{steps: make(map[int64]int), capacity: capacity}
	f.rooms = plaza.NewRooms(func() content.PlazaConfig {
		return content.PlazaConfig{Capacity: capacity, MaxRoomsPerNode: 20, ReserveSeconds: 30, MapHalfSizeCm: 2000, MaxSpeedCmPerSec: 1000, TickHz: 10, IdleKickSeconds: 600}
	}, time.Now)
	mux := http.NewServeMux()
	mux.HandleFunc("/api/", f.profile)
	mux.HandleFunc("/ws", f.socket)
	f.server = httptest.NewServer(mux)
	t.Cleanup(func() { f.server.Close(); f.rooms.Close() })
	return f
}

func (f *localPlaza) profile(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	uid, err := strconv.ParseInt(r.Header.Get("X-User-Id"), 10, 64)
	if err != nil || uid < 1 || r.Header.Get("X-Experiment-Group") != "full" {
		w.WriteHeader(401)
		return
	}
	path := r.URL.Path
	var body map[string]any
	if r.Method == "POST" && (r.Header.Get("Content-Type") != "application/json" || json.NewDecoder(r.Body).Decode(&body) != nil) {
		w.WriteHeader(400)
		return
	}
	var out any
	switch path {
	case "/api/config":
		out = map[string]any{"plaza": map[string]int{"capacity": f.capacity}, "starterCards": []int{137}}
	case "/api/textbooks":
		out = map[string]any{"textbooks": []any{map[string]any{"open": false, "bookId": "closed", "grade": 3}, map[string]any{"open": true, "bookId": "open-fixture", "grade": 5}}}
	case "/api/profile":
		_, exists := f.steps[uid]
		out = map[string]bool{"newUser": !exists}
	case "/api/plaza/join":
		if f.steps[uid] != 4 {
			w.WriteHeader(400)
			return
		}
		preferred, _ := body["preferRoomId"].(string)
		if f.beforeReserve != nil {
			f.beforeReserve(preferred)
		}
		seat, err := f.rooms.Reserve(plaza.ReserveRequest{SessionID: strconv.FormatInt(uid, 10), UserID: uid, PreferRoomID: preferred})
		if err != nil {
			w.WriteHeader(409)
			return
		}
		out = map[string]any{"roomId": seat.RoomID, "wsUrl": "ws" + strings.TrimPrefix(f.server.URL, "http") + "/ws", "token": seat.Token, "mapHalfSizeCm": 2000, "maxSpeedCmPerSec": 1000}
	default:
		step, err := strconv.Atoi(strings.TrimPrefix(path, "/api/onboarding/"))
		if err != nil || step != f.steps[uid]+1 {
			w.WriteHeader(400)
			return
		}
		valid := false
		state := map[string]any{"onboardingStep": step}
		switch step {
		case 1:
			valid = body["role"] == "student" && body["grade"] == float64(5)
		case 2:
			valid = body["bookId"] == "open-fixture"
		case 3:
			valid = body["trainerId"] == "blue" && body["skinId"] == "classic" && body["nickname"] != ""
		case 4:
			valid = body["cardNo"] == float64(137)
			state["activeSprite"] = map[string]int{"speciesNo": 137}
		}
		if !valid {
			w.WriteHeader(400)
			return
		}
		f.steps[uid] = step
		out = map[string]any{"profile": state}
	}
	json.NewEncoder(w).Encode(out)
}

type testPeer chan any

func (p testPeer) Send(msg any)  { p <- msg }
func (p testPeer) Kick(r string) { p <- map[string]string{"t": "kick", "r": r} }

func (f *localPlaza) socket(w http.ResponseWriter, r *http.Request) {
	u := websocket.Upgrader{}
	ws, err := u.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer ws.Close()
	var hello struct {
		T, Token string
		V        int
	}
	if ws.ReadJSON(&hello) != nil || hello.T != "hello" || hello.V != 1 {
		return
	}
	p := make(testPeer, 256)
	session, err := f.rooms.Connect(hello.Token, p)
	if err != nil {
		return
	}
	defer session.Leave()
	done := make(chan struct{})
	defer close(done)
	go func() {
		for {
			select {
			case <-done:
				return
			case msg := <-p:
				if ws.WriteJSON(msg) != nil {
					return
				}
			}
		}
	}()
	for {
		var m struct {
			T          string
			X, Z, D, M int
		}
		if ws.ReadJSON(&m) != nil || m.T != "move" {
			return
		}
		session.Move(m.X, m.Z, m.D, m.M)
	}
}

func TestPlaza05Fill19AndTwentiethSeesEverySeatWalking(t *testing.T) {
	f := testPlaza(t, 20)
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	r, w := io.Pipe()
	defer r.Close()
	done := make(chan error, 1)
	go func() {
		err := run(ctx, options{f.server.URL, 1, 1, 4, 3 * time.Second}, w)
		w.CloseWithError(err)
		done <- err
	}()
	dec := json.NewDecoder(r)
	var ready cohort
	if err := dec.Decode(&ready); err != nil || ready != (cohort{"ready", 19, 1, 0, 0}) {
		t.Fatalf("ready=%+v err=%v", ready, err)
	}
	if n, rooms := f.rooms.Counts(); n != 19 || rooms != 1 {
		t.Fatalf("live counts=%d/%d", n, rooms)
	}
	var buf bytes.Buffer
	if err := run(ctx, options{f.server.URL, 1, -1, 1, 800 * time.Millisecond}, &buf); err != nil {
		t.Fatal(err)
	}
	observer := json.NewDecoder(&buf)
	if err := observer.Decode(&ready); err != nil || ready != (cohort{"ready", 1, 1, 1, 19}) {
		t.Fatalf("20th ready=%+v err=%v", ready, err)
	}
	var watching, fill summary
	if err := observer.Decode(&watching); err != nil || watching.ObserverPlayers != 20 || watching.ObserverMovingPeers != 19 || !watching.ObserverSelfMoved || watching.ObserverBytes == 0 || watching.ObserverWireBytes <= watching.ObserverBytes || watching.MinMoves < 3 {
		t.Fatalf("20th client=%+v err=%v", watching, err)
	}
	if err := dec.Decode(&fill); err != nil || fill.Bots != 19 || fill.MinMoves < 6 || fill.Moves < 19*6 {
		t.Fatalf("fill=%+v err=%v", fill, err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.steps) != 20 {
		t.Fatalf("distinct onboarded accounts=%d", len(f.steps))
	}
}

type silentPeer struct{}

func (silentPeer) Send(any)    {}
func (silentPeer) Kick(string) {}

func (f *localPlaza) existing(id int64, room string) (func(), error) {
	seat, err := f.rooms.Reserve(plaza.ReserveRequest{SessionID: fmt.Sprint(id), UserID: id, PreferRoomID: room})
	if err != nil {
		return nil, err
	}
	return f.rooms.Admit(seat.Token, silentPeer{})
}

func TestPlaza05FillAccountsForExistingPlayers(t *testing.T) {
	f := testPlaza(t, 4)
	leave, err := f.existing(3, "")
	if err != nil {
		t.Fatal(err)
	}
	defer leave()
	var buf bytes.Buffer
	if err := run(context.Background(), options{f.server.URL, 1, 1, 2, 450 * time.Millisecond}, &buf); err != nil {
		t.Fatal(err)
	}
	d := json.NewDecoder(&buf)
	var ready cohort
	var s summary
	if err := d.Decode(&ready); err != nil || ready != (cohort{"ready", 2, 1, 0, 1}) {
		t.Fatalf("ready=%+v err=%v", ready, err)
	}
	if err := d.Decode(&s); err != nil || s.ObserverPlayers != 3 || s.ObserverMovingPeers != 1 || s.MinMoves < 2 {
		t.Fatalf("summary=%+v err=%v", s, err)
	}
}

func TestPlaza05AlreadyHas19ReleasesProbeWithoutSampling(t *testing.T) {
	f := testPlaza(t, 20)
	for i := range 19 {
		leave, err := f.existing(int64(i+1), "")
		if err != nil {
			t.Fatal(err)
		}
		defer leave()
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	var buf bytes.Buffer
	if err := run(ctx, options{f.server.URL, 1, 1, 2, time.Hour}, &buf); err != nil {
		t.Fatal(err)
	}
	if n, rooms := f.rooms.Counts(); n != 19 || rooms != 1 {
		t.Fatalf("probe still occupies room: %d/%d", n, rooms)
	}
	d := json.NewDecoder(&buf)
	var ready cohort
	var result summary
	if err := d.Decode(&ready); err != nil || ready != (cohort{Event: "ready", Rooms: 1, ExistingPlayers: 19}) {
		t.Fatalf("ready=%+v err=%v", ready, err)
	}
	if err := d.Decode(&result); err != nil || result != (summary{cohort: cohort{Event: "summary", Rooms: 1, ExistingPlayers: 19}}) {
		t.Fatalf("no-op summary=%+v err=%v", result, err)
	}
}

func TestPlaza05FillRejectsFallbackRoom(t *testing.T) {
	f := testPlaza(t, 2)
	var leave func()
	f.beforeReserve = func(preferred string) {
		if preferred != "" && leave == nil {
			var err error
			leave, err = f.existing(6, preferred)
			if err != nil {
				t.Errorf("add competing player: %v", err)
			}
		}
	}
	err := run(context.Background(), options{f.server.URL, 1, 0, 1, time.Second}, io.Discard)
	if err == nil || !strings.Contains(err.Error(), "preferred room changed") {
		t.Fatalf("fallback: %v", err)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if leave == nil {
		t.Fatal("did not exercise preferred-room collision")
	}
	leave()
}

func TestPlaza05LocalOnlyAndPrivateDiagnostics(t *testing.T) {
	for _, raw := range []string{"http://192.0.2.1", "http://127.0.0.1@example.net", "http://private@localhost", "file:///tmp/socket"} {
		if _, err := newAPI(raw, 1); err == nil {
			t.Errorf("accepted remote or credentialed URL")
		}
	}
	if localURL("ws://example.net/plaza/ws", "ws") || !localURL("ws://[::1]/ws", "ws") {
		t.Fatal("WebSocket loopback check")
	}
	if c, err := dialLocal(context.Background(), "tcp", "192.0.2.1:80"); err == nil {
		c.Close()
		t.Fatal("non-loopback dial allowed")
	}
	t.Setenv("HTTP_PROXY", "http://192.0.2.1")
	const private = "private-fixture"
	to := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { t.Error("followed redirect") }))
	defer to.Close()
	from := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/plaza/join" {
			json.NewEncoder(w).Encode(reservation{RoomID: "room", WSURL: "ws://192.0.2.1/" + private, Token: private, MapHalfSizeCm: 100, MaxSpeedCmPerSec: 10})
			return
		}
		http.Redirect(w, r, to.URL+"/"+private, 307)
	}))
	defer from.Close()
	a, err := newAPI(from.URL, 1)
	if err != nil {
		t.Fatal(err)
	}
	defer a.client.CloseIdleConnections()
	err = a.request(context.Background(), 3, "/api/profile", nil, &struct{}{})
	if err == nil || !strings.Contains(err.Error(), "HTTP 307") || strings.Contains(err.Error(), private) {
		t.Fatalf("redirect diagnostic: %v", err)
	}
	if _, err := a.enter(context.Background(), 3, ""); err == nil || !strings.Contains(err.Error(), "non-loopback") || strings.Contains(err.Error(), private) {
		t.Fatalf("accepted or disclosed remote advertised URL: %v", err)
	}
	if strings.Contains(kickError(private).Error(), private) || !strings.Contains(kickError("BAD_MESSAGE").Error(), "BAD_MESSAGE") {
		t.Fatal("kick diagnostic")
	}
}
