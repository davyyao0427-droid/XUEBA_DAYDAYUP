// Package plaza serves the public and internal listeners of a plaza node.
package plaza

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/redis/go-redis/v9"
	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/config"
)

// CheckInternalToken validates the shared credential without exposing its value.
func CheckInternalToken() error {
	if strings.TrimSpace(os.Getenv("PLAZA_INTERNAL_TOKEN")) == "" {
		return errors.New("PLAZA_INTERNAL_TOKEN is required")
	}
	return nil
}

func ListenAndServe(ctx context.Context, publicAddr, adminAddr string, rules *content.Store) error {
	public, err := net.Listen("tcp", publicAddr)
	if err != nil {
		return fmt.Errorf("plaza public listener: %w", err)
	}
	defer public.Close()

	admin, err := net.Listen("tcp", adminAddr)
	if err != nil {
		return fmt.Errorf("plaza admin listener: %w", err)
	}
	defer admin.Close()

	rooms := NewRooms(func() content.PlazaConfig { return rules.Snapshot().Plaza }, time.Now)
	db, err := strconv.Atoi(cmp.Or(os.Getenv("FUN_REDIS_DB"), "0"))
	if err != nil || db < 0 {
		return errors.New("invalid FUN_REDIS_DB")
	}
	rdb := redis.NewClient(&redis.Options{
		Addr: cmp.Or(os.Getenv("FUN_REDIS_ADDR"), config.DefaultRedisAddr), DB: db,
		ContextTimeoutEnabled: true,
	})
	defer rdb.Close()
	reg, err := NewRegistry(rdb,
		cmp.Or(os.Getenv("PLAZA_PUBLIC_WS_URL"), "ws://"+listenerAddress(public)+"/plaza/ws"),
		cmp.Or(os.Getenv("PLAZA_ADMIN_URL"), "http://"+listenerAddress(admin)),
		rooms.registryCounts)
	if err != nil {
		return err
	}
	rooms.usage, err = newUsageReporter(cmp.Or(os.Getenv("PLAZA_PROFILE_API_URL"), "http://127.0.0.1:8081"), os.Getenv("PLAZA_INTERNAL_TOKEN"))
	if err != nil {
		return err
	}
	regCtx, stop := context.WithCancel(context.WithoutCancel(ctx))
	done := make(chan struct{})
	go func() {
		defer close(done)
		reg.Run(regCtx)
	}()
	defer func() {
		stop()
		<-done
	}()
	return serve(ctx, public, admin, rooms, reg.Ready, func() { reg.heartbeat(regCtx) })
}

// Default advertisements support a local bind, including a dynamically allocated port.
// Other clients can use the explicitly configured public and internal addresses.
func listenerAddress(l net.Listener) string {
	addr := l.Addr().(*net.TCPAddr)
	if addr.IP.IsUnspecified() {
		return net.JoinHostPort("127.0.0.1", strconv.Itoa(addr.Port))
	}
	return addr.String()
}

func serve(ctx context.Context, public, admin net.Listener, rooms *Rooms, ready func() bool, publish func()) error {
	drain := newNodeDrain(rooms)
	adminMux := adminHandler(rooms, os.Getenv("PLAZA_INTERNAL_TOKEN"), ready, drain.start)
	sockets := newWebsocketHandler(rooms)
	defer func() {
		sockets.Close()
		rooms.Close()
		if rooms.usage != nil {
			rooms.usage.closeBy(drain.limit())
		}
	}()
	publicMux := http.NewServeMux()
	publicMux.Handle("GET /plaza/ws", sockets)
	publicHTTP := &http.Server{Handler: publicMux, ReadHeaderTimeout: helloTimeout}
	adminHTTP := &http.Server{Handler: adminMux, ReadHeaderTimeout: nodeTimeout, ReadTimeout: nodeTimeout, WriteTimeout: nodeTimeout}

	results := make(chan error, 2)
	var running sync.WaitGroup
	start := func(server *http.Server, listener net.Listener) {
		running.Add(1)
		go func() {
			defer running.Done()
			results <- server.Serve(listener)
		}()
	}
	start(publicHTTP, public)
	start(adminHTTP, admin)

	// Reclaim abandoned reservations even when there are no new requests.
	sweeps := time.NewTicker(time.Second)
	defer sweeps.Stop()
	var err error
serving:
	for {
		select {
		case at := <-sweeps.C:
			rooms.metrics.sample(at)
			rooms.Sweep()
			continue
		case <-ctx.Done():
			drain.start()
		case <-drain.requested:
		case err = <-results:
			break serving
		}
		publish()
		drainChecks := time.NewTicker(25 * time.Millisecond)
		defer drainChecks.Stop()
		for !drain.step() {
			select {
			case <-drainChecks.C:
			case err = <-results:
				break serving
			}
		}
		break
	}
	publicHTTP.Close()
	deadline := time.Now().Add(nodeTimeout)
	if until := drain.limit(); !until.IsZero() && until.Before(deadline) {
		deadline = until
	}
	shutdownCtx, stop := context.WithDeadline(context.Background(), deadline)
	defer stop()
	if adminHTTP.Shutdown(shutdownCtx) != nil {
		adminHTTP.Close()
	}
	running.Wait()
	return err
}
