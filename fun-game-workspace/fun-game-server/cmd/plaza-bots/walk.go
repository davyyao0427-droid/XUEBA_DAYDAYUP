package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"math"
	"math/rand/v2"
	"net"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gorilla/websocket"
)

// Slightly over 100ms keeps each client below the node's sliding limit of
// ten moves per second, including normal scheduler/network jitter.
const moveInterval = 110 * time.Millisecond

type countingConn struct {
	net.Conn
	bytes atomic.Int64
}

func (c *countingConn) Read(p []byte) (int, error) {
	n, err := c.Conn.Read(p)
	c.bytes.Add(int64(n))
	return n, err
}

type point struct{ x, z int }

type bot struct {
	ws                                *websocket.Conn
	wire                              *countingConn
	room                              string
	slot, capacity, half, speed, x, z int
	players, moves                    atomic.Int64
	fix                               atomic.Pointer[point]
	walking                           chan struct{}
	observer                          atomic.Pointer[observation]
}

type observation struct {
	mu      sync.Mutex
	payload int64
	last    map[int]point
	moved   map[int]bool
}

func (o *observation) frame(raw []byte) error {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.payload += int64(len(raw))
	var snap struct {
		T  string
		Ps [][5]int
	}
	if err := json.Unmarshal(raw, &snap); err != nil {
		return errors.New("invalid observer frame")
	}
	if snap.T != "snap" {
		return nil
	}
	for _, p := range snap.Ps {
		now := point{p[1], p[2]}
		old, seen := o.last[p[0]]
		if seen && old != now {
			o.moved[p[0]] = true
		}
		o.last[p[0]] = now
	}
	return nil
}

func (b *bot) read() error {
	var buf bytes.Buffer
	for {
		b.ws.SetReadDeadline(time.Now().Add(requestTimeout))
		kind, r, err := b.ws.NextReader()
		if err != nil || kind != websocket.TextMessage {
			return errors.New("plaza connection stopped delivering text frames")
		}
		buf.Reset()
		if _, err = buf.ReadFrom(r); err != nil {
			return errors.New("incomplete plaza frame")
		}
		raw := buf.Bytes()
		if o := b.observer.Load(); o != nil {
			if err := o.frame(raw); err != nil {
				return err
			}
		}
		// The node marshals roomSnapshot with t first. Other JSON field
		// orders still go through the regular decoder below.
		if bytes.HasPrefix(raw, []byte(`{"t":"snap",`)) {
			continue
		}
		var event struct {
			T, R string
			X, Z int
		}
		if err := json.Unmarshal(raw, &event); err != nil {
			return errors.New("invalid plaza event")
		}
		switch event.T {
		case "kick":
			return kickError(event.R)
		case "fix":
			b.fix.Store(&point{event.X, event.Z})
		case "join":
			b.players.Add(1)
		case "left":
			b.players.Add(-1)
		}
	}
}

// Only protocol enums may be surfaced in diagnostics.
func kickError(reason string) error {
	switch reason {
	case "BAD_MESSAGE", "DRAINING", "FUN_TIME_USED_UP", "IDLE", "OUT_OF_WINDOW", "REPLACED", "TOKEN_INVALID":
		return errors.New("plaza kicked a bot: " + reason)
	default:
		return errors.New("plaza kicked a bot")
	}
}

var headings = [8]point{{0, 1}, {1, 1}, {1, 0}, {1, -1}, {0, -1}, {-1, -1}, {-1, 0}, {-1, 1}}

func (b *bot) walk(ctx context.Context) error {
	d, remaining := rand.IntN(8), 0
	// Finish each write before scheduling the next one. Never catch up a
	// missed timer by sending a burst of backdated moves.
	timer := time.NewTimer(moveInterval)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-timer.C:
		}
		if fix := b.fix.Swap(nil); fix != nil {
			b.x, b.z = fix.x, fix.z
		}
		if remaining == 0 {
			d, remaining = rand.IntN(8), 4+rand.IntN(12)
		}
		remaining--
		h := headings[d]
		step := min(b.half, max(1, int(float64(b.speed)*moveInterval.Seconds()*0.5/math.Hypot(float64(h.x), float64(h.z)))))
		if abs(b.x+step*h.x) > b.half || abs(b.z+step*h.z) > b.half {
			d = (d + 4) % 8
			h = headings[d]
			remaining = 0
		}
		b.x = max(-b.half, min(b.half, b.x+step*h.x))
		b.z = max(-b.half, min(b.half, b.z+step*h.z))
		msg := struct {
			T string `json:"t"`
			X int    `json:"x"`
			Z int    `json:"z"`
			D int    `json:"d"`
			M int    `json:"m"`
		}{"move", b.x, b.z, d, 1}
		b.ws.SetWriteDeadline(time.Now().Add(requestTimeout))
		if err := b.ws.WriteJSON(msg); err != nil {
			return errors.New("plaza move write failed")
		}
		if b.moves.Add(1) == 1 {
			close(b.walking)
		}
		timer.Reset(moveInterval)
	}
}

func abs(x int) int {
	if x < 0 {
		return -x
	}
	return x
}

// The probe is the only client that may briefly occupy a seat the caller
// wants to leave empty. Wait for the server to process leave before reporting
// that the room is already at its target.
func (b *bot) releaseProbe() error {
	defer b.ws.Close()
	deadline := time.Now().Add(requestTimeout)
	b.ws.SetWriteDeadline(deadline)
	if err := b.ws.WriteMessage(websocket.TextMessage, []byte(`{"t":"leave"}`)); err != nil {
		return errors.New("could not release fill probe")
	}
	b.ws.SetReadDeadline(deadline)
	for {
		_, _, err := b.ws.NextReader()
		if websocket.IsCloseError(err, websocket.CloseNormalClosure, websocket.CloseGoingAway, websocket.CloseAbnormalClosure) {
			return nil
		}
		if err != nil {
			return errors.New("plaza did not confirm fill probe departure")
		}
	}
}

func (b *bot) leave() {
	b.ws.SetWriteDeadline(time.Now().Add(time.Second))
	_ = b.ws.WriteMessage(websocket.TextMessage, []byte(`{"t":"leave"}`))
	b.ws.Close()
}
