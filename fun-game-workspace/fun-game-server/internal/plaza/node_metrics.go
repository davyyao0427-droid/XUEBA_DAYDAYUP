package plaza

import (
	"log/slog"
	"sync/atomic"
	"time"

	"github.com/prometheus/client_golang/prometheus"
)

type messageMeter struct {
	total    atomic.Uint64
	previous uint64 // sampled by the serving loop
	rate     prometheus.Gauge
}

type nodeMetrics struct {
	ticks          prometheus.Histogram
	kicks          *prometheus.CounterVec
	received, sent messageMeter
	sampled        time.Time
	log            *slog.Logger
}

func newNodeMetrics() *nodeMetrics {
	meter := func(direction string) messageMeter {
		return messageMeter{rate: prometheus.NewGauge(prometheus.GaugeOpts{Name: "fp_plaza_messages_" + direction + "_per_second", Help: "Messages per second over the last sampling interval."})}
	}
	return &nodeMetrics{
		ticks:    prometheus.NewHistogram(prometheus.HistogramOpts{Name: "fp_plaza_tick_duration_seconds", Help: "Room tick duration, including checks and outgoing enqueues.", Buckets: []float64{0.0001, 0.00025, 0.0005, 0.001, 0.002, 0.005, 0.01, 0.05, 0.1}}),
		kicks:    prometheus.NewCounterVec(prometheus.CounterOpts{Name: "fp_plaza_kicks_total", Help: "Terminal kick messages written, by protocol reason."}, []string{"reason"}),
		received: meter("received"), sent: meter("sent"), sampled: time.Now(), log: slog.Default(),
	}
}

func (m *nodeMetrics) sample(at time.Time) {
	interval := at.Sub(m.sampled).Seconds()
	if interval <= 0 {
		return
	}
	for _, v := range []*messageMeter{&m.received, &m.sent} {
		total := v.total.Load()
		v.rate.Set(float64(total-v.previous) / interval)
		v.previous = total
	}
	m.sampled = at
}

func (m *nodeMetrics) register(reg *prometheus.Registry, usage *usageReporter) {
	reg.MustRegister(m.ticks, m.kicks, m.received.rate, m.sent.rate)
	for direction, meter := range map[string]*messageMeter{"received": &m.received, "sent": &m.sent} {
		reg.MustRegister(prometheus.NewCounterFunc(prometheus.CounterOpts{Name: "fp_plaza_messages_" + direction + "_total", Help: "Cumulative WebSocket message count."}, func() float64 { return float64(meter.total.Load()) }))
	}
	reg.MustRegister(prometheus.NewCounterFunc(prometheus.CounterOpts{Name: "fp_plaza_usage_failures_total", Help: "Failed usage HTTP requests, including retries."}, func() float64 {
		if usage == nil {
			return 0
		}
		return float64(usage.failures.Load())
	}))
}
