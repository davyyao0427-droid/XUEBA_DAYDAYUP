package plaza

import (
	"reflect"
	"testing"
	"time"
)

func (f *roomFixture03) connectPlayer(t *testing.T, req ReserveRequest) (*roomSession, *roomPeer03) {
	t.Helper()
	seat, err := f.Reserve(req)
	if err != nil {
		t.Fatal(err)
	}
	peer := &roomPeer03{}
	session, err := f.Connect(seat.Token, peer)
	if err != nil {
		t.Fatal(err)
	}
	return session, peer
}

func (f *roomFixture03) tickRoom(room *plazaRoom) {
	room.apply(func(players map[int]*participant) { room.tick(players, f.now, f.cfg) })
}

func lastSnapshot04(t *testing.T, peer *roomPeer03) roomSnapshot {
	t.Helper()
	got, ok := peer.messages[len(peer.messages)-1].(roomSnapshot)
	if !ok {
		t.Fatalf("expected latest event to be snapshot, got %T", peer.messages[len(peer.messages)-1])
	}
	return got
}

func TestPlaza04RoomSnapshot(t *testing.T) {
	f := newRoomFixture03(t)
	f.cfg.MaxSpeedCmPerSec = 1000
	player, _ := f.connectPlayer(t, roomReq03(1, ""))
	_, viewer := f.connectPlayer(t, roomReq03(2, ""))
	room := player.booking.room
	f.now = f.now.Add(100 * time.Millisecond)
	player.Move(1050, 10, 3, 1)
	f.tickRoom(room)
	delta := lastSnapshot04(t, viewer)
	if delta.Number != 1 || delta.Full != 0 || !reflect.DeepEqual(delta.Players, [][5]int{{0, 1050, 10, 3, 1}}) {
		t.Fatalf("move delta = %+v", delta)
	}
	f.now = f.now.Add(100 * time.Millisecond)
	f.tickRoom(room)
	empty := lastSnapshot04(t, viewer)
	if empty.Number != 2 || empty.Full != 0 || empty.Players == nil || len(empty.Players) != 0 {
		t.Fatalf("stationary delta = %+v", empty)
	}
	for i := 3; i <= 20; i++ {
		f.now = f.now.Add(100 * time.Millisecond)
		f.tickRoom(room)
	}
	full := lastSnapshot04(t, viewer)
	if full.Number != 20 || full.Full != 1 || !reflect.DeepEqual(full.Players, [][5]int{{0, 1050, 10, 3, 1}, {1, 951, 309, 0, 0}}) {
		t.Fatalf("full = %+v", full)
	}
}

func TestPlaza04PositionCorrection(t *testing.T) {
	f := newRoomFixture03(t)
	f.cfg.MaxSpeedCmPerSec = 1000
	s, actor := f.connectPlayer(t, roomReq03(1, ""))
	_, viewer := f.connectPlayer(t, roomReq03(2, ""))
	room := s.booking.room
	for _, tc := range []struct {
		name                       string
		delay                      time.Duration
		x, z, acceptedX, acceptedZ int
		fix                        bool
	}{
		{"legal", 100 * time.Millisecond, 1040, 30, 1040, 30, false},
		{"boundary", 2 * time.Second, 9000, 30, 2000, 30, true},
		{"teleport", 100 * time.Millisecond, 800, -1570, 1910, -90, true},
		{"two reports at once", 0, -2000, -2000, 1910, -90, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			startActor, startViewer := len(actor.messages), len(viewer.messages)
			f.now = f.now.Add(tc.delay)
			s.Move(tc.x, tc.z, 5, 1)
			f.tickRoom(room)
			if len(viewer.messages)-startViewer != 1 {
				t.Fatal("observer got a private correction")
			}
			want := [5]int{0, tc.acceptedX, tc.acceptedZ, 5, 1}
			snap := lastSnapshot04(t, viewer)
			if tc.delay != 0 && (len(snap.Players) == 0 || snap.Players[0] != want) {
				t.Fatalf("observer state %+v; want %v", snap, want)
			}
			if tc.fix {
				wantFix := positionFix{Type: "fix", X: tc.acceptedX, Z: tc.acceptedZ}
				if len(actor.messages)-startActor != 2 || actor.messages[startActor] != wantFix {
					t.Fatalf("actor correction = %v, want %v", actor.messages[startActor:], wantFix)
				}
			} else if len(actor.messages)-startActor != 1 {
				t.Fatal("normal movement was corrected")
			}
		})
	}
}

func TestPlaza04IdleRequiresEffectiveMovement(t *testing.T) {
	for _, traffic := range []string{"heartbeat", "in place", "moved", "late move"} {
		t.Run(traffic, func(t *testing.T) {
			f := newRoomFixture03(t)
			f.cfg.IdleKickSeconds = 600
			f.cfg.MaxSpeedCmPerSec = 1000
			s, p := f.connectPlayer(t, roomReq03(1, ""))
			for sec := 5; sec < 600; sec += 5 {
				f.now = f.now.Add(5 * time.Second)
				switch {
				case traffic == "in place":
					s.Move(1000, 0, sec%8, 1)
				case traffic == "moved" && sec == 595:
					s.Move(1040, 0, 0, 1)
				default:
					s.Touch()
				}
				f.tickRoom(s.booking.room)
				if len(p.kicks) > 0 || p.closed {
					t.Fatalf("unexpected eviction after %d s", sec)
				}
			}
			f.now = f.now.Add(5 * time.Second)
			if traffic == "late move" {
				s.Move(1040, 0, 0, 1)
			}
			f.tickRoom(s.booking.room)
			if traffic == "moved" {
				if len(p.kicks) > 0 || p.closed {
					t.Fatalf("effective movement did not extend the deadline")
				}
			} else if !reflect.DeepEqual(p.kicks, []string{"IDLE"}) {
				t.Fatalf("idle eviction = %v", p.kicks)
			}
		})
	}
}

func TestPlaza04SilenceDeadline(t *testing.T) {
	for _, late := range []bool{false, true} {
		f := newRoomFixture03(t)
		s, p := f.connectPlayer(t, roomReq03(1, ""))
		f.now = f.now.Add(14 * time.Second)
		f.tickRoom(s.booking.room)
		if p.closed {
			t.Fatal("disconnected before 15 seconds")
		}
		f.now = f.now.Add(time.Second)
		if late {
			s.Touch()
		}
		f.tickRoom(s.booking.room)
		if !p.closed || len(p.kicks) > 0 {
			t.Fatal("silent peer must disconnect without a kick frame")
		}
	}
}

func TestPlaza04StayReasons(t *testing.T) {
	for _, reason := range []string{"FUN_TIME_USED_UP", "OUT_OF_WINDOW"} {
		t.Run(reason, func(t *testing.T) {
			f := newRoomFixture03(t)
			req := roomReq03(1, "")
			req.MaxStayMs, req.StayReason = 5000, reason
			s, p := f.connectPlayer(t, req)
			f.now = f.now.Add(4999 * time.Millisecond)
			s.Move(1000, 0, 1, 0)
			f.tickRoom(s.booking.room)
			if len(p.kicks) > 0 {
				t.Fatal("kicked before 5 seconds")
			}
			f.now = f.now.Add(time.Millisecond)
			s.Touch()
			f.tickRoom(s.booking.room)
			if !reflect.DeepEqual(p.kicks, []string{reason}) {
				t.Fatalf("at stay deadline got %v", p.kicks)
			}
		})
	}
}

func TestPlaza04ShrinkingArena(t *testing.T) {
	f := newRoomFixture03(t)
	f.cfg.MaxSpeedCmPerSec = 1000
	s, p := f.connectPlayer(t, roomReq03(1, ""))
	f.cfg.MapHalfSizeCm = 500
	f.now = f.now.Add(10 * time.Millisecond)
	s.Move(1000, 0, 0, 0)
	f.tickRoom(s.booking.room)
	fix, ok := p.messages[1].(positionFix)
	if !ok || fix.X != 500 || fix.Z != 0 {
		t.Fatalf("player remained outside new boundary: %v", p.messages)
	}
}
