package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/gorilla/websocket"
)

const requestTimeout = 8 * time.Second

func localURL(raw, scheme string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != scheme || u.User != nil || u.Fragment != "" {
		return false
	}
	ip := net.ParseIP(u.Hostname())
	return u.Hostname() == "localhost" || ip.IsLoopback()
}

// Pin localhost to loopback even on machines with custom name resolution.
func dialLocal(ctx context.Context, network, address string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil {
		return nil, errors.New("invalid local address")
	}
	if host == "localhost" {
		host = "127.0.0.1"
	}
	if !net.ParseIP(host).IsLoopback() {
		return nil, errors.New("loopback address required")
	}
	return (&net.Dialer{Timeout: requestTimeout}).DialContext(ctx, network, net.JoinHostPort(host, port))
}

type profileAPI struct {
	base   string
	client *http.Client
}

func newAPI(raw string, workers int) (*profileAPI, error) {
	base := strings.TrimRight(raw, "/")
	u, err := url.Parse(base)
	if !localURL(base, "http") || err != nil || u.RawQuery != "" {
		return nil, errors.New("profile URL must be a loopback HTTP address")
	}
	return &profileAPI{base, &http.Client{
		Timeout:       requestTimeout,
		Transport:     &http.Transport{DialContext: dialLocal, MaxIdleConnsPerHost: workers, IdleConnTimeout: 30 * time.Second},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}, nil
}

func (a *profileAPI) request(ctx context.Context, uid int64, path string, body, out any) error {
	method := http.MethodGet
	var data io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return err
		}
		method, data = http.MethodPost, bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, a.base+path, data)
	if err != nil {
		return errors.New("invalid profile request")
	}
	req.Header.Set("X-User-Id", strconv.FormatInt(uid, 10))
	req.Header.Set("X-Experiment-Group", "full")
	if data != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := a.client.Do(req)
	if err != nil {
		return fmt.Errorf("%s %s: local request failed", method, path)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("%s %s: HTTP %d", method, path, resp.StatusCode)
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(out); err != nil {
		return fmt.Errorf("%s %s: invalid response", method, path)
	}
	return nil
}

type starter struct {
	book                  string
	grade, card, capacity int
}

func (a *profileAPI) settings(ctx context.Context, uid int64) (starter, error) {
	var cfg struct {
		StarterCards []int
		Plaza        struct{ Capacity int }
	}
	var catalog struct {
		Textbooks []struct {
			BookID string
			Grade  int
			Open   bool
		}
	}
	if err := a.request(ctx, uid, "/api/config", nil, &cfg); err != nil {
		return starter{}, err
	}
	if len(cfg.StarterCards) == 0 || cfg.Plaza.Capacity < 1 {
		return starter{}, errors.New("profile API needs starter cards and an enabled plaza")
	}
	if err := a.request(ctx, uid, "/api/textbooks", nil, &catalog); err != nil {
		return starter{}, err
	}
	for _, b := range catalog.Textbooks {
		if b.Open && b.Grade > 0 && b.BookID != "" {
			return starter{b.BookID, b.Grade, cfg.StarterCards[0], cfg.Plaza.Capacity}, nil
		}
	}
	return starter{}, errors.New("import an open textbook before starting plaza-bots")
}

func (a *profileAPI) onboard(ctx context.Context, uid int64, s starter, index int) error {
	var initial struct{ NewUser bool }
	if err := a.request(ctx, uid, "/api/profile", nil, &initial); err != nil {
		return err
	}
	if !initial.NewUser {
		return errors.New("test identity already exists; restart to select fresh identities")
	}
	steps := []any{
		map[string]any{"role": "student", "grade": s.grade},
		map[string]string{"bookId": s.book},
		map[string]string{"trainerId": "blue", "skinId": "classic", "nickname": fmt.Sprintf("Bot%d", index+1)},
		map[string]int{"cardNo": s.card},
	}
	var receipt struct {
		Profile struct {
			OnboardingStep int
			ActiveSprite   *struct{ SpeciesNo int }
		}
	}
	for i, body := range steps {
		if err := a.request(ctx, uid, "/api/onboarding/"+strconv.Itoa(i+1), body, &receipt); err != nil {
			return err
		}
		if receipt.Profile.OnboardingStep != i+1 {
			return errors.New("unexpected onboarding progress")
		}
	}
	if receipt.Profile.ActiveSprite == nil || receipt.Profile.ActiveSprite.SpeciesNo != s.card {
		return errors.New("starter was not equipped")
	}
	return nil
}

type reservation struct {
	RoomID, WSURL, Token            string
	MapHalfSizeCm, MaxSpeedCmPerSec int
}

type welcome struct {
	R         string
	T, Room   string
	Slot, Cap int
	You       []int
	Ps        []json.RawMessage
}

func (a *profileAPI) enter(ctx context.Context, uid int64, preferred string) (*bot, error) {
	var seat reservation
	body := struct {
		Room string `json:"preferRoomId,omitempty"`
	}{preferred}
	if err := a.request(ctx, uid, "/api/plaza/join", body, &seat); err != nil {
		return nil, err
	}
	if !localURL(seat.WSURL, "ws") || seat.Token == "" || seat.RoomID == "" || seat.MapHalfSizeCm < 1 || seat.MaxSpeedCmPerSec < 1 {
		return nil, errors.New("invalid reservation or non-loopback WebSocket URL")
	}
	b := &bot{half: seat.MapHalfSizeCm, speed: seat.MaxSpeedCmPerSec, walking: make(chan struct{})}
	d := websocket.Dialer{HandshakeTimeout: requestTimeout, NetDialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
		c, err := dialLocal(ctx, network, address)
		if err != nil {
			return nil, err
		}
		b.wire = &countingConn{Conn: c}
		return b.wire, nil
	}}
	ws, _, err := d.DialContext(ctx, seat.WSURL, nil)
	if err != nil {
		return nil, errors.New("local WebSocket handshake failed")
	}
	b.ws = ws
	ws.SetReadLimit(64 << 10)
	ws.SetReadDeadline(time.Now().Add(requestTimeout))
	ws.SetWriteDeadline(time.Now().Add(requestTimeout))
	err = ws.WriteJSON(map[string]any{"t": "hello", "v": 1, "token": seat.Token})
	var w welcome
	if err == nil {
		err = ws.ReadJSON(&w)
	}
	if err == nil && w.T == "kick" {
		ws.Close()
		return nil, kickError(w.R)
	}
	if err != nil || w.T != "welcome" || w.Room != seat.RoomID || w.Cap < 1 || w.Slot < 0 || w.Slot >= w.Cap || len(w.You) != 3 || len(w.Ps) >= w.Cap {
		ws.Close()
		return nil, errors.New("invalid or missing plaza welcome")
	}
	b.room, b.slot, b.capacity, b.x, b.z = w.Room, w.Slot, w.Cap, w.You[0], w.You[1]
	b.players.Store(int64(len(w.Ps) + 1))
	ws.SetReadDeadline(time.Time{})
	return b, nil
}
