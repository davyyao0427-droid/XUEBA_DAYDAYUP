package plaza

import (
	"maps"
	"math"
	"slices"
	"time"

	"xueba.local/server/internal/content"
)

type moveReport struct {
	x, z, d, m int
	at         time.Time
}

type roomSnapshot struct {
	Type    string   `json:"t"`
	Number  uint64   `json:"n"`
	Full    int      `json:"f"`
	Players [][5]int `json:"ps"`
}

func (s *roomSession) Move(x, z, d, m int) {
	s.receive(&moveReport{x: x, z: z, d: d, m: m})
}

// Touch records traffic independently of activity. A heartbeat never resets
// the idle deadline, even if the connection remains healthy for hours.
func (s *roomSession) Touch() { s.receive(nil) }

func (s *roomSession) receive(move *moveReport) {
	b := s.booking
	at := s.rooms.now()
	b.room.apply(func(players map[int]*participant) {
		p := players[b.seat.Slot]
		if p == nil || p.profile.SessionID != b.request.SessionID || p.closing {
			return
		}
		if p.exceededStay(at) || p.silent(at) {
			return
		}
		// A queued move from just before the idle deadline may extend it.
		// The tick evaluates each report against its own arrival time.
		if len(p.pending) == 0 && p.idle(at, s.rooms.config().IdleKickSeconds) {
			return
		}
		p.lastPacket = at
		if move != nil {
			move.at = at
			p.pending = append(p.pending, *move)
		}
	})
}

func (p *participant) exceededStay(at time.Time) bool {
	if p.profile.MaxStayMs > 0 && at.Sub(p.entered).Milliseconds() >= p.profile.MaxStayMs {
		p.closing = true
		p.peer.Kick(p.profile.StayReason)
		return true
	}
	return false
}

func (p *participant) silent(at time.Time) bool {
	if at.Sub(p.lastPacket) < 15*time.Second {
		return false
	}
	p.closing = true
	if peer, ok := p.peer.(interface{ close() }); ok {
		peer.close()
	}
	return true
}

func (p *participant) idle(at time.Time, limit int) bool {
	if limit > 0 && int64(at.Sub(p.lastActivity)/time.Second) >= int64(limit) {
		p.closing = true
		p.peer.Kick("IDLE")
		return true
	}
	return false
}

func (r *plazaRoom) tick(players map[int]*participant, now time.Time, cfg content.PlazaConfig) {
	r.number++
	if len(players) == 0 {
		return
	}
	snap := roomSnapshot{Type: "snap", Number: r.number, Players: make([][5]int, 0, len(players))}
	if now.Sub(r.lastFull) >= 2*time.Second {
		snap.Full = 1
		r.lastFull = now
	}
	for _, slot := range slices.Sorted(maps.Keys(players)) {
		p := players[slot]
		if p.closing {
			continue
		}
		before := p.state()
		for _, report := range p.pending {
			if p.exceededStay(report.at) || p.idle(report.at, cfg.IdleKickSeconds) {
				break
			}
			p.move(report, cfg)
		}
		p.pending = p.pending[:0]
		if p.closing || p.exceededStay(now) || p.silent(now) || p.idle(now, cfg.IdleKickSeconds) {
			continue
		}
		if after := p.state(); snap.Full == 1 || after != before {
			snap.Players = append(snap.Players, after)
		}
	}
	for _, p := range players {
		if !p.closing {
			p.peer.Send(snap)
		}
	}
}

func (p *participant) state() [5]int { return [5]int{p.slot, p.x, p.z, p.d, p.m} }

type positionFix struct {
	Type string `json:"t"`
	X    int    `json:"x"`
	Z    int    `json:"z"`
}

func (p *participant) move(report moveReport, cfg content.PlazaConfig) {
	half := cfg.MapHalfSizeCm
	x := max(-half, min(half, report.x))
	z := max(-half, min(half, report.z))
	dx, dz := float64(x)-float64(p.x), float64(z)-float64(p.z)
	limit := 1.5 * float64(cfg.MaxSpeedCmPerSec) * max(0, report.at.Sub(p.lastReport).Seconds())
	if distance := math.Hypot(dx, dz); distance > limit {
		// Truncate each component towards the old position so rounding cannot
		// stretch a diagonal move beyond the distance allowance.
		scale := limit / distance
		x = p.x + int(dx*scale)
		z = p.z + int(dz*scale)
	}
	// A hot reload may shrink the arena around an existing player.
	x = max(-half, min(half, x))
	z = max(-half, min(half, z))
	if x != report.x || z != report.z {
		p.peer.Send(positionFix{Type: "fix", X: x, Z: z})
	}
	if x != p.x || z != p.z {
		p.lastActivity = report.at
	}
	p.lastReport = report.at
	p.x, p.z, p.d, p.m = x, z, report.d, report.m
}
