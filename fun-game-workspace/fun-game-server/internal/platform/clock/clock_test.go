package clock_test

import (
	"testing"
	"time"

	"xueba.local/server/internal/platform/clock"
)

func Test01AdvanceAcrossShanghaiMidnight(t *testing.T) {
	at := time.Date(2025, 12, 31, 15, 59, 0, 0, time.UTC)
	c := clock.New(func() time.Time { return at })

	start := c.Now()
	if !start.Equal(at) || start.Hour() != 23 || start.Location().String() != "Asia/Shanghai" {
		t.Fatalf("unexpected start time: %v", start)
	}
	at = at.Add(2 * time.Minute)
	settled := c.Now()
	if !settled.Equal(at) || settled.Hour() != 0 || settled.Minute() != 1 {
		t.Fatalf("unexpected settlement time: %v", settled)
	}
	if clock.Day(start.UTC()) != "2025-12-31" || clock.Day(settled.UTC()) != "2026-01-01" {
		t.Fatalf("unexpected Shanghai dates for %v and %v", start, settled)
	}
}

func Test01DefaultClockUsesServerTime(t *testing.T) {
	var c clock.Clock
	before := time.Now()
	got := c.Now()
	if got.Before(before) || got.After(time.Now()) || got.Location().String() != "Asia/Shanghai" {
		t.Fatalf("unexpected server time: %v", got)
	}
}
