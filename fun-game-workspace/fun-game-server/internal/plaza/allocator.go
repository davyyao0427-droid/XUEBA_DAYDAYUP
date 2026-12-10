// profile-api uses the registry and the node's internal listener after releasing its database transaction.
package plaza

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/redis/go-redis/v9"
	"xueba.local/server/internal/content"
)

const (
	maxNodeAttempts = 3
	nodeTimeout     = 2 * time.Second
	userLocationTTL = 2 * time.Hour
)

var errNoSeat = errors.New("plaza seat unavailable")

type SeatAllocator interface {
	Reserve(context.Context, ReserveRequest, content.PlazaConfig) (Reservation, error)
	Activate(ctx context.Context, uid int64, sessionID string, seat Reservation) error
	Kick(ctx context.Context, nodeID, sessionID string) error
}

// NodeInfo is the JSON registration stored at plaza:node:{nodeId}.
type NodeInfo struct {
	NodeID   string `json:"nodeId"`
	BootID   string `json:"bootId"`
	WSURL    string `json:"wsUrl"`
	AdminURL string `json:"adminUrl"`
	Players  int    `json:"players"`
	Rooms    int    `json:"rooms"`
	Draining bool   `json:"draining"`
}

type ReserveRequest struct {
	SessionID    string `json:"sessionId"`
	UserID       int64  `json:"userId"`
	Nickname     string `json:"nickname"`
	TrainerID    string `json:"trainerId"`
	SkinID       string `json:"skinId"`
	SpeciesNo    int    `json:"speciesNo"`
	Level        int    `json:"level"`
	MaxStayMs    int64  `json:"maxStayMs"`
	StayReason   string `json:"stayReason"`
	PreferRoomID string `json:"preferRoomId,omitempty"`
	// Fixed-width decimal transaction ID, assigned while holding the account lock.
	Order string `json:"-"`
}

type Reservation struct {
	RoomID          string    `json:"roomId"`
	Slot            int       `json:"slot"`
	Token           string    `json:"token"`
	ExpiresAt       time.Time `json:"expiresAt"`
	NodeID          string    `json:"-"`
	WSURL           string    `json:"-"`
	order           string
	previousSession string
}

type userLocation struct {
	NodeID    string `json:"nodeId"`
	SessionID string `json:"sessionId"`
	Order     string `json:"order"`
}

func userKey(uid int64) string { return "plaza:user:" + strconv.FormatInt(uid, 10) }

type NodeAllocator struct {
	rdb    *redis.Client
	client *http.Client
	token  string
}

func NewNodeAllocator(rdb *redis.Client, token string) *NodeAllocator {
	return &NodeAllocator{rdb: rdb, token: token, client: &http.Client{
		Timeout:       nodeTimeout,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
}

// Reading and removing a dangling membership in one operation avoids erasing a fresh heartbeat.
const readRegisteredNode = `
local value = redis.call('GET', KEYS[1])
if not value then redis.call('SREM', KEYS[2], ARGV[1]) end
return value`

func (a *NodeAllocator) candidates(ctx context.Context, cfg content.PlazaConfig) ([]NodeInfo, error) {
	ids, err := a.rdb.SMembers(ctx, "plaza:nodes").Result()
	if err != nil || len(ids) == 0 {
		return nil, err
	}
	pipe := a.rdb.Pipeline()
	reads := make([]*redis.Cmd, len(ids))
	for i, id := range ids {
		reads[i] = pipe.Eval(ctx, readRegisteredNode, []string{"plaza:node:" + id, "plaza:nodes"}, id)
	}
	if _, err := pipe.Exec(ctx); err != nil && err != redis.Nil {
		return nil, err
	}
	var nodes []NodeInfo
	for i, row := range reads {
		value, err := row.Text()
		if err == redis.Nil {
			continue
		}
		if err != nil {
			return nil, err
		}
		var n NodeInfo
		if json.Unmarshal([]byte(value), &n) != nil || n.NodeID != ids[i] || n.Draining || n.Players < 0 || n.Rooms < 0 {
			continue
		}
		if n.Rooms >= cfg.MaxRoomsPerNode && n.Players >= cfg.MaxRoomsPerNode*cfg.Capacity {
			continue
		}
		if !validEndpoint(n.WSURL, "ws", "wss") || !validEndpoint(n.AdminURL, "http", "https") {
			continue
		}
		nodes = append(nodes, n)
	}
	sort.Slice(nodes, func(i, j int) bool {
		if nodes[i].Players == nodes[j].Players {
			return nodes[i].NodeID < nodes[j].NodeID
		}
		return nodes[i].Players > nodes[j].Players
	})
	if len(nodes) > maxNodeAttempts {
		nodes = nodes[:maxNodeAttempts]
	}
	return nodes, nil
}

func validEndpoint(raw, scheme, secureScheme string) bool {
	u, err := url.Parse(raw)
	return err == nil && u.Hostname() != "" && u.User == nil && u.Fragment == "" && (u.Scheme == scheme || u.Scheme == secureScheme)
}

func (a *NodeAllocator) Reserve(ctx context.Context, in ReserveRequest, cfg content.PlazaConfig) (Reservation, error) {
	if a.token == "" || a.rdb == nil {
		return Reservation{}, errNoSeat
	}
	var previous userLocation
	raw, err := a.rdb.Get(ctx, userKey(in.UserID)).Bytes()
	if err != nil && err != redis.Nil {
		return Reservation{}, err
	}
	if err == nil {
		if json.Unmarshal(raw, &previous) != nil || previous.Order > in.Order {
			return Reservation{}, errNoSeat
		}
		_ = a.Kick(ctx, previous.NodeID, previous.SessionID)
	}
	nodes, err := a.candidates(ctx, cfg)
	if err != nil {
		return Reservation{}, err
	}
	payload, err := json.Marshal(in)
	if err != nil {
		return Reservation{}, err
	}
	for _, n := range nodes {
		seat := Reservation{Slot: -1}
		if err := a.call(ctx, n.AdminURL, http.MethodPost, "/internal/plaza/reserve", payload, &seat); err != nil {
			continue
		}
		if !validID(seat.Token) || !validID(seat.RoomID) || seat.Slot < 0 || seat.Slot >= cfg.Capacity || !seat.ExpiresAt.After(time.Now()) {
			continue
		}
		seat.NodeID, seat.WSURL, seat.order, seat.previousSession = n.NodeID, n.WSURL, in.Order, previous.SessionID
		return seat, nil
	}
	return Reservation{}, errNoSeat
}

func validID(s string) bool {
	if len(s) != 32 {
		return false
	}
	_, err := hex.DecodeString(s)
	return err == nil
}

// A slow reservation cannot displace an admission made under a later account lock.
var activateSeat = redis.NewScript(`
local previous = redis.call('GET', KEYS[1])
if previous then
  local location = cjson.decode(previous)
  if (location.order or '') > ARGV[1] then return false end
end
redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
return previous or ''`)

func (a *NodeAllocator) Activate(ctx context.Context, uid int64, sessionID string, seat Reservation) error {
	location := userLocation{NodeID: seat.NodeID, SessionID: sessionID, Order: seat.order}
	raw, err := json.Marshal(location)
	if err != nil {
		return err
	}
	old, err := activateSeat.Run(ctx, a.rdb, []string{userKey(uid)}, seat.order, raw, int(userLocationTTL/time.Second)).Text()
	if err != nil {
		return err
	}
	if old != "" {
		var previous userLocation
		if err = json.Unmarshal([]byte(old), &previous); err != nil {
			return err
		}
		if previous.SessionID != sessionID && previous.SessionID != seat.previousSession {
			_ = a.Kick(ctx, previous.NodeID, previous.SessionID)
		}
	}
	return nil
}

func (a *NodeAllocator) Kick(ctx context.Context, nodeID, sessionID string) error {
	raw, err := a.rdb.Get(ctx, "plaza:node:"+nodeID).Bytes()
	if err != nil {
		return err
	}
	var n NodeInfo
	if json.Unmarshal(raw, &n) != nil || n.NodeID != nodeID || !validEndpoint(n.AdminURL, "http", "https") || !validID(sessionID) {
		return errNoSeat
	}
	return a.call(ctx, n.AdminURL, http.MethodDelete, "/internal/plaza/sessions/"+url.PathEscape(sessionID), nil, nil)
}

func (a *NodeAllocator) call(ctx context.Context, adminURL, method, path string, payload []byte, out *Reservation) error {
	req, err := http.NewRequestWithContext(ctx, method, strings.TrimRight(adminURL, "/")+path, bytes.NewReader(payload))
	if err != nil {
		return errNoSeat
	}
	req.Header.Set("X-Internal-Token", a.token)
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := a.client.Do(req)
	if err != nil {
		return errNoSeat
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return errNoSeat
	}
	if out != nil {
		return json.NewDecoder(http.MaxBytesReader(nil, resp.Body, 16<<10)).Decode(out)
	}
	return nil
}
