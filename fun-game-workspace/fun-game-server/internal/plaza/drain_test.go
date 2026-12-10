package plaza

import (
	"errors"
	"testing"
	"time"
)

func TestPlaza04DrainRateAndDeadline(t *testing.T) {
	f := newRoomFixture03(t)
	const count = 205
	peers := make([]*roomPeer03, count)
	for i := range peers {
		peers[i] = &roomPeer03{}
		seat := f.reserve(t, i+1, "")
		if _, err := f.Admit(seat.Token, peers[i]); err != nil {
			t.Fatal(err)
		}
	}
	outstanding := f.reserve(t, count+1, "")
	drain := newNodeDrain(f.Rooms)
	drain.start()
	drain.start()
	if _, err := f.Reserve(roomReq03(count+2, "")); !errors.Is(err, errNoSeat) {
		t.Fatalf("reserve during drain: %v", err)
	}
	if _, err := f.Admit(outstanding.Token, &roomPeer03{}); !errors.Is(err, errInvalidTicket) {
		t.Fatal("outstanding ticket survived drain")
	}
	start := f.now
	for _, tc := range []struct {
		offset time.Duration
		kicks  int
		done   bool
	}{
		{0, 100, false}, {999 * time.Millisecond, 100, false},
		{time.Second, 200, false}, {2 * time.Second, count, false},
		{60*time.Second - time.Nanosecond, count, false}, {60 * time.Second, count, true},
	} {
		f.now = start.Add(tc.offset)
		if got := drain.step(); got != tc.done {
			t.Fatalf("drain finished=%t at %s, want %t", got, tc.offset, tc.done)
		}
		total := 0
		for _, p := range peers {
			if len(p.kicks) == 1 && p.kicks[0] == "DRAINING" {
				total++
			} else if len(p.kicks) != 0 {
				t.Fatalf("wrong terminal events %v", p.kicks)
			}
		}
		if total != tc.kicks {
			t.Fatalf("%s: notified %d, want %d", tc.offset, total, tc.kicks)
		}
	}
}
