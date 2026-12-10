package plaza

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

// The server writes into a synchronous pipe. After welcome the client stops
// reading, so the first snapshot blocks at the transport's actual write deadline.
type pipeListener struct {
	net.Listener
	pending net.Conn
	once    sync.Once
}

func (l *pipeListener) Accept() (net.Conn, error) {
	var conn net.Conn
	l.once.Do(func() { conn = l.pending })
	if conn != nil {
		return conn, nil
	}
	return l.Listener.Accept()
}

func TestPlaza04SlowSocketIsolated(t *testing.T) {
	f := startWS(t, true)
	slowSeat := f.reserve(t, 1)
	fastSeat := f.reserve(t, 2)
	clientSide, serverSide := net.Pipe()
	s := httptest.NewUnstartedServer(f.handler)
	s.Listener = &pipeListener{Listener: s.Listener, pending: serverSide}
	s.Start()
	defer s.Close()
	dialer := websocket.Dialer{NetDialContext: func(context.Context, string, string) (net.Conn, error) { return clientSide, nil }}
	slow, _, err := dialer.Dial("ws://localhost/plaza/ws", http.Header{})
	if err != nil {
		t.Fatal(err)
	}
	defer slow.Close()
	wsHello(t, slow, slowSeat.Token, 1)
	wsRead(t, slow, "welcome")
	start := time.Now()
	fast := f.connect(t)
	wsHello(t, fast, fastSeat.Token, 1)
	wsRead(t, fast, "welcome")
	last := start
	frames := 0
	for {
		fast.SetReadDeadline(time.Now().Add(time.Second))
		var msg struct {
			T string
			S int
		}
		if err := fast.ReadJSON(&msg); err != nil {
			t.Fatal(err)
		}
		now := time.Now()
		if now.Sub(last) > time.Second {
			t.Fatal("slow socket stalled room snapshots")
		}
		last = now
		if msg.T == "left" {
			if msg.S != slowSeat.Slot || frames < 35 || time.Since(start) < 4500*time.Millisecond || time.Since(start) > 7*time.Second {
				t.Fatalf("slow slot=%d frames=%d after %v", msg.S, frames, time.Since(start))
			}
			break
		}
		if msg.T != "snap" || now.Sub(start) > 7*time.Second {
			t.Fatalf("waiting for timeout, received %s at %v", msg.T, now.Sub(start))
		}
		frames++
	}
	wsRead(t, fast, "snap")
}

func TestPlaza04QueuePreservesMembership(t *testing.T) {
	p := &socketPeer{wake: make(chan struct{}, 1), stop: make(chan struct{})}
	p.Send("join")
	for i := 1; i < queueSize-1; i++ {
		p.Send(roomSnapshot{})
	}
	p.Send("left")
	p.Send(roomSnapshot{})
	if len(p.queue) != 3 || p.queue[0].payload != "join" || p.queue[1].payload != "left" {
		t.Fatalf("queue after compression: %v", p.queue)
	}
	if _, ok := p.queue[2].payload.(roomSnapshot); !ok {
		t.Fatal("latest snapshot lost")
	}
}
