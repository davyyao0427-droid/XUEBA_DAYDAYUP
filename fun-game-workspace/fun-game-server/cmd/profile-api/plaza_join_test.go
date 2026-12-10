package main

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"

	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/platform/httpsrv"
	"xueba.local/server/internal/plaza"
)

const plazaJoin = "/api/plaza/join"

func plazaJoinFixture(t *testing.T) *planFixture07 {
	t.Helper()
	if os.Getenv("FUN_MIGRATION_TEST_ADMIN_DSN") == "" {
		t.Fatal("Plaza02 requires a local PostgreSQL admin DSN")
	}
	t.Setenv("PLAZA_INTERNAL_TOKEN", "plaza-join-local-fixture")
	return settlementFixture10(t, nil)
}

func TestPlaza02JoinAdmission(t *testing.T) {
	f := plazaJoinFixture(t)
	request := func(user int64, group, body string) *httptest.ResponseRecorder {
		return spriteRequest05(f.mux, "POST", plazaJoin, user, group, body)
	}
	dailyError(t, request(0, "", ""), 401, "SESSION_INVALID")
	dailyError(t, request(learner10, "control", ""), 403, "FEATURE_NOT_AVAILABLE")
	expectDaily(t, spriteRequest05(f.mux, "PUT", "/api/profile", learner10+1, "control", `{"nickname":"对照"}`), false)
	dailyError(t, request(learner10+1, "full", ""), 403, "FEATURE_NOT_AVAILABLE")
	dailyError(t, request(learner10, "", ""), 400, "BAD_REQUEST")
	control17(t, f, "PUT", `{"learningMode":"weekdayStudy"}`)
	dailyError(t, request(learner10, "", "{}"), 400, "BAD_REQUEST") // missing sprite precedes parent control
	activeSprite10(t, f, "admission", 0)
	dailyError(t, request(learner10, "", ""), 403, "STRICT_DAY")
	for _, sample := range []struct{ body, code string }{
		{`{"learningMode":"custom","allowedWindow":{"start":"10:00","end":"15:00"}}`, "OUT_OF_WINDOW"},
		{`{"learningMode":"custom","studyBeforePlay":true}`, "STUDY_FIRST"},
	} {
		control17(t, f, "PUT", sample.body)
		dailyError(t, request(learner10, "", ""), 403, sample.code)
	}
	control17(t, f, "PUT", `{"learningMode":"custom","funDailyMinutes":15}`)
	ctx := context.Background()
	if _, err := f.db.Exec(ctx, `INSERT INTO fp.fp_user_daily (user_id,day,fun_ms) VALUES ($1,$2,900000)`, learner10, clock.Day(f.now)); err != nil {
		t.Fatal(err)
	}
	dailyError(t, request(learner10, "", "{}"), 403, "FUN_TIME_USED_UP")
	for _, body := range []string{`{"preferRoomId":"bad"}`, `{"speciesNo":100}`, `{}{}`, `null`} {
		dailyError(t, request(learner10, "", body), 400, "BAD_REQUEST")
	}
	var sessions int
	if err := f.db.QueryRow(ctx, "SELECT count(*) FROM fp.fp_plaza_session").Scan(&sessions); err != nil || sessions != 0 {
		t.Fatalf("rejected entries wrote %d sessions: %v", sessions, err)
	}
}

type joinSeats02 struct {
	reserve func(plaza.ReserveRequest) (plaza.Reservation, error)
}

func (s joinSeats02) Reserve(_ context.Context, req plaza.ReserveRequest, _ content.PlazaConfig) (plaza.Reservation, error) {
	return s.reserve(req)
}
func (joinSeats02) Activate(context.Context, int64, string, plaza.Reservation) error { return nil }
func (joinSeats02) Kick(context.Context, string, string) error                       { return nil }

func TestPlaza02JoinLimitsAndSnapshot(t *testing.T) {
	f := plazaJoinFixture(t)
	expectDaily(t, spriteRequest05(f.mux, "PUT", "/api/profile", learner10, "", `{"nickname":"小树","trainerId":"green","skinId":"classic"}`), false)
	activeSprite10(t, f, "for-plaza", 100)
	if _, err := f.db.Exec(context.Background(), `INSERT INTO fp.fp_user_daily (user_id,day,fun_ms) VALUES ($1,$2,600000)`, learner10, clock.Day(f.now)); err != nil {
		t.Fatal(err)
	}
	const room = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	var forwarded plaza.ReserveRequest
	seat := plaza.Reservation{RoomID: room, NodeID: "node02", WSURL: "ws://example.invalid/plaza/ws", Token: strings.Repeat("c", 32), ExpiresAt: f.now.Add(30 * time.Second)}
	fake := joinSeats02{reserve: func(req plaza.ReserveRequest) (plaza.Reservation, error) {
		forwarded = req
		return seat, nil
	}}
	mux := http.NewServeMux()
	plaza.RegisterJoin(mux, f.db, testAPI(t).rules, clock.New(func() time.Time { return f.now }), httpsrv.NewPracticeSession("local", "", nil), true, fake)
	for _, sample := range []struct {
		settings string
		ms       int64
		reason   string
	}{
		{`{"learningMode":"custom","funDailyMinutes":15}`, 300000, "FUN_TIME_USED_UP"},
		{`{"learningMode":"custom","funDailyMinutes":15,"allowedWindow":{"start":"15:00","end":"16:03"}}`, 180000, "OUT_OF_WINDOW"},
		{`{"learningMode":"free"}`, 0, ""},
	} {
		control17(t, f, "PUT", sample.settings)
		rec := spriteRequest05(mux, "POST", plazaJoin, learner10, "", `{"preferRoomId":"`+room+`"}`)
		var reply map[string]any
		spriteJSON05(t, rec, &reply)
		decoded, err := hex.DecodeString(forwarded.SessionID)
		if err != nil || len(decoded) != 16 || len(reply) != 10 || rec.Header().Get("Cache-Control") != "no-store" ||
			reply["sessionId"] != forwarded.SessionID || reply["roomId"] != room || reply["wsUrl"] != seat.WSURL || reply["token"] != seat.Token ||
			reply["expiresAt"] != seat.ExpiresAt.Format(time.RFC3339) || reply["capacity"] != 20.0 || reply["tickHz"] != 10.0 ||
			reply["mapHalfSizeCm"] != 2000.0 || reply["maxSpeedCmPerSec"] != 1000.0 || reply["idleKickSeconds"] != 600.0 {
			t.Fatal("join returned wrong token, identity, node or public configuration")
		}
		if forwarded.UserID != learner10 || forwarded.Nickname != "小树" || forwarded.TrainerID != "green" || forwarded.SkinID != "classic" || forwarded.SpeciesNo != 129 || forwarded.Level != 2 || forwarded.PreferRoomID != room || forwarded.MaxStayMs != sample.ms || forwarded.StayReason != sample.reason {
			t.Errorf("node received incorrect player or stay limit (%d ms, reason %q)", forwarded.MaxStayMs, forwarded.StayReason)
		}
		var assigned bool
		if err := f.db.QueryRow(context.Background(), `SELECT node_id=$2 AND room_id=$3 AND status='reserved' FROM fp.fp_plaza_session WHERE session_id=$1`, forwarded.SessionID, seat.NodeID, room).Scan(&assigned); err != nil || !assigned {
			t.Fatalf("assignment missing in database: %v", err)
		}
	}
}

func TestPlaza02JoinRealNodesAndConcurrentReplacement(t *testing.T) {
	f := plazaJoinFixture(t)
	addr := os.Getenv("FUN_PROFILE_TEST_REDIS_ADDR")
	if addr == "" {
		t.Fatal("Plaza02 requires local test Redis")
	}
	ctx := context.Background()
	rdb := redis.NewClient(&redis.Options{Addr: addr, DB: 12})
	t.Cleanup(func() { rdb.Close() })
	if err := rdb.Ping(ctx).Err(); err != nil {
		t.Fatal("local Redis unavailable")
	}
	api := testAPI(t)
	api.clock = clock.New(func() time.Time { return f.now })
	mux := http.NewServeMux()
	if err := api.setup(&httpsrv.Server{Mux: mux}, f.db, rdb); err != nil {
		t.Fatal(err)
	}
	user := time.Now().UnixNano()
	request := func(uid int64) *httptest.ResponseRecorder {
		return spriteRequest05(mux, "POST", plazaJoin, uid, "", "")
	}
	for _, uid := range []int64{user, user + 1} {
		tx := begin05(t, f.db)
		sprite := grant05(t, tx, uid, 130, "plaza", f.now)
		if err := tx.Commit(ctx); err != nil {
			t.Fatal(err)
		}
		var selection struct{ SpriteID string }
		spriteJSON05(t, spriteRequest05(f.mux, "PUT", "/api/sprites/active", uid, "", fmt.Sprintf(`{"spriteId":%q}`, sprite)), &selection)
		t.Cleanup(func() { rdb.Del(ctx, fmt.Sprintf("plaza:user:%d", uid)) })
	}
	dailyError(t, request(user), 503, "PLAZA_UNAVAILABLE") // no registered nodes
	rejected := atomic.Bool{}
	rejected.Store(true)
	tries := atomic.Int64{}
	var blockNext atomic.Bool
	blocked, release := make(chan string, 1), make(chan struct{})
	unblock := sync.OnceFunc(func() { close(release) })
	defer unblock()
	kicks := make(chan string, 10)
	addNode := func(name string, players int) {
		t.Helper()
		node := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("X-Internal-Token") != os.Getenv("PLAZA_INTERNAL_TOKEN") {
				w.WriteHeader(401)
				return
			}
			if r.Method == "DELETE" && strings.HasPrefix(r.URL.Path, "/internal/plaza/sessions/") {
				kicks <- strings.TrimPrefix(r.URL.Path, "/internal/plaza/sessions/")
				w.WriteHeader(503) // old node unreachable, replacement must still succeed
				return
			}
			if r.Method != "POST" || r.URL.Path != "/internal/plaza/reserve" {
				w.WriteHeader(404)
				return
			}
			tries.Add(1)
			if rejected.Load() {
				w.WriteHeader(409)
				return
			}
			var req plaza.ReserveRequest
			if json.NewDecoder(r.Body).Decode(&req) != nil {
				w.WriteHeader(400)
				return
			}
			if req.UserID == user && blockNext.CompareAndSwap(true, false) {
				blocked <- req.SessionID
				select {
				case <-release:
				case <-r.Context().Done():
					return
				}
			}
			json.NewEncoder(w).Encode(plaza.Reservation{RoomID: strings.Repeat("b", 32), Slot: 0, Token: strings.Repeat("d", 32), ExpiresAt: time.Now().Add(30 * time.Second)})
		}))
		t.Cleanup(node.Close)
		id := fmt.Sprintf("%s-%d", name, user)
		info := plaza.NodeInfo{NodeID: id, BootID: id, AdminURL: node.URL, WSURL: "ws://" + strings.TrimPrefix(node.URL, "http://") + "/plaza/ws", Players: players, Rooms: 1}
		raw, err := json.Marshal(info)
		if err != nil {
			t.Fatal(err)
		}
		if err = rdb.Set(ctx, "plaza:node:"+id, raw, time.Minute).Err(); err != nil {
			t.Fatal(err)
		}
		if err = rdb.SAdd(ctx, "plaza:nodes", id).Err(); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { rdb.SRem(ctx, "plaza:nodes", id); rdb.Del(ctx, "plaza:node:"+id) })
	}
	for i := 0; i < 4; i++ {
		addNode(fmt.Sprintf("node%d", i), i)
	}
	dailyError(t, request(user), 503, "PLAZA_UNAVAILABLE")
	if tries.Load() != 3 {
		t.Fatalf("tried %d nodes, want 3", tries.Load())
	}
	rejected.Store(false)
	first := struct{ SessionID string }{}
	spriteJSON05(t, request(user), &first)
	newer := struct{ SessionID string }{}
	spriteJSON05(t, request(user), &newer)
	select {
	case got := <-kicks:
		if got != first.SessionID {
			t.Fatal("second login kicked the wrong session")
		}
	default:
		t.Fatal("second login did not kick the previous session")
	}

	// Stall one reservation after admission. The DB row must already be visible,
	// and both the same account lock and the connection pool remain available.
	blockNext.Store(true)
	pending := make(chan *httptest.ResponseRecorder, 1)
	go func() { pending <- request(user) }()
	var staleID string
	select {
	case staleID = <-blocked:
	case <-time.After(4 * time.Second):
		t.Fatal("node did not receive blocked reservation")
	}
	tx := begin05(t, f.db)
	var visible, unlocked bool
	err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM fp.fp_plaza_session WHERE session_id=$1),pg_try_advisory_xact_lock($2)`, staleID, -user).Scan(&visible, &unlocked)
	tx.Rollback(ctx)
	if err != nil || !visible || !unlocked {
		t.Fatalf("uncommitted admission or account lock held at node: %v", err)
	}
	var other, latest struct{ SessionID string }
	spriteJSON05(t, request(user+1), &other)
	spriteJSON05(t, request(user), &latest)
	unblock()
	dailyError(t, <-pending, 503, "PLAZA_UNAVAILABLE")
	var current struct{ SessionID string }
	raw, err := rdb.Get(ctx, fmt.Sprintf("plaza:user:%d", user)).Bytes()
	if err != nil || json.Unmarshal(raw, &current) != nil || current.SessionID != latest.SessionID || latest.SessionID == newer.SessionID {
		t.Fatal("slow response displaced more recent admission")
	}
	var unused int
	if err = f.db.QueryRow(ctx, `SELECT count(*) FROM fp.fp_plaza_session WHERE user_id=$1 AND status='unused' AND ended_at IS NOT NULL`, user).Scan(&unused); err != nil || unused != 3 {
		t.Fatalf("unused sessions=%d; want 3: %v", unused, err)
	}
	disconnected := redis.NewClient(&redis.Options{Addr: addr, DB: 12})
	if err = disconnected.Close(); err != nil {
		t.Fatal(err)
	}
	mux = http.NewServeMux()
	if err = api.setup(&httpsrv.Server{Mux: mux}, f.db, disconnected); err != nil {
		t.Fatal(err)
	}
	dailyError(t, request(user), 503, "PLAZA_UNAVAILABLE")
}
