package plaza

import (
	"encoding/json"
	"net/http"
	"slices"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

const (
	helloTimeout     = 5 * time.Second
	writeTimeout     = 5 * time.Second
	queueSize        = 32
	maxUplinkBytes   = 512
	maxDownlinkBytes = 8 << 10
)

var plazaUpgrade = websocket.Upgrader{
	HandshakeTimeout: helloTimeout,
	// The Web preview and advertised node can have different origins. Admission
	// uses only a one-use token in hello, never cookies or HTTP credentials.
	CheckOrigin: func(*http.Request) bool { return true },
}

type websocketHandler struct {
	rooms  *Rooms
	mu     sync.Mutex
	closed bool
	peers  map[*socketPeer]struct{}
	active sync.WaitGroup
}

func newWebsocketHandler(rooms *Rooms) *websocketHandler {
	return &websocketHandler{rooms: rooms, peers: make(map[*socketPeer]struct{})}
}

func (h *websocketHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	conn, err := plazaUpgrade.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	p := &socketPeer{
		metrics: h.rooms.metrics,
		conn:    conn,
		wake:    make(chan struct{}, 1),
		stop:    make(chan struct{}),
		written: make(chan struct{}),
	}
	h.mu.Lock()
	if h.closed {
		h.mu.Unlock()
		conn.Close()
		return
	}
	h.peers[p] = struct{}{}
	h.active.Add(1)
	h.mu.Unlock()
	go p.writeLoop()
	defer func() {
		p.mu.Lock()
		if !p.terminal {
			p.close()
		}
		p.mu.Unlock()
		<-p.written
		h.mu.Lock()
		delete(h.peers, p)
		h.mu.Unlock()
		h.active.Done()
	}()

	conn.SetReadDeadline(time.Now().Add(helloTimeout))
	raw, err := p.frame()
	if err != nil {
		return
	}
	var hello struct {
		Type    string `json:"t"`
		Version int    `json:"v"`
		Token   string `json:"token"`
	}
	if json.Unmarshal(raw, &hello) != nil || hello.Type != "hello" {
		return
	}
	if hello.Version != 1 {
		p.kickAndWait("BAD_MESSAGE")
		return
	}
	session, err := h.rooms.Connect(hello.Token, p)
	if err != nil {
		p.kickAndWait("TOKEN_INVALID")
		return
	}
	defer session.Leave()
	conn.SetReadDeadline(time.Time{})
	p.readSession(session)
}

// Close stops hijacked connections too, including sockets still waiting for hello.
func (h *websocketHandler) Close() {
	h.mu.Lock()
	h.closed = true
	for p := range h.peers {
		p.close()
		_ = p.conn.Close()
	}
	h.mu.Unlock()
	h.active.Wait()
}

type socketMessage struct {
	payload  any
	terminal bool
}

type socketPeer struct {
	metrics  *nodeMetrics
	conn     *websocket.Conn
	mu       sync.Mutex
	queue    []socketMessage
	terminal bool
	wake     chan struct{}
	stop     chan struct{}
	written  chan struct{}
	once     sync.Once
}

func (p *socketPeer) Send(payload any) { p.enqueue(socketMessage{payload: payload}) }

type kickEvent struct {
	Type   string `json:"t"`
	Reason string `json:"r"`
}

func (p *socketPeer) Kick(reason string) {
	p.enqueue(socketMessage{payload: kickEvent{"kick", reason}, terminal: true})
}

func (p *socketPeer) kickAndWait(reason string) {
	p.Kick(reason)
	<-p.written
}

func (p *socketPeer) enqueue(msg socketMessage) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.terminal {
		return
	}
	// Reclaim snapshots before sacrificing a connection. Membership events
	// remain in order, even when a seat is vacated and reused.
	if len(p.queue) == queueSize || msg.terminal {
		p.queue = slices.DeleteFunc(p.queue, func(m socketMessage) bool {
			_, snap := m.payload.(roomSnapshot)
			return snap
		})
	}
	if len(p.queue) == queueSize {
		if _, snap := msg.payload.(roomSnapshot); !snap {
			// Every slot holds a reliable event. The peer can no longer
			// receive a consistent roster within the bounded queue.
			p.close()
		}
		return
	}
	p.terminal = msg.terminal
	p.queue = append(p.queue, msg)
	select {
	case p.wake <- struct{}{}:
	default:
	}
}

func (p *socketPeer) close() {
	p.once.Do(func() { close(p.stop) })
}

func (p *socketPeer) writeLoop() {
	defer close(p.written)
	defer p.conn.Close()
	for {
		select {
		case <-p.stop:
			return
		default:
		}
		p.mu.Lock()
		if len(p.queue) == 0 {
			p.mu.Unlock()
			select {
			case <-p.stop:
				return
			case <-p.wake:
			}
			continue
		}
		msg := p.queue[0]
		p.queue[0] = socketMessage{}
		p.queue = p.queue[1:]
		p.mu.Unlock()
		raw, err := json.Marshal(msg.payload)
		if err != nil || len(raw) > maxDownlinkBytes {
			return
		}
		p.conn.SetWriteDeadline(time.Now().Add(writeTimeout))
		if err := p.conn.WriteMessage(websocket.TextMessage, raw); err != nil {
			return
		}
		p.metrics.sent.total.Add(1)
		if msg.terminal {
			reason := msg.payload.(kickEvent).Reason
			p.metrics.kicks.WithLabelValues(reason).Inc()
			p.metrics.log.Info("plaza kick", "reason", reason)
			_ = p.conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseNormalClosure, ""), time.Now().Add(writeTimeout))
			return
		}
	}
}
