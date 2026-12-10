// Command plaza-bots onboards local test accounts and walks them around a plaza.
package main

import (
	"context"
	cryptorand "crypto/rand"
	"encoding/binary"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

type options struct {
	url                       string
	count, leaveFree, workers int
	duration                  time.Duration
}

type cohort struct {
	Event           string `json:"event"`
	Bots            int    `json:"bots"`
	Rooms           int    `json:"rooms"`
	FullRooms       int    `json:"fullRooms"`
	ExistingPlayers int    `json:"existingPlayers,omitempty"`
}

type summary struct {
	cohort
	Moves               int64   `json:"moves"`
	MinMoves            int64   `json:"minMovesPerBot"`
	ObserverPlayers     int     `json:"observerPlayers"`
	ObserverBytes       int64   `json:"observerBytes"`
	ObserverWireBytes   int64   `json:"observerWireBytes"`
	ObserverMovingPeers int     `json:"observerMovingPeers"`
	ObserverSelfMoved   bool    `json:"observerSelfMoved"`
	SampleSeconds       float64 `json:"sampleSeconds"`
}

func run(parent context.Context, cfg options, out io.Writer) error {
	if cfg.count < 1 || cfg.leaveFree < -1 || cfg.workers < 1 || cfg.duration <= 0 {
		return errors.New("invalid bot count, empty seat count, worker count or duration")
	}
	a, err := newAPI(cfg.url, cfg.workers)
	if err != nil {
		return err
	}
	defer a.client.CloseIdleConnections()
	var seed [8]byte
	if _, err := cryptorand.Read(seed[:]); err != nil {
		return err
	}
	// Fresh positive PostgreSQL bigint identities. A profile read checks for
	// collisions before writing any of the four onboarding steps.
	base := int64(binary.BigEndian.Uint64(seed[:])>>3) + 1
	ctx, stop := context.WithCancelCause(parent)
	var live sync.WaitGroup
	defer func() { stop(nil); live.Wait() }()
	s, err := a.settings(ctx, base)
	if err != nil {
		return err
	}
	if cfg.leaveFree >= s.capacity {
		return errors.New("leave-free must be smaller than the room capacity")
	}
	var bots []*bot
	launch := func(b *bot) {
		live.Add(2)
		go func() {
			defer live.Done()
			if err := b.read(); err != nil && ctx.Err() == nil {
				stop(err)
			}
		}()
		go func() {
			defer live.Done()
			defer b.leave()
			if err := b.walk(ctx); err != nil {
				stop(err)
			}
		}()
	}
	prepare := func(i int) error { return a.onboard(ctx, base+int64(i), s, i) }
	if cfg.leaveFree >= 0 {
		var room string
		for i := 0; ; i++ {
			if err := prepare(i); err != nil {
				return err
			}
			b, err := a.enter(ctx, base+int64(i), room)
			if err != nil {
				return err
			}
			players := int(b.players.Load())
			if room != "" && b.room != room {
				b.leave()
				return errors.New("preferred room changed during fill; stopped before filling another room")
			}
			want := b.capacity - cfg.leaveFree
			if players > want {
				if err := b.releaseProbe(); err != nil {
					return err
				}
				if players-1 != want {
					return errors.New("room already has too few empty seats")
				}
				if len(bots) == 0 {
					// The room was already at the requested occupancy. No
					// walkers or observation interval belong to this run.
					c := cohort{Event: "ready", Rooms: 1, ExistingPlayers: want}
					enc := json.NewEncoder(out)
					if err := enc.Encode(c); err != nil {
						return err
					}
					c.Event = "summary"
					return enc.Encode(summary{cohort: c})
				}
				break
			}
			room = b.room
			bots = append(bots, b)
			launch(b)
			if players == want {
				break
			}
		}
	} else {
		// Finish database-heavy onboarding before the admission ramp, so
		// setup does not compete with room ticks any longer than necessary.
		if err := parallel(ctx, stop, cfg, prepare); err != nil {
			return err
		}
		bots = make([]*bot, cfg.count)
		if err := parallel(ctx, stop, cfg, func(i int) error {
			b, err := a.enter(ctx, base+int64(i), "")
			if err == nil {
				bots[i] = b
				launch(b)
			}
			return err
		}); err != nil {
			return err
		}
	}
	return sample(ctx, bots, cfg.duration, out)
}

func parallel(ctx context.Context, stop context.CancelCauseFunc, cfg options, work func(int) error) error {
	var next atomic.Int64
	var group sync.WaitGroup
	for range min(cfg.count, cfg.workers) {
		group.Add(1)
		go func() {
			defer group.Done()
			for ctx.Err() == nil {
				i := int(next.Add(1)) - 1
				if i >= cfg.count {
					return
				}
				if err := work(i); err != nil {
					stop(err)
					return
				}
			}
		}()
	}
	group.Wait()
	return context.Cause(ctx)
}

func sample(ctx context.Context, bots []*bot, duration time.Duration, out io.Writer) error {
	for _, b := range bots {
		select {
		case <-ctx.Done():
			return context.Cause(ctx)
		case <-b.walking:
		}
	}
	// Members of the same cohort count even before the last join event
	// reaches earlier sockets. Welcome/events also include other live clients.
	type roomCounts struct{ bots, players, capacity int }
	rooms := make(map[string]roomCounts)
	for _, b := range bots {
		r := rooms[b.room]
		r.bots++
		r.capacity = b.capacity
		r.players = max(r.players, int(b.players.Load()), r.bots)
		rooms[b.room] = r
	}
	c := cohort{Event: "ready", Bots: len(bots), Rooms: len(rooms)}
	for _, r := range rooms {
		c.ExistingPlayers += r.players - r.bots
		if r.players == r.capacity {
			c.FullRooms++
		}
	}
	var observer *bot
	result := summary{}
	for _, b := range bots {
		r := rooms[b.room]
		if c.FullRooms > 0 && r.players != r.capacity {
			continue
		}
		if r.players > result.ObserverPlayers {
			observer = b
			result.ObserverPlayers = r.players
		}
	}
	o := &observation{last: make(map[int]point), moved: make(map[int]bool)}
	startMoves := make([]int64, len(bots))
	for i, b := range bots {
		startMoves[i] = b.moves.Load()
	}
	var wire int64
	if observer != nil {
		wire = observer.wire.bytes.Load()
		observer.observer.Store(o)
	}
	start := time.Now()
	enc := json.NewEncoder(out)
	if err := enc.Encode(c); err != nil {
		return err
	}
	timer := time.NewTimer(time.Until(start.Add(duration)))
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return context.Cause(ctx)
	case <-timer.C:
	}
	end := time.Now()
	if observer != nil {
		observer.observer.Store(nil)
		result.ObserverWireBytes = observer.wire.bytes.Load() - wire
		o.mu.Lock()
		result.ObserverBytes = o.payload
		result.ObserverSelfMoved = o.moved[observer.slot]
		delete(o.moved, observer.slot)
		result.ObserverMovingPeers = len(o.moved)
		o.mu.Unlock()
	}
	for i, b := range bots {
		n := b.moves.Load() - startMoves[i]
		result.Moves += n
		if i == 0 || n < result.MinMoves {
			result.MinMoves = n
		}
	}
	result.cohort = c
	result.Event = "summary"
	result.SampleSeconds = end.Sub(start).Seconds()
	return enc.Encode(result)
}

func main() {
	var cfg options
	flag.StringVar(&cfg.url, "url", "http://127.0.0.1:8081", "local profile-api URL")
	flag.IntVar(&cfg.count, "count", 1, "number of local test accounts")
	flag.IntVar(&cfg.leaveFree, "leave-free", -1, "fill one room, leaving this many seats (-1 uses -count)")
	flag.IntVar(&cfg.workers, "workers", 16, "parallel workers for fixed-count onboarding/admission")
	flag.DurationVar(&cfg.duration, "duration", time.Minute, "time to walk after all bots are ready")
	flag.Parse()
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	if err := run(ctx, cfg, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
