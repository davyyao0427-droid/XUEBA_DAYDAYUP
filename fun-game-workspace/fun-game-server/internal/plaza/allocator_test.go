package plaza

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"
	"xueba.local/server/internal/content"
)

const testUser int64 = 860209
const allocatorTestToken = "local-allocator-fixture"

var allocatorConfig = content.PlazaConfig{Capacity: 20, MaxRoomsPerNode: 200}

func testNodes(t *testing.T) (*NodeAllocator, *redis.Client) {
	t.Helper()
	addr := os.Getenv("FUN_PROFILE_TEST_REDIS_ADDR")
	if addr == "" {
		t.Fatal("FUN_PROFILE_TEST_REDIS_ADDR is required")
	}
	// Dedicated logical DB within the disposable local Redis supplied by local-service.
	rdb := redis.NewClient(&redis.Options{Addr: addr, DB: 13})
	ctx := context.Background()
	if err := rdb.Ping(ctx).Err(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { rdb.Del(ctx, userKey(testUser)); rdb.Close() })
	return NewNodeAllocator(rdb, allocatorTestToken), rdb
}

func registerForTest(t *testing.T, rdb *redis.Client, n NodeInfo) {
	t.Helper()
	ctx := context.Background()
	raw, err := json.Marshal(n)
	if err != nil {
		t.Fatal(err)
	}
	if err = rdb.Set(ctx, "plaza:node:"+n.NodeID, raw, 15*time.Second).Err(); err != nil {
		t.Fatal(err)
	}
	if err = rdb.SAdd(ctx, "plaza:nodes", n.NodeID).Err(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { rdb.Del(ctx, "plaza:node:"+n.NodeID); rdb.SRem(ctx, "plaza:nodes", n.NodeID) })
}

func TestPlaza02NodeSelectionAndHTTP(t *testing.T) {
	ctx := context.Background()
	a, rdb := testNodes(t)
	sid := strings.Repeat("a", 32)
	room := strings.Repeat("b", 32)
	token := strings.Repeat("c", 32)
	want := ReserveRequest{SessionID: sid, UserID: testUser, Nickname: "测试", TrainerID: "trainer", SkinID: "classic", SpeciesNo: 3, Level: 10, MaxStayMs: 180000, StayReason: "OUT_OF_WINDOW", PreferRoomID: room, Order: "00000000000000000001"}
	var mu sync.Mutex
	var calls []string
	// Give the registered nodes distinct paths so the observed order identifies each attempt.
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Internal-Token") != allocatorTestToken {
			t.Error("missing node credential")
		}
		mu.Lock()
		calls = append(calls, r.URL.Path)
		mu.Unlock()
		if r.Method != http.MethodPost || r.Header.Get("Content-Type") != "application/json" {
			t.Error("unexpected reserve request")
		}
		expect := want
		expect.Order = ""
		var got ReserveRequest
		if err := json.NewDecoder(r.Body).Decode(&got); err != nil || got != expect {
			t.Error("seat request fields differ")
		}
		if strings.HasPrefix(r.URL.Path, "/busier/") {
			w.WriteHeader(http.StatusConflict)
			return
		}
		json.NewEncoder(w).Encode(Reservation{RoomID: room, Slot: 7, Token: token, ExpiresAt: time.Now().Add(30 * time.Second)})
	}))
	defer server.Close()
	registered := func(id string, players, rooms int, draining bool) {
		registerForTest(t, rdb, NodeInfo{NodeID: id, BootID: "boot", AdminURL: server.URL + "/" + id, WSURL: "ws://127.0.0.1/plaza/ws", Players: players, Rooms: rooms, Draining: draining})
	}
	registered("quiet", 1, 1, false)
	registered("winner", 19, 1, false)
	registered("busier", 38, 2, false)
	registered("draining", 100, 5, true)
	registered("full", 4000, 200, false)
	if err := rdb.SAdd(ctx, "plaza:nodes", "expired").Err(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { rdb.SRem(ctx, "plaza:nodes", "expired") })
	seat, err := a.Reserve(ctx, want, allocatorConfig)
	if err != nil || seat.NodeID != "winner" || seat.Token != token || seat.RoomID != room || seat.Slot != 7 || seat.WSURL != "ws://127.0.0.1/plaza/ws" {
		t.Fatal("incorrect winning seat:", err)
	}
	mu.Lock()
	observed := append([]string(nil), calls...)
	mu.Unlock()
	if !reflect.DeepEqual(observed, []string{"/busier/internal/plaza/reserve", "/winner/internal/plaza/reserve"}) {
		t.Fatalf("node calls %v", observed)
	}
	if ok, err := rdb.SIsMember(ctx, "plaza:nodes", "expired").Result(); err != nil || ok {
		t.Fatal("expired registration was not removed")
	}
	if err := a.Activate(ctx, testUser, sid, seat); err != nil {
		t.Fatal(err)
	}
	ttl, err := rdb.TTL(ctx, userKey(testUser)).Result()
	if err != nil || ttl > 2*time.Hour || ttl < 2*time.Hour-time.Minute {
		t.Fatalf("record TTL %v: %v", ttl, err)
	}
}

func TestPlaza02ThreeRefusalsAndUnavailableRegistry(t *testing.T) {
	ctx := context.Background()
	a, rdb := testNodes(t)
	want := ReserveRequest{UserID: testUser}
	if _, err := a.Reserve(ctx, want, allocatorConfig); err == nil {
		t.Fatal("empty registry accepted a reservation")
	}
	var calls []string
	var mu sync.Mutex
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		calls = append(calls, r.URL.Path)
		mu.Unlock()
		w.WriteHeader(http.StatusConflict)
	}))
	defer server.Close()
	for i := 1; i <= 4; i++ {
		id := "reject" + strconv.Itoa(i)
		registerForTest(t, rdb, NodeInfo{NodeID: id, Players: i, Rooms: 1, AdminURL: server.URL + "/" + id, WSURL: "ws://127.0.0.1/plaza/ws"})
	}
	if _, err := a.Reserve(ctx, want, allocatorConfig); err == nil {
		t.Fatal("four rejecting nodes returned success")
	}
	mu.Lock()
	observed := append([]string(nil), calls...)
	mu.Unlock()
	if !reflect.DeepEqual(observed, []string{"/reject4/internal/plaza/reserve", "/reject3/internal/plaza/reserve", "/reject2/internal/plaza/reserve"}) {
		t.Fatalf("retry sequence %v", observed)
	}
	closed := redis.NewClient(rdb.Options())
	closed.Close()
	if _, err := NewNodeAllocator(closed, allocatorTestToken).Reserve(ctx, want, allocatorConfig); err == nil {
		t.Fatal("accepted reservation without Redis")
	}
}

func TestPlaza02ReplaceAndConcurrentActivation(t *testing.T) {
	ctx := context.Background()
	a, rdb := testNodes(t)
	var kicked []string
	var mu sync.Mutex
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Internal-Token") != allocatorTestToken {
			t.Error("wrong credential")
		}
		switch r.Method {
		case http.MethodDelete:
			mu.Lock()
			kicked = append(kicked, r.URL.Path)
			mu.Unlock()
			w.WriteHeader(http.StatusServiceUnavailable)
		case http.MethodPost:
			json.NewEncoder(w).Encode(Reservation{RoomID: strings.Repeat("a", 32), Token: strings.Repeat("b", 32), ExpiresAt: time.Now().Add(30 * time.Second)})
		default:
			t.Error("unexpected method")
		}
	}))
	defer server.Close()
	registerForTest(t, rdb, NodeInfo{NodeID: "old", AdminURL: server.URL, WSURL: "ws://127.0.0.1/plaza/ws", Draining: true})
	registerForTest(t, rdb, NodeInfo{NodeID: "new", AdminURL: server.URL, WSURL: "ws://127.0.0.1/plaza/ws"})
	s1, s2, s3 := strings.Repeat("1", 32), strings.Repeat("2", 32), strings.Repeat("3", 32)
	if err := a.Activate(ctx, testUser, s1, Reservation{NodeID: "old", order: "1"}); err != nil {
		t.Fatal(err)
	}
	req := ReserveRequest{SessionID: s2, UserID: testUser, Order: "2"}
	seat, err := a.Reserve(ctx, req, allocatorConfig)
	if err != nil {
		t.Fatal("failed kick must not block new reservation", err)
	}
	if err = a.Activate(ctx, testUser, s2, seat); err != nil {
		t.Fatal(err)
	}
	// A third request had reserved a seat before s2 activated. It must also evict s2.
	third := Reservation{NodeID: "new", order: "3", previousSession: s1}
	if err = a.Activate(ctx, testUser, s3, third); err != nil {
		t.Fatal(err)
	}
	if err = a.Activate(ctx, testUser, s2, seat); err == nil {
		t.Fatal("stale completion overwrote a later join")
	}
	if _, err = a.Reserve(ctx, req, allocatorConfig); err == nil {
		t.Fatal("stale request permitted to kick newer user")
	}
	mu.Lock()
	observed := append([]string(nil), kicked...)
	mu.Unlock()
	if !reflect.DeepEqual(observed, []string{"/internal/plaza/sessions/" + s1, "/internal/plaza/sessions/" + s2}) {
		t.Fatalf("unexpected kick sequence %v", observed)
	}
	var loc userLocation
	raw, err := rdb.Get(ctx, userKey(testUser)).Bytes()
	if err != nil || json.Unmarshal(raw, &loc) != nil || loc.SessionID != s3 {
		t.Fatal("latest mapping was lost")
	}
}

func TestPlaza02NodeRequestDeadline(t *testing.T) {
	closed := make(chan struct{})
	started := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(started)
		select {
		case <-r.Context().Done():
		case <-closed:
		}
	}))
	defer srv.Close()
	defer close(closed)
	a := NewNodeAllocator(nil, allocatorTestToken)
	begin := time.Now()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	err := a.call(ctx, srv.URL, http.MethodDelete, "/internal/plaza/sessions/example", nil, nil)
	select {
	case <-started:
	default:
		t.Fatal("node did not receive the request")
	}
	if waited := time.Since(begin); err == nil || waited < 1700*time.Millisecond || waited > 4*time.Second {
		t.Fatalf("node timeout %v, %v", waited, err)
	}
}
