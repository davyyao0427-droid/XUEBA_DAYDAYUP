package plaza

import (
	"maps"
	"slices"
	"time"
)

const (
	drainBatchSize = 100
	drainLimit     = 60 * time.Second
)

// Only the serving loop sends batches. The management handler and shutdown
// signal can both close admission, atomically with respect to Reserve and Admit.
type nodeDrain struct {
	rooms     *Rooms
	requested chan struct{}
	deadline  time.Time
	nextBatch time.Time
	waiting   []*booking
}

func newNodeDrain(rooms *Rooms) *nodeDrain {
	return &nodeDrain{rooms: rooms, requested: make(chan struct{})}
}

func (d *nodeDrain) start() {
	n := d.rooms
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.closed {
		return
	}
	n.closed = true
	d.deadline = n.now().Add(drainLimit)
	for _, b := range n.pending {
		n.release(b)
	}
	d.waiting = slices.Collect(maps.Values(n.online))
	close(d.requested)
}

func (d *nodeDrain) limit() time.Time {
	d.rooms.mu.Lock()
	defer d.rooms.mu.Unlock()
	return d.deadline
}

func (n *Rooms) registryCounts() (int, int, bool) {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.expire(n.now())
	return len(n.online), len(n.rooms), n.closed
}

// A terminal message is asynchronous. Keep its session in the directory
// until its socket writer has finished and the reader has left.
func (d *nodeDrain) step() bool {
	n := d.rooms
	n.mu.Lock()
	defer n.mu.Unlock()
	now := n.now()
	if len(n.online) == 0 || !now.Before(d.deadline) {
		return true
	}
	if now.Before(d.nextBatch) {
		return false
	}
	remaining := drainBatchSize
	for remaining > 0 && len(d.waiting) > 0 {
		b := d.waiting[0]
		d.waiting = d.waiting[1:]
		if n.online[b.request.UserID] != b {
			continue
		}
		b.room.apply(func(players map[int]*participant) {
			p := players[b.seat.Slot]
			if !p.closing {
				p.closing = true
				p.peer.Kick("DRAINING")
				remaining--
			}
		})
	}
	d.nextBatch = n.now().Add(time.Second)
	return false
}
