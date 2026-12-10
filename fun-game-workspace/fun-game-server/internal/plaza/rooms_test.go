package plaza

import (
	"errors"
	"fmt"
	"testing"
	"time"

	"xueba.local/server/internal/content"
)

type roomFixture03 struct {
	*Rooms
	cfg content.PlazaConfig
	now time.Time
}

func newRoomFixture03(t *testing.T) *roomFixture03 {
	t.Helper()
	f := &roomFixture03{cfg: content.PlazaConfig{Capacity: 20, MaxRoomsPerNode: 200,
		TickHz: 10, ReserveSeconds: 30, MapHalfSizeCm: 2000, ShowNicknames: true},
		now: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC),
	}
	f.Rooms = NewRooms(func() content.PlazaConfig { return f.cfg }, func() time.Time { return f.now })
	f.Rooms.newTicker = nil // This fixture advances its room clock explicitly.
	t.Cleanup(f.Close)
	return f
}

type roomPeer03 struct {
	messages []any
	kicks    []string
	closed   bool
}

func (p *roomPeer03) close()             { p.closed = true }
func (p *roomPeer03) Send(event any)     { p.messages = append(p.messages, event) }
func (p *roomPeer03) Kick(reason string) { p.kicks = append(p.kicks, reason) }

func roomReq03(num int, preferred string) ReserveRequest {
	return ReserveRequest{SessionID: fmt.Sprintf("%032x", num), UserID: int64(num), PreferRoomID: preferred,
		TrainerID: "trainer", SkinID: "skin", SpeciesNo: 7, Level: 3}
}

func (f *roomFixture03) reserve(t *testing.T, num int, preferred string) Reservation {
	t.Helper()
	seat, err := f.Reserve(roomReq03(num, preferred))
	if err != nil {
		t.Fatalf("reserve #%d: %v", num, err)
	}
	return seat
}

func (f *roomFixture03) enter(t *testing.T, res Reservation) func() {
	t.Helper()
	leave, err := f.Admit(res.Token, &roomPeer03{})
	if err != nil {
		t.Fatalf("admit slot %d: %v", res.Slot, err)
	}
	return leave
}

func (f *roomFixture03) counts(t *testing.T, players, rooms int) {
	t.Helper()
	p, r := f.Counts()
	if p != players || r != rooms {
		t.Fatalf("got %d players, %d rooms; want %d, %d", p, r, players, rooms)
	}
}

func TestPlaza03SelectRoom(t *testing.T) {
	f := newRoomFixture03(t)
	var first, second Reservation
	var firstLeaves []func()
	for i := 1; i <= 25; i++ {
		seat := f.reserve(t, i, "")
		leave := f.enter(t, seat)
		switch {
		case i <= 20:
			if i == 1 {
				first = seat
			}
			if seat.RoomID != first.RoomID || seat.Slot != i-1 {
				t.Fatalf("seat allocation #%d room %s slot %d", i, seat.RoomID, seat.Slot)
			}
			firstLeaves = append(firstLeaves, leave)
		case i == 21:
			second = seat
			if second.RoomID == first.RoomID || second.Slot != 0 {
				t.Fatal("full room did not roll over to a new room")
			}
		case seat.RoomID != second.RoomID:
			t.Fatal("second room should fit five players")
		}
	}
	firstLeaves[0]()
	f.counts(t, 24, 2)
	if s := f.reserve(t, 26, ""); s.RoomID != first.RoomID || s.Slot != first.Slot {
		t.Fatal("19-player room should win over the 5-player room")
	}
	if s := f.reserve(t, 27, first.RoomID); s.RoomID != second.RoomID {
		t.Fatal("reserved seats must count towards capacity")
	}
	f.Remove(roomReq03(26, "").SessionID)
	if s := f.reserve(t, 28, second.RoomID); s.RoomID != second.RoomID {
		t.Fatal("available preferred room must win over a fuller room")
	}
}

func TestPlaza03ClockExpiryAndRoomLifecycle(t *testing.T) {
	f := newRoomFixture03(t)
	f.cfg.Capacity, f.cfg.MaxRoomsPerNode = 2, 1
	a := f.reserve(t, 1, "")
	b := f.reserve(t, 2, "")
	leave := f.enter(t, a)
	if !validID(a.Token) || !validID(a.RoomID) || a.Token == b.Token ||
		!b.ExpiresAt.Equal(f.now.Add(30*time.Second)) {
		t.Fatal("unexpected id or reservation lifetime")
	}
	f.now = b.ExpiresAt.Add(-time.Nanosecond)
	f.Sweep()
	if _, err := f.Reserve(roomReq03(3, "")); !errors.Is(err, errNoSeat) {
		t.Fatalf("node at capacity before deadline: %v", err)
	}
	f.now = b.ExpiresAt
	f.Sweep()
	if _, err := f.Admit(b.Token, &roomPeer03{}); err == nil {
		t.Fatal("admitted an expired reservation")
	}
	f.counts(t, 1, 1)
	c := f.reserve(t, 3, "")
	if c.Slot != b.Slot || c.RoomID != a.RoomID {
		t.Fatal("expired slot was not reused")
	}
	leave()
	f.counts(t, 0, 1) // pending c keeps this room alive
	leaveC := f.enter(t, c)
	f.now = c.ExpiresAt.Add(time.Hour)
	f.Sweep()
	f.counts(t, 1, 1) // admission consumed the timer's reservation
	leaveC()
	f.counts(t, 0, 0)

	last := f.reserve(t, 4, "")
	if last.RoomID == c.RoomID {
		t.Fatal("empty room survived its last departure")
	}
	f.now = last.ExpiresAt
	f.Sweep()
	f.counts(t, 0, 0)
}

func TestPlaza03ConcurrentLastSlot(t *testing.T) {
	f := newRoomFixture03(t)
	first := f.reserve(t, 1, "")
	f.enter(t, first)
	for i := 2; i <= 19; i++ {
		f.enter(t, f.reserve(t, i, first.RoomID))
	}
	start := make(chan struct{})
	type result struct {
		seat Reservation
		err  error
	}
	results := make(chan result, 20)
	for i := 20; i < 40; i++ {
		go func(num int) {
			<-start
			seat, err := f.Reserve(roomReq03(num, first.RoomID))
			results <- result{seat, err}
		}(i)
	}
	close(start)
	seen := make(map[string]map[int]bool)
	for i := 0; i < 20; i++ {
		r := <-results
		if r.err != nil {
			t.Fatalf("reserve: %v", r.err)
		}
		s := r.seat
		if seen[s.RoomID] == nil {
			seen[s.RoomID] = make(map[int]bool)
		}
		if seen[s.RoomID][s.Slot] {
			t.Fatalf("assigned slot %s/%d twice", s.RoomID, s.Slot)
		}
		seen[s.RoomID][s.Slot] = true
		f.enter(t, s)
	}
	if len(seen) != 2 || len(seen[first.RoomID]) != 1 || !seen[first.RoomID][19] {
		t.Fatal("expected exactly one winner of the original last slot")
	}
	f.counts(t, 39, 2)
}

func TestPlaza03TicketAndReplacementLifeCycle(t *testing.T) {
	f := newRoomFixture03(t)
	f.cfg.Capacity = 1
	first := f.reserve(t, 1, "")
	if _, err := f.Reserve(roomReq03(1, "")); !errors.Is(err, errNoSeat) {
		t.Fatal("duplicate session obtained another reservation")
	}
	other := newRoomFixture03(t)
	if _, err := other.Admit(first.Token, &roomPeer03{}); err == nil {
		t.Fatal("ticket admitted on a different node")
	}
	old := &roomPeer03{}
	leaveOld, err := f.Admit(first.Token, old)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.Admit(first.Token, &roomPeer03{}); err == nil {
		t.Fatal("ticket admitted twice")
	}
	req := roomReq03(2, "")
	req.UserID = 1
	newSeat, err := f.Reserve(req)
	if err != nil || newSeat.RoomID == first.RoomID || len(old.kicks) != 0 {
		t.Fatal("reservation should use a new room and preserve the active session")
	}
	current := &roomPeer03{}
	_, err = f.Admit(newSeat.Token, current)
	if err != nil || len(old.kicks) != 1 || old.kicks[0] != "REPLACED" {
		t.Fatal("same-user admission did not replace the old connection")
	}
	leaveOld()
	if f.Remove(roomReq03(1, "").SessionID) || len(current.kicks) != 0 {
		t.Fatal("stale disconnect/session affected the new player")
	}
	f.counts(t, 1, 1)
	if !f.Remove(req.SessionID) || len(current.kicks) != 1 || current.kicks[0] != "REPLACED" {
		t.Fatal("internal kick did not remove current player")
	}
	pending := f.reserve(t, 3, "")
	if !f.Remove(roomReq03(3, "").SessionID) {
		t.Fatal("pending session not removed")
	}
	if _, err := f.Admit(pending.Token, &roomPeer03{}); err == nil {
		t.Fatal("revoked ticket was still usable")
	}
	f.counts(t, 0, 0)
}

func TestPlaza03CapacityReloadPreservesAvailableRoomsAndSlots(t *testing.T) {
	f := newRoomFixture03(t)
	f.cfg.Capacity, f.cfg.MaxRoomsPerNode = 3, 1
	first := f.reserve(t, 1, "")
	firstPeer := &roomPeer03{}
	leaveFirst, err := f.Admit(first.Token, firstPeer)
	if err != nil {
		t.Fatal(err)
	}
	spawn := firstPeer.messages[0].(map[string]any)["you"]

	f.cfg.Capacity = 5
	second := f.reserve(t, 2, first.RoomID)
	if second.RoomID != first.RoomID || second.Slot != 1 {
		t.Fatal("increasing capacity made a preferred room with free slots unavailable")
	}
	leaveSecond := f.enter(t, second)
	high := f.reserve(t, 3, "")
	if high.RoomID != first.RoomID || high.Slot != 2 {
		t.Fatal("increasing capacity made an available room unreachable without a preference")
	}
	if _, err := f.Reserve(roomReq03(4, "")); !errors.Is(err, errNoSeat) {
		t.Fatal("an existing room exceeded its slot count after capacity increased")
	}

	f.cfg.MaxRoomsPerNode = 2
	newRoom := f.reserve(t, 4, first.RoomID)
	if newRoom.RoomID == first.RoomID {
		t.Fatal("full preferred room did not fall back")
	}
	newPeer := &roomPeer03{}
	clearNew, err := f.Admit(newRoom.Token, newPeer)
	if err != nil || newPeer.messages[0].(map[string]any)["cap"] != 5 {
		t.Fatal("new room did not use the larger capacity")
	}

	f.cfg.Capacity = 2
	leaveSecond()
	fallback := f.reserve(t, 5, first.RoomID)
	if fallback.RoomID != newRoom.RoomID || fallback.Slot >= 2 {
		t.Fatal("decreased capacity should count high-number reservations towards the new limit")
	}
	highPeer := &roomPeer03{}
	_, err = f.Admit(high.Token, highPeer)
	if err != nil {
		t.Fatalf("reload revoked the outstanding high slot: %v", err)
	}
	welcome := highPeer.messages[0].(map[string]any)
	others := welcome["ps"].([][10]any)
	if welcome["slot"] != 2 || welcome["cap"] != 3 || len(others) != 1 ||
		others[0][0] != first.Slot || [3]int{others[0][6].(int), others[0][7].(int), others[0][8].(int)} != spawn {
		t.Fatal("reload changed an assigned slot, existing spawn or the room's reported size")
	}
	leaveFirst()
	back := f.reserve(t, 6, first.RoomID)
	if back.RoomID != first.RoomID || back.Slot != 0 {
		t.Fatal("preferred shrunken room should reuse its lowest slot alongside the old high slot")
	}
	if _, err := f.Reserve(roomReq03(7, "")); !errors.Is(err, errNoSeat) {
		t.Fatal("reload allowed more than the new capacity in an existing room")
	}
	clearNew()
	f.Remove(roomReq03(5, "").SessionID)
	small := f.reserve(t, 7, "")
	p := &roomPeer03{}
	_, err = f.Admit(small.Token, p)
	if err != nil || small.RoomID == first.RoomID || p.messages[0].(map[string]any)["cap"] != 2 {
		t.Fatal("new room did not use the smaller capacity")
	}
}
