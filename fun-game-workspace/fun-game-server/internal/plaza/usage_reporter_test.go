package plaza

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestPlaza04UsageCumulativeAndFinalRetries(t *testing.T) {
	type receipt struct {
		elapsed int64
		ended   bool
		at      time.Time
	}
	const token = "local-plaza04-usage-fixture"
	const sid = "00000000000000000000000000000004"
	for _, successAttempt := range []int{3, 0} {
		name := "recovers"
		if successAttempt == 0 {
			name = "exhausted"
		}
		t.Run(name, func(t *testing.T) {
			arrivals := make(chan receipt, 12)
			final := 0
			api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var in usageReport
				if r.Method != "POST" || r.URL.Path != "/internal/plaza/usage" || r.Header.Get("X-Internal-Token") != token ||
					json.NewDecoder(r.Body).Decode(&in) != nil || in.SessionID != sid || in.UserID != 104 || in.Ended == nil || in.ElapsedMS == nil {
					t.Error("bad report path, credential or fields")
					w.WriteHeader(400)
					return
				}
				arrivals <- receipt{*in.ElapsedMS, *in.Ended, time.Now()}
				if *in.Ended {
					final++
					if final == successAttempt {
						w.WriteHeader(204)
						return
					}
				}
				w.WriteHeader(503)
			}))
			defer api.Close()
			r, err := newUsageReporter(api.URL, token)
			if err != nil {
				t.Fatal(err)
			}
			next := func(ms int64, ended bool) time.Time {
				t.Helper()
				select {
				case got := <-arrivals:
					if got.elapsed != ms || got.ended != ended {
						t.Fatalf("received %d/%t want %d/%t", got.elapsed, got.ended, ms, ended)
					}
					return got.at
				case <-time.After(2 * time.Second):
					t.Fatal("timed out waiting for report")
					return time.Time{}
				}
			}
			joined := time.Unix(1000, 0)
			s := &usageSession{ended: make(chan time.Time, 1)}
			ticks := make(chan time.Time, 2)
			done := make(chan struct{})
			go func() { defer close(done); r.runSession(s, sid, 104, joined, ticks) }()
			ticks <- joined.Add(time.Minute)
			next(60000, false)
			ticks <- joined.Add(2 * time.Minute)
			next(120000, false)
			s.end(joined.Add(150 * time.Second))
			last := next(150000, true)
			attempts := successAttempt
			if attempts == 0 {
				attempts = 1 + finalUsageRetries
			}
			for i := 1; i < attempts; i++ {
				at := next(150000, true)
				if at.Sub(last) < firstUsageBackoff<<(i-1) {
					t.Fatalf("retry %d arrived early: %v", i, at.Sub(last))
				}
				last = at
			}
			select {
			case <-done:
			case <-time.After(3 * time.Second):
				t.Fatal("session reporter did not exit")
			}
			r.close()
			wantFailed := 2 + attempts
			if successAttempt > 0 {
				wantFailed--
			}
			if len(arrivals) != 0 || r.failures.Load() != uint64(wantFailed) {
				t.Fatalf("extra requests=%d, failed attempts=%d; want 0 and %d", len(arrivals), r.failures.Load(), wantFailed)
			}
		})
	}
}

func TestPlaza04UsageTimeoutAndDrainDeadline(t *testing.T) {
	started := make(chan time.Time, 2)
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var in usageReport
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			t.Error(err)
			return
		}
		started <- time.Now()
		<-r.Context().Done()
	}))
	defer api.Close()
	r, err := newUsageReporter(api.URL, "local-test-token")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	// First call is periodic, so the final report must wait for its timeout.
	s := r.start("test04", 1, now, 10*time.Millisecond)
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("missing periodic request")
	}
	s.end(now.Add(time.Second))
	select {
	case at := <-started:
		if elapsed := at.Sub(now); elapsed < 3*time.Second || elapsed > 4*time.Second {
			t.Fatalf("periodic request timeout = %s", elapsed)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("queued final report was blocked past timeout")
	}
	r.closeBy(time.Now().Add(100 * time.Millisecond))
	if r.failures.Load() != 2 {
		t.Errorf("failed attempts=%d, want 2", r.failures.Load())
	}
}
