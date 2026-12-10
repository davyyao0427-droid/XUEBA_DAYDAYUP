package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"xueba.local/server/internal/platform/clock"
)

// Both live journeys start real service binaries against a per-test database and
// an empty, dedicated Redis database in local-service's disposable instance.
type livePlaza struct {
	url    string
	client *http.Client
}

func plazaTestDeps(t *testing.T) {
	t.Helper()
	addr := os.Getenv("FUN_PROFILE_TEST_REDIS_ADDR")
	host, _, err := net.SplitHostPort(addr)
	if err != nil || !net.ParseIP(host).IsLoopback() || os.Getenv("FUN_MIGRATION_TEST_ADMIN_DSN") == "" {
		t.Fatal("requires disposable PostgreSQL and loopback Redis from tools/local-service.sh test")
	}
	dsn, err := url.Parse(os.Getenv("FUN_MIGRATION_TEST_ADMIN_DSN"))
	if err != nil || (dsn.Hostname() != "localhost" && !net.ParseIP(dsn.Hostname()).IsLoopback()) {
		t.Fatal("requires a PostgreSQL URL on loopback from tools/local-service.sh")
	}
}

func startLivePlaza(t *testing.T, ctx context.Context, db *pgxpool.Pool, redisDB int, users ...int64) livePlaza {
	t.Helper()
	addr := os.Getenv("FUN_PROFILE_TEST_REDIS_ADDR")
	dbURL, err := url.Parse(os.Getenv("FUN_MIGRATION_TEST_ADMIN_DSN"))
	if err != nil || dbURL.Hostname() == "" {
		t.Fatal("expected local-service PostgreSQL URL")
	}
	dbURL.Path = "/" + db.Config().ConnConfig.Database

	binDir := t.TempDir()
	build := exec.CommandContext(ctx, "go", "build", "-mod=readonly", "-o", binDir, "./cmd/profile-api", "./cmd/plaza-server")
	build.Dir = "../.."
	build.Env = append(os.Environ(), "GOPROXY=off")
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("build live services: %s, %v", out, err)
	}

	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := strconv.Itoa(l.Addr().(*net.TCPAddr).Port)
	l.Close()
	token := os.Getenv("PLAZA_INTERNAL_TOKEN")
	if token == "" {
		t.Fatal("requires PLAZA_INTERNAL_TOKEN from tools/local-service.sh")
	}
	profileURL := "http://127.0.0.1:" + port
	start := func(name string, env ...string) {
		t.Helper()
		cmd := exec.Command(filepath.Join(binDir, name))
		cmd.Dir = "../.."
		cmd.Env = append([]string{"FUN_REDIS_ADDR=" + addr, "FUN_REDIS_DB=" + strconv.Itoa(redisDB),
			"FUN_PRACTICE_CONFIG=" + os.Getenv("FUN_PRACTICE_CONFIG"), "PLAZA_INTERNAL_TOKEN=" + token}, env...)
		if err := cmd.Start(); err != nil {
			t.Fatal(err)
		}
		done := make(chan error, 1)
		go func() { done <- cmd.Wait() }()
		t.Cleanup(func() {
			_ = cmd.Process.Signal(syscall.SIGTERM)
			select {
			case err := <-done:
				if err != nil {
					t.Errorf("%s exit: %v", name, err)
				}
			case <-time.After(5 * time.Second):
				_ = cmd.Process.Kill()
				<-done
				t.Errorf("%s did not exit", name)
			}
		})
	}
	rdb := redis.NewClient(&redis.Options{Addr: addr, DB: redisDB})
	t.Cleanup(func() { rdb.Close() })
	if n, err := rdb.DBSize(ctx).Result(); err != nil || n != 0 {
		t.Fatalf("requires empty local Redis DB %d", redisDB)
	}
	var ownNode string
	t.Cleanup(func() {
		cleanCtx, stop := context.WithTimeout(context.Background(), 2*time.Second)
		defer stop()
		if ownNode != "" {
			if err := rdb.Del(cleanCtx, "plaza:node:"+ownNode).Err(); err != nil {
				t.Error(err)
			}
			if err := rdb.SRem(cleanCtx, "plaza:nodes", ownNode).Err(); err != nil {
				t.Error(err)
			}
		}
		for _, uid := range users {
			if err := rdb.Del(cleanCtx, fmt.Sprintf("plaza:user:%d", uid)).Err(); err != nil {
				t.Error(err)
			}
		}
		if n, err := rdb.DBSize(cleanCtx).Result(); err != nil || n != 0 {
			t.Errorf("Redis DB %d after cleanup: %d keys, err=%v", redisDB, n, err)
		}
	})
	start("profile-api", "FUN_ENV=local", "FUN_AUTH_MODE=dev-header", "FUN_PORT="+port, "FUN_PG_DSN="+dbURL.String())
	start("plaza-server", "PLAZA_WS_ADDR=127.0.0.1:0", "PLAZA_ADMIN_ADDR=127.0.0.1:0", "PLAZA_PROFILE_API_URL="+profileURL)
	client := &http.Client{Timeout: 2 * time.Second}
	t.Cleanup(client.CloseIdleConnections)
	awaitPlaza(t, "profile-api and node readiness", func() bool {
		nodes, err := rdb.SMembers(ctx, "plaza:nodes").Result()
		if err != nil || len(nodes) != 1 {
			return false
		}
		ownNode = nodes[0]
		resp, err := client.Get(profileURL + "/readyz")
		if err != nil {
			return false
		}
		resp.Body.Close()
		return resp.StatusCode == 200
	})

	return livePlaza{url: profileURL, client: client}
}

func awaitPlaza(t *testing.T, what string, check func() bool) {
	t.Helper()
	until := time.Now().Add(5 * time.Second)
	for time.Now().Before(until) {
		if check() {
			return
		}
		time.Sleep(25 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

type liveJoinReply struct{ SessionID, Token, WSURL, RoomID string }
type liveFrame struct {
	T, R, Room   string
	Slot, StayMS int
	You          [3]int
	Ps           json.RawMessage
}

func (p livePlaza) join(t *testing.T, ctx context.Context, uid int64) (liveJoinReply, *websocket.Conn, liveFrame) {
	t.Helper()
	req, err := http.NewRequestWithContext(ctx, "POST", p.url+plazaJoin, strings.NewReader("{}"))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("X-User-Id", strconv.FormatInt(uid, 10))
	req.Header.Set("Content-Type", "application/json")
	resp, err := p.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var info liveJoinReply
	if resp.StatusCode != 200 || json.NewDecoder(resp.Body).Decode(&info) != nil {
		t.Fatalf("join status %d", resp.StatusCode)
	}
	if !validID21(info.SessionID) || !validID21(info.Token) || !validID21(info.RoomID) {
		t.Fatal("invalid join receipt")
	}
	ws, _, err := websocket.DefaultDialer.DialContext(ctx, info.WSURL, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ws.Close() })
	if err := ws.WriteJSON(map[string]any{"t": "hello", "v": 1, "token": info.Token}); err != nil {
		t.Fatal(err)
	}
	var welcome liveFrame
	ws.SetReadDeadline(time.Now().Add(8 * time.Second))
	if err := ws.ReadJSON(&welcome); err != nil || welcome.T != "welcome" || welcome.Room != info.RoomID {
		t.Fatalf("welcome: %v", err)
	}
	return info, ws, welcome
}

// The sender also receives the authoritative room snapshot, so a single-client
// journey can use the same check as the two-client movement test.
func verifyLivePlazaMove(t *testing.T, sender, watcher *websocket.Conn, welcome liveFrame) {
	t.Helper()
	time.Sleep(150 * time.Millisecond)
	want := [5]int{welcome.Slot, welcome.You[0] + 3, welcome.You[1], 3, 1}
	if err := sender.WriteJSON(map[string]any{"t": "move", "x": want[1], "z": want[2], "d": want[3], "m": want[4]}); err != nil {
		t.Fatal(err)
	}
	for {
		var msg liveFrame
		if err := watcher.ReadJSON(&msg); err != nil {
			t.Fatalf("waiting for movement: %v", err)
		}
		if msg.T == "snap" {
			var players [][5]int
			if err := json.Unmarshal(msg.Ps, &players); err != nil {
				t.Fatal(err)
			}
			if slices.Contains(players, want) {
				return
			}
		}
	}
}

func TestPlaza04LiveMovementStayLimitAndUsage(t *testing.T) {
	plazaTestDeps(t)
	cfg := task03Fixture(t)
	cfg["plaza"].(map[string]any)["usageReportSeconds"] = 1
	f := settlementFixture10(t, cfg)
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	tx := begin05(t, f.db)
	const observer = learner10 + 1
	sprite := grant05(t, tx, observer, 129, "plaza-04", time.Now())
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	var selected struct{ SpriteID string }
	spriteJSON05(t, spriteRequest05(f.mux, "PUT", "/api/sprites/active", observer, "", fmt.Sprintf(`{"spriteId":%q}`, sprite)), &selected)
	activeSprite10(t, f, "plaza-04", 0)
	control17(t, f, "PUT", `{"learningMode":"custom","funDailyMinutes":15}`)
	const alreadyUsed = 895000
	// Cover a possible Shanghai midnight between arranging the fixture and joining.
	day := clock.Day(time.Now())
	_, err := f.db.Exec(ctx, `INSERT INTO fp.fp_user_daily(user_id,day,fun_ms,fun_run_count)
		VALUES ($1,$2::date,$3,2),($1,$2::date+1,$3,2)`, learner10, day, alreadyUsed)
	if err != nil {
		t.Fatal(err)
	}

	live := startLivePlaza(t, ctx, f.db, 6, learner10, observer)
	watcher, watchWS, _ := live.join(t, ctx, observer)
	player, playerWS, welcome := live.join(t, ctx, learner10)
	if player.RoomID != watcher.RoomID || welcome.StayMS != 5000 {
		t.Fatalf("wrong room or stay limit (%d ms)", welcome.StayMS)
	}
	// Updating the parent rule after admission must preserve this connection's deadline.
	control17(t, f, "PUT", `{"learningMode":"free"}`)
	verifyLivePlazaMove(t, playerWS, watchWS, welcome)
	if err := watchWS.WriteJSON(map[string]string{"t": "leave"}); err != nil {
		t.Fatal(err)
	}
	awaitPlaza(t, "one-second periodic credit before timeout", func() bool {
		var ms int64
		var status string
		err := f.db.QueryRow(ctx, `SELECT counted_ms,status FROM fp.fp_plaza_session WHERE session_id=$1`, player.SessionID).Scan(&ms, &status)
		return err == nil && ms >= 900 && ms < 5000 && status == "reserved"
	})
	for {
		var msg liveFrame
		if err := playerWS.ReadJSON(&msg); err != nil {
			t.Fatalf("waiting for limit: %v", err)
		}
		if msg.T == "kick" {
			if msg.R != "FUN_TIME_USED_UP" {
				t.Fatalf("wrong kick: %q", msg.R)
			}
			break
		}
	}
	for _, record := range []struct {
		uid   int64
		sid   string
		prior int64
		runs  int
	}{{learner10, player.SessionID, alreadyUsed * 2, 4}, {observer, watcher.SessionID, 0, 0}} {
		var credited int64
		awaitPlaza(t, "final database receipt", func() bool {
			var status string
			err := f.db.QueryRow(ctx, `SELECT counted_ms,status FROM fp.fp_plaza_session WHERE session_id=$1`, record.sid).Scan(&credited, &status)
			return err == nil && status == "ended"
		})
		var total int64
		var runs int
		err := f.db.QueryRow(ctx, `SELECT sum(fun_ms),sum(fun_run_count) FROM fp.fp_user_daily WHERE user_id=$1`, record.uid).Scan(&total, &runs)
		if err != nil || credited <= 0 || total-record.prior != credited || runs != record.runs {
			t.Fatalf("accounting: credited=%d delta=%d runs=%d err=%v", credited, total-record.prior, runs, err)
		}
		if record.uid == learner10 && (credited < 5000 || credited > 5500) {
			t.Fatalf("5s limit credited %d ms", credited)
		}
		t.Logf("ended session credited %d ms, fun_ms increment %d ms, fun_run_count increment 0", credited, total-record.prior)
	}
}
