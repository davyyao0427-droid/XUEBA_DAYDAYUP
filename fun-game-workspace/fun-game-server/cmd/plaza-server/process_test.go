package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/redis/go-redis/v9"
	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/id"
	"xueba.local/server/internal/plaza"
)

const processToken = "plaza03-process-test-only"

type registeredProcess struct {
	ctx     context.Context
	rdb     *redis.Client
	cmd     *exec.Cmd
	log     bytes.Buffer
	done    chan struct{}
	exitErr error
	key     string
	nodeID  string
}

func startRegisteredProcess(t *testing.T) *registeredProcess {
	t.Helper()
	addr := os.Getenv("FUN_PROFILE_TEST_REDIS_ADDR")
	host, _, err := net.SplitHostPort(addr)
	if err != nil || !net.ParseIP(host).IsLoopback() {
		t.Fatal("requires local-service's disposable loopback FUN_PROFILE_TEST_REDIS_ADDR")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	t.Cleanup(cancel)
	rdb := redis.NewClient(&redis.Options{Addr: addr, DB: 15})
	t.Cleanup(func() { rdb.Close() })
	if n, err := rdb.SCard(ctx, "plaza:nodes").Result(); err != nil || n != 0 {
		t.Fatal("process test requires unused plaza registry in Redis DB 15")
	}

	bin := filepath.Join(t.TempDir(), "plaza-server")
	build := exec.CommandContext(ctx, "go", "build", "-mod=readonly", "-o", bin, ".")
	build.Env = append(os.Environ(), "GOPROXY=off")
	if output, err := build.CombinedOutput(); err != nil {
		t.Fatalf("build plaza-server: %v, %s", err, output)
	}
	usage := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" || r.URL.Path != "/internal/plaza/usage" || r.Header.Get("X-Internal-Token") != processToken {
			t.Error("unexpected usage endpoint or credential")
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(usage.Close)
	cmd := exec.CommandContext(ctx, bin)
	cmd.Dir = filepath.Join("..", "..")
	// Only the process-specific environment is needed; derive both advertised
	// endpoints from the OS-assigned listener ports, as a fresh local launch would.
	cmd.Env = []string{"PLAZA_WS_ADDR=127.0.0.1:0", "PLAZA_ADMIN_ADDR=127.0.0.1:0",
		"PLAZA_PROFILE_API_URL=" + usage.URL, "PLAZA_INTERNAL_TOKEN=" + processToken, "FUN_REDIS_ADDR=" + addr, "FUN_REDIS_DB=15"}
	p := &registeredProcess{ctx: ctx, rdb: rdb, cmd: cmd, done: make(chan struct{})}
	cmd.Stdout, cmd.Stderr = &p.log, &p.log
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	go func() { p.exitErr = cmd.Wait(); close(p.done) }()
	t.Cleanup(func() { _ = cmd.Process.Kill(); <-p.done })

	p.await(t, "node registration", 5*time.Second, func() bool {
		nodes, err := rdb.SMembers(ctx, "plaza:nodes").Result()
		if err != nil {
			t.Fatal(err)
		}
		if len(nodes) == 1 {
			p.nodeID = nodes[0]
		}
		return p.nodeID != ""
	})
	p.key = "plaza:node:" + p.nodeID
	t.Cleanup(func() {
		rdb.Del(context.Background(), p.key)
		rdb.SRem(context.Background(), "plaza:nodes", p.nodeID)
	})
	return p
}

func (p *registeredProcess) registration(t *testing.T) plaza.NodeInfo {
	t.Helper()
	var node plaza.NodeInfo
	raw, err := p.rdb.Get(p.ctx, p.key).Bytes()
	if err != nil || json.Unmarshal(raw, &node) != nil || node.NodeID != p.nodeID {
		t.Fatal("missing or invalid node registration")
	}
	return node
}

func (p *registeredProcess) await(t *testing.T, label string, limit time.Duration, check func() bool) {
	t.Helper()
	end := time.Now().Add(limit)
	for time.Now().Before(end) {
		select {
		case <-p.done:
			t.Fatalf("plaza-server exited while waiting for %s: %v", label, p.exitErr)
		default:
		}
		if check() {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("timeout waiting for %s", label)
}

func (p *registeredProcess) expectExit(t *testing.T) {
	t.Helper()
	select {
	case <-p.done:
		if p.exitErr != nil {
			t.Fatalf("plaza-server shutdown: %v", p.exitErr)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("plaza-server did not exit")
	}
}

// Exercise the same allocator, HTTP listener and WS URL that profile-api and
// the client use, then observe the registry lease across real process shutdown.
func TestPlaza03RegisteredProcessAdmission(t *testing.T) {
	p := startRegisteredProcess(t)
	node := p.registration(t)
	for _, endpoint := range []string{node.WSURL, node.AdminURL} {
		u, err := url.Parse(endpoint)
		if err != nil || u.Hostname() != "127.0.0.1" || u.Port() == "0" || u.Port() == "" {
			t.Fatal("registration did not advertise assigned loopback ports")
		}
	}

	allocator := plaza.NewNodeAllocator(p.rdb, processToken)
	sid, err := id.New()
	if err != nil {
		t.Fatal(err)
	}
	req := plaza.ReserveRequest{UserID: 73103, SessionID: sid, Nickname: "联测昵称保密", TrainerID: "trainer",
		SkinID: "classic", SpeciesNo: 2, Level: 3}
	seat, err := allocator.Reserve(p.ctx, req, content.PlazaConfig{Capacity: 20, MaxRoomsPerNode: 200})
	if err != nil || seat.NodeID != node.NodeID || seat.WSURL != node.WSURL {
		t.Fatalf("reserve through registered node: %v", err)
	}
	conn, _, err := websocket.DefaultDialer.DialContext(p.ctx, seat.WSURL, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err := conn.WriteJSON(map[string]any{"t": "hello", "token": seat.Token, "v": 1}); err != nil {
		t.Fatal(err)
	}
	var welcome struct {
		T, Room string
		Slot    int
	}
	conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	if err := conn.ReadJSON(&welcome); err != nil || welcome.T != "welcome" || welcome.Room != seat.RoomID || welcome.Slot != seat.Slot {
		t.Fatalf("welcome did not confirm reservation: %v", err)
	}
	p.await(t, "occupied room heartbeat", 7*time.Second, func() bool {
		n := p.registration(t)
		return n.Players == 1 && n.Rooms == 1 && !n.Draining
	})
	if err := allocator.Kick(p.ctx, node.NodeID, sid); err != nil {
		t.Fatal(err)
	}
	var kick struct{ T, R string }
	conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	// A complete node may also send snapshots during the five-second heartbeat interval.
	for {
		if err := conn.ReadJSON(&kick); err != nil {
			t.Fatalf("reading internal DELETE result: %v", err)
		}
		if kick.T != "snap" {
			break
		}
	}
	if kick.T != "kick" || kick.R != "REPLACED" {
		t.Fatal("internal DELETE did not replace the admitted connection")
	}

	if err := p.cmd.Process.Signal(syscall.SIGTERM); err != nil {
		t.Fatal(err)
	}
	p.expectExit(t)
	for _, secret := range []string{processToken, sid, seat.Token, req.Nickname} {
		if strings.Contains(p.log.String(), secret) {
			t.Fatal("plaza-server emitted sensitive admission data")
		}
	}
	ttl, err := p.rdb.PTTL(p.ctx, p.key).Result()
	if err != nil || ttl <= 0 || ttl > 15*time.Second {
		t.Fatalf("last registered lease: ttl %v, err %v", ttl, err)
	}
	time.Sleep(ttl + 100*time.Millisecond)
	if err := p.rdb.Get(p.ctx, p.key).Err(); !errors.Is(err, redis.Nil) {
		t.Fatalf("node is still discoverable after its final lease: %v", err)
	}
}
