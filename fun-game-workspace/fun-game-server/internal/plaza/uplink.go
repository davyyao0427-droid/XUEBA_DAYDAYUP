package plaza

import (
	"encoding/json"
	"errors"
	"io"
	"time"

	"github.com/gorilla/websocket"
)

const (
	messagesPerSecond = 20
	movesPerSecond    = 10
	maxParseFailures  = 3
)

// Read only the allowed prefix. Gorilla's SetReadLimit sends a WebSocket
// close before the application can deliver the protocol's BAD_MESSAGE event.
func (p *socketPeer) frame() ([]byte, error) {
	kind, reader, err := p.conn.NextReader()
	if err != nil {
		return nil, err
	}
	p.metrics.received.total.Add(1)
	if kind == websocket.TextMessage {
		raw, err := io.ReadAll(io.LimitReader(reader, maxUplinkBytes+1))
		if err != nil {
			return nil, err
		}
		if len(raw) <= maxUplinkBytes {
			return raw, nil
		}
	}
	p.kickAndWait("BAD_MESSAGE")
	return nil, errors.New("invalid plaza frame")
}

type messageWindow []time.Time

func (w *messageWindow) accept(at time.Time, limit int) bool {
	cutoff := at.Add(-time.Second)
	for len(*w) > 0 && !(*w)[0].After(cutoff) {
		*w = (*w)[1:]
	}
	if len(*w) >= limit {
		return false
	}
	*w = append(*w, at)
	return true
}

func (p *socketPeer) readSession(s *roomSession) {
	all := messageWindow{s.rooms.now()} // hello
	var moves messageWindow
	failures := 0
	for {
		raw, err := p.frame()
		if err != nil {
			return
		}
		now := s.rooms.now()
		if !all.accept(now, messagesPerSecond) {
			break
		}
		s.Touch()
		var in struct {
			Type       string `json:"t"`
			X, Z, D, M *int
			C          *int64 `json:"c"`
		}
		if json.Unmarshal(raw, &in) != nil {
			failures++
			if failures >= maxParseFailures {
				break
			}
			continue
		}
		switch in.Type {
		case "move":
			if in.X != nil && in.Z != nil && in.D != nil && *in.D >= 0 && *in.D <= 7 && in.M != nil && (*in.M == 0 || *in.M == 1) && moves.accept(now, movesPerSecond) {
				s.Move(*in.X, *in.Z, *in.D, *in.M)
				continue
			}
		case "leave":
			return
		case "ping":
			if in.C != nil {
				p.Send(struct {
					Type string `json:"t"`
					C    int64  `json:"c"`
				}{"pong", *in.C})
				continue
			}
		}
		break
	}
	p.kickAndWait("BAD_MESSAGE")
}
