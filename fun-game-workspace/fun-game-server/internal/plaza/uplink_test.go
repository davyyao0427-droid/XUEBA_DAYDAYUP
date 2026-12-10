package plaza

import (
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func TestPlaza04UplinkGuards(t *testing.T) {
	good := `{"t":"ping","c":1}`
	for _, tc := range []struct {
		name   string
		inputs []string
		pongs  int
	}{
		{"rate", repeatFrame(good, 30), 19},
		{"oversize", []string{good + strings.Repeat(" ", 513-len(good))}, 0},
		{"parseFailures", []string{"{", good, "{", good, "{"}, 2},
		{"invalidDirection", []string{`{"t":"move","x":0,"z":0,"d":8,"m":1}`}, 0},
		{"missingCoordinate", []string{`{"t":"move","z":0,"d":1,"m":1}`}, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := startWS(t, true)
			c := f.connect(t)
			wsHello(t, c, f.reserve(t, 1).Token, 1)
			wsRead(t, c, "welcome")
			for _, raw := range tc.inputs {
				// Peer may close while the client writes the burst's tail.
				if err := c.WriteMessage(websocket.TextMessage, []byte(raw)); err != nil {
					break
				}
			}
			for i := 0; i < tc.pongs; i++ {
				wsRead(t, c, "pong")
			}
			wsKicked(t, c, "BAD_MESSAGE")
		})
	}
	t.Run("sizeBoundary", func(t *testing.T) {
		f := startWS(t, true)
		c := f.connect(t)
		wsHello(t, c, f.reserve(t, 1).Token, 1)
		wsRead(t, c, "welcome")
		if err := c.WriteMessage(websocket.TextMessage, []byte(good+strings.Repeat(" ", 512-len(good)))); err != nil {
			t.Fatal(err)
		}
		wsRead(t, c, "pong")
	})
}

func repeatFrame(s string, n int) []string {
	out := make([]string, n)
	for i := range out {
		out[i] = s
	}
	return out
}

func TestPlaza04SlidingMessageWindow(t *testing.T) {
	var w messageWindow
	start := time.Unix(0, 900e6)
	for i := 0; i < 20; i++ {
		if !w.accept(start, 20) {
			t.Fatal("early rejection")
		}
	}
	if w.accept(start.Add(999*time.Millisecond), 20) || !w.accept(start.Add(time.Second), 20) {
		t.Fatal("incorrect sliding second")
	}
}
