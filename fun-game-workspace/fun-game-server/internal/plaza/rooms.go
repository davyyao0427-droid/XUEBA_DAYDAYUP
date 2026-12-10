package plaza

import (
	"errors"
	"maps"
	"math"
	"slices"
	"sync"
	"time"

	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/id"
)

// RoomPeer enqueues immutable messages in order. Neither method may wait for
// network I/O or call back into Rooms.
type RoomPeer interface {
	Send(any)
	Kick(string)
}

var errInvalidTicket = errors.New("invalid plaza ticket")

type booking struct {
	usage   *usageSession
	request ReserveRequest
	seat    Reservation
	room    *plazaRoom
}

// Rooms serializes allocation and cross-room replacement. Its indexes track
// bookings; only the room goroutine sees or changes the connected participants.
type Rooms struct {
	metrics   *nodeMetrics
	usage     *usageReporter
	mu        sync.Mutex
	config    func() content.PlazaConfig
	now       func() time.Time
	rooms     map[string]*plazaRoom
	sessions  map[string]*booking
	pending   map[string]*booking
	online    map[int64]*booking
	closed    bool
	newTicker func(time.Duration) *time.Ticker
}

func NewRooms(config func() content.PlazaConfig, now func() time.Time) *Rooms {
	return &Rooms{
		metrics: newNodeMetrics(), config: config, now: now, newTicker: time.NewTicker, rooms: make(map[string]*plazaRoom),
		sessions: make(map[string]*booking), pending: make(map[string]*booking),
		online: make(map[int64]*booking),
	}
}

func (n *Rooms) Reserve(req ReserveRequest) (Reservation, error) {
	n.mu.Lock()
	defer n.mu.Unlock()
	now := n.now()
	n.expire(now)
	if n.closed || n.sessions[req.SessionID] != nil {
		return Reservation{}, errNoSeat
	}
	cfg := n.config()
	token, err := id.New()
	if err != nil {
		return Reservation{}, err
	}
	room := n.selectRoom(req.PreferRoomID, cfg.Capacity)
	if room == nil {
		if len(n.rooms) >= cfg.MaxRoomsPerNode {
			return Reservation{}, errNoSeat
		}
		roomID, err := id.New()
		if err != nil {
			return Reservation{}, err
		}
		room = n.newRoom(roomID, cfg)
		n.rooms[roomID] = room
	}
	slot := 0
	for room.occupied[slot] {
		slot++
	}
	room.occupied[slot] = true
	seat := Reservation{RoomID: room.id, Slot: slot, Token: token, ExpiresAt: now.Add(time.Duration(cfg.ReserveSeconds) * time.Second)}
	b := &booking{request: req, room: room, seat: seat}
	n.sessions[req.SessionID], n.pending[token] = b, b
	return seat, nil
}

// Existing rooms keep their slot numbering and spawn circle after a reload.
// New bookings must fit both the room and the currently advertised capacity.
func (n *Rooms) selectRoom(preferred string, capacity int) *plazaRoom {
	var best *plazaRoom
	for _, r := range n.rooms {
		if len(r.occupied) >= min(r.capacity, capacity) {
			continue
		}
		if r.id == preferred {
			return r
		}
		if best == nil || len(r.occupied) > len(best.occupied) ||
			(len(r.occupied) == len(best.occupied) && r.id < best.id) {
			best = r
		}
	}
	return best
}

func (n *Rooms) Sweep() {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.expire(n.now())
}

func (n *Rooms) expire(now time.Time) {
	for _, b := range n.pending {
		if !now.Before(b.seat.ExpiresAt) {
			n.release(b)
		}
	}
}

// Admit consumes the ticket and enqueues admission events atomically. The
// returned cleanup may run after replacement, seat reuse or node shutdown.
func (n *Rooms) Admit(token string, peer RoomPeer) (leave func(), err error) {
	s, err := n.Connect(token, peer)
	if err != nil {
		return nil, err
	}
	return s.Leave, nil
}

func (n *Rooms) Connect(token string, peer RoomPeer) (*roomSession, error) {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.expire(n.now())
	b := n.pending[token]
	if b == nil {
		return nil, errInvalidTicket
	}
	delete(n.pending, token)
	b.seat.Token = ""
	if prev := n.online[b.request.UserID]; prev != nil {
		n.depart(prev, "REPLACED")
	}
	n.online[b.request.UserID] = b
	cfg, joined := n.config(), n.now()
	b.room.admit(b, peer, cfg, joined)
	b.usage = n.usage.start(b.request.SessionID, b.request.UserID, joined, time.Duration(cfg.UsageReportSeconds)*time.Second)
	return &roomSession{rooms: n, booking: b}, nil
}

type roomSession struct {
	rooms   *Rooms
	booking *booking
}

func (s *roomSession) Leave() {
	n, b := s.rooms, s.booking
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.online[b.request.UserID] == b {
		n.depart(b, "")
	}
}

// Remove implements an internal kick for both connected and outstanding sessions.
func (n *Rooms) Remove(sessionID string) bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.expire(n.now())
	b := n.sessions[sessionID]
	if b == nil {
		return false
	}
	if n.online[b.request.UserID] == b {
		n.depart(b, "REPLACED")
	} else {
		n.release(b)
	}
	return true
}

func (n *Rooms) depart(b *booking, reason string) {
	b.usage.end(n.now())
	b.room.leave(b.seat.Slot, reason)
	delete(n.online, b.request.UserID)
	n.release(b)
}

func (n *Rooms) release(b *booking) {
	delete(n.pending, b.seat.Token)
	delete(n.sessions, b.request.SessionID)
	r := b.room
	delete(r.occupied, b.seat.Slot)
	if len(r.occupied) == 0 {
		delete(n.rooms, r.id)
		r.stop()
	}
}

func (n *Rooms) Counts() (players, rooms int) {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.expire(n.now())
	return len(n.online), len(n.rooms)
}

func (n *Rooms) Close() {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.closed = true
	for _, b := range n.online {
		b.usage.end(n.now())
	}
	for _, r := range n.rooms {
		r.stop()
	}
	clear(n.rooms)
	clear(n.sessions)
	clear(n.pending)
	clear(n.online)
}

type plazaRoom struct {
	id       string
	capacity int
	occupied map[int]bool // live and reserved slots, guarded by the node allocation lock
	changes  chan func(map[int]*participant)
	stopLoop chan struct{}
	done     chan struct{}
	number   uint64
	lastFull time.Time
}

func (n *Rooms) newRoom(roomID string, cfg content.PlazaConfig) *plazaRoom {
	r := &plazaRoom{id: roomID, capacity: cfg.Capacity, occupied: make(map[int]bool),
		changes: make(chan func(map[int]*participant)), stopLoop: make(chan struct{}), done: make(chan struct{}),
		lastFull: n.now(),
	}
	go func() {
		defer close(r.done)
		players := make(map[int]*participant)
		var ticks <-chan time.Time
		hz := cfg.TickHz
		var ticker *time.Ticker
		if n.newTicker != nil && hz > 0 {
			ticker = n.newTicker(tickPeriod(hz))
			ticks = ticker.C
			defer ticker.Stop()
		}
		for {
			select {
			case change := <-r.changes:
				change(players)
			case <-ticks:
				cfg := n.config()
				started := time.Now()
				r.tick(players, n.now(), cfg)
				n.metrics.ticks.Observe(time.Since(started).Seconds())
				if cfg.TickHz != hz {
					hz = cfg.TickHz
					ticker.Reset(tickPeriod(hz))
				}
			case <-r.stopLoop:
				return
			}
		}
	}()
	return r
}

func tickPeriod(hz int) time.Duration {
	return max(time.Nanosecond, time.Second/time.Duration(max(1, hz)))
}

func (r *plazaRoom) stop() {
	close(r.stopLoop)
	<-r.done
}

// A disconnected reader may still hold a reference to a destroyed room.
func (r *plazaRoom) apply(change func(map[int]*participant)) {
	applied := make(chan struct{})
	select {
	case <-r.done:
		return
	case r.changes <- func(players map[int]*participant) {
		change(players)
		close(applied)
	}:
		<-applied
	}
}

type participant struct {
	slot                              int
	profile                           ReserveRequest
	peer                              RoomPeer
	x, z, d, m                        int
	pending                           []moveReport
	lastReport                        time.Time
	entered, lastPacket, lastActivity time.Time
	closing                           bool
}

func (p participant) info(showNick bool) [10]any {
	req := p.profile
	nick := ""
	if showNick {
		nick = req.Nickname
	}
	return [10]any{p.slot, nick, req.TrainerID, req.SkinID, req.SpeciesNo, req.Level, p.x, p.z, p.d, p.m}
}

// Slots start evenly spaced around a circle at half the arena's half-size.
func (r *plazaRoom) admit(b *booking, peer RoomPeer, cfg content.PlazaConfig, now time.Time) {
	angle := 2 * math.Pi * float64(b.seat.Slot) / float64(r.capacity)
	radius := float64(cfg.MapHalfSizeCm) / 2
	p := &participant{slot: b.seat.Slot, profile: b.request, peer: peer, lastReport: now, entered: now, lastPacket: now, lastActivity: now,
		x: int(math.Round(radius * math.Cos(angle))), z: int(math.Round(radius * math.Sin(angle))),
	}
	r.apply(func(players map[int]*participant) {
		others := make([][10]any, 0, len(players))
		for _, slot := range slices.Sorted(maps.Keys(players)) {
			others = append(others, players[slot].info(cfg.ShowNicknames))
		}
		peer.Send(map[string]any{
			"t": "welcome", "room": r.id, "slot": p.slot, "cap": r.capacity, "hz": cfg.TickHz,
			"stayMs": b.request.MaxStayMs, "showNick": cfg.ShowNicknames, "you": [3]int{p.x, p.z, 0}, "ps": others,
		})
		event := map[string]any{"t": "join", "p": p.info(cfg.ShowNicknames)}
		for _, other := range players {
			other.peer.Send(event)
		}
		players[p.slot] = p
	})
}

func (r *plazaRoom) leave(slot int, reason string) {
	r.apply(func(players map[int]*participant) {
		p := players[slot]
		if reason != "" && !p.closing {
			p.peer.Kick(reason)
		}
		delete(players, slot)
		event := map[string]any{"t": "left", "s": slot}
		for _, other := range players {
			other.peer.Send(event)
		}
	})
}
