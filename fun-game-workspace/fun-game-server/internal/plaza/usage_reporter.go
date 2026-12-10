package plaza

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"sync"
	"sync/atomic"
	"time"
)

const (
	usageTimeout      = 3 * time.Second
	finalUsageRetries = 5
	firstUsageBackoff = 50 * time.Millisecond
)

// Each admitted session has a single writer. Outstanding requests or retries
// never hold a room lock, and a final report cannot overtake a periodic report.
type usageReporter struct {
	endpoint, token string
	client          *http.Client
	ctx             context.Context
	cancel          context.CancelFunc
	active          sync.WaitGroup
	failures        atomic.Uint64
}

func newUsageReporter(base, token string) (*usageReporter, error) {
	u, err := url.Parse(base)
	if err != nil || !validEndpoint(base, "http", "https") || u.RawQuery != "" || u.ForceQuery {
		return nil, errors.New("invalid PLAZA_PROFILE_API_URL")
	}
	ctx, cancel := context.WithCancel(context.Background())
	return &usageReporter{
		endpoint: u.JoinPath("internal/plaza/usage").String(), token: token, ctx: ctx, cancel: cancel,
		client: &http.Client{Timeout: usageTimeout, CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		}},
	}, nil
}

type usageSession struct {
	ended chan time.Time
}

func (r *usageReporter) start(sid string, uid int64, joined time.Time, interval time.Duration) *usageSession {
	if r == nil {
		return nil
	}
	s := &usageSession{ended: make(chan time.Time, 1)}
	ticker := time.NewTicker(interval)
	r.active.Add(1)
	go func() {
		defer r.active.Done()
		defer ticker.Stop()
		r.runSession(s, sid, uid, joined, ticker.C)
	}()
	return s
}

// Rooms ends each admission once. The buffered channel lets the room move on
// immediately even while its previous report is in flight.
func (s *usageSession) end(at time.Time) {
	if s != nil {
		s.ended <- at
	}
}

func (r *usageReporter) runSession(s *usageSession, sid string, uid int64, joined time.Time, ticks <-chan time.Time) {
	for {
		select {
		case <-r.ctx.Done():
			return
		case end := <-s.ended:
			r.sendFinal(sid, uid, joined, end)
			return
		case at := <-ticks:
			// A slow previous request may have outlived the session.
			select {
			case end := <-s.ended:
				r.sendFinal(sid, uid, joined, end)
				return
			default:
			}
			r.send(sid, uid, at.Sub(joined).Milliseconds(), false)
		}
	}
}

func (r *usageReporter) sendFinal(sid string, uid int64, joined, end time.Time) {
	elapsed := end.Sub(joined).Milliseconds()
	for attempt := 0; attempt <= finalUsageRetries; attempt++ {
		if attempt > 0 {
			delay := time.NewTimer(firstUsageBackoff << (attempt - 1))
			select {
			case <-r.ctx.Done():
				delay.Stop()
				return
			case <-delay.C:
			}
		}
		if r.send(sid, uid, elapsed, true) {
			return
		}
	}
}

func (r *usageReporter) send(sid string, uid, elapsed int64, ended bool) bool {
	raw, _ := json.Marshal(usageReport{SessionID: sid, UserID: uid, ElapsedMS: &elapsed, Ended: &ended})
	req, err := http.NewRequestWithContext(r.ctx, http.MethodPost, r.endpoint, bytes.NewReader(raw))
	if err == nil {
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Internal-Token", r.token)
		resp, err := r.client.Do(req)
		if err == nil {
			resp.Body.Close()
			if resp.StatusCode >= 200 && resp.StatusCode < 300 {
				return true
			}
		}
	}
	r.failures.Add(1)
	return false
}

// Call after all admissions have ended. A node draining under a hard deadline
// cancels retry timers and in-flight HTTP requests when that deadline expires.
func (r *usageReporter) closeBy(deadline time.Time) {
	if !deadline.IsZero() {
		timer := time.AfterFunc(time.Until(deadline), r.cancel)
		defer timer.Stop()
	}
	r.active.Wait()
	r.cancel()
	r.client.CloseIdleConnections()
}
func (r *usageReporter) close() { r.closeBy(time.Time{}) }
