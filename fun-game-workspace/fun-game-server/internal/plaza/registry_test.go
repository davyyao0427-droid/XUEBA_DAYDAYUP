package plaza

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"sync/atomic"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"
)

func TestPlaza03RegistryRenewsAndExpiresInRedis(t *testing.T) {
	addr := os.Getenv("FUN_PROFILE_TEST_REDIS_ADDR")
	if addr == "" {
		t.Fatal("FUN_PROFILE_TEST_REDIS_ADDR is required")
	}
	// DB 14 is reserved for this test in local-service's disposable Redis.
	rdb := redis.NewClient(&redis.Options{Addr: addr, DB: 14})
	t.Cleanup(func() { rdb.Close() })
	ctx := context.Background()
	if err := rdb.Ping(ctx).Err(); err != nil {
		t.Fatal(err)
	}

	var changed atomic.Bool
	counts := func() (int, int, bool) {
		if changed.Load() {
			return 4, 2, true
		}
		return 1, 1, false
	}
	const wsURL = "ws://127.0.0.1:8090/plaza/ws"
	const adminURL = "http://127.0.0.1:8091"
	reg, err := NewRegistry(rdb, wsURL, adminURL, counts)
	if err != nil {
		t.Fatal(err)
	}
	if reg.Ready() {
		t.Fatal("ready before first registration")
	}
	another, err := NewRegistry(rdb, wsURL, adminURL, counts)
	if err != nil {
		t.Fatal(err)
	}
	if !validID(reg.node.NodeID) || !validID(reg.node.BootID) || reg.node.NodeID == another.node.NodeID || reg.node.BootID == another.node.BootID {
		t.Fatal("expected distinct node and boot identifiers on each startup")
	}

	key := "plaza:node:" + reg.node.NodeID
	t.Cleanup(func() {
		rdb.Del(ctx, key)
		rdb.SRem(ctx, "plaza:nodes", reg.node.NodeID)
	})
	runCtx, stop := context.WithCancel(ctx)
	done := make(chan struct{})
	start := time.Now()
	go func() {
		defer close(done)
		reg.Run(runCtx)
	}()
	t.Cleanup(func() { stop(); <-done })

	// Compare the actual wire record with the contract read by the card 02 allocator.
	awaitRecord := func(limit time.Duration, want NodeInfo) {
		t.Helper()
		deadline := time.Now().Add(limit)
		for time.Now().Before(deadline) {
			raw, err := rdb.Get(ctx, key).Bytes()
			if err != nil && !errors.Is(err, redis.Nil) {
				t.Fatal(err)
			}
			if err == nil {
				var got NodeInfo
				if err := json.Unmarshal(raw, &got); err != nil {
					t.Fatal(err)
				}
				if got == want && reg.Ready() {
					return
				}
			}
			time.Sleep(20 * time.Millisecond)
		}
		t.Fatal("Redis did not receive expected registration")
	}
	want := NodeInfo{NodeID: reg.node.NodeID, BootID: reg.node.BootID, WSURL: wsURL, AdminURL: adminURL, Players: 1, Rooms: 1}
	awaitRecord(2*time.Second, want)
	listed, err := rdb.SIsMember(ctx, "plaza:nodes", reg.node.NodeID).Result()
	if err != nil || !listed {
		t.Fatalf("node membership = %t, err = %v", listed, err)
	}
	changed.Store(true)
	want.Players, want.Rooms, want.Draining = 4, 2, true
	awaitRecord(7*time.Second, want)
	if time.Since(start) < 4*time.Second {
		t.Fatal("node renewed before its five-second heartbeat")
	}
	stop()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("registry did not stop")
	}
	if reg.Ready() {
		t.Fatal("stopped registry is ready")
	}
	remaining, err := rdb.PTTL(ctx, key).Result()
	if err != nil || remaining < 13*time.Second || remaining > 15*time.Second {
		t.Fatalf("renewed lease has TTL %s, err = %v", remaining, err)
	}
	// No manual deletion: the real Redis must expire the final heartbeat.
	time.Sleep(remaining + 100*time.Millisecond)
	if err := rdb.Get(ctx, key).Err(); !errors.Is(err, redis.Nil) {
		t.Fatalf("expected registration to expire after stop, got %v", err)
	}
}
