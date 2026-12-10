// Package httpsrv 统一的 HTTP 服务外壳：健康检查、指标、中间件链。
package httpsrv

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"github.com/redis/go-redis/v9"
)

type Server struct {
	Name string
	Mux  *http.ServeMux

	pg  *pgxpool.Pool
	rdb *redis.Client

	reqTotal *prometheus.CounterVec
	reqDur   *prometheus.HistogramVec
}

func New(name string) *Server {
	s := &Server{Name: name, Mux: http.NewServeMux()}

	metricSubsystem := strings.ReplaceAll(name, "-", "_")
	s.reqTotal = prometheus.NewCounterVec(prometheus.CounterOpts{
		Namespace: "fp", Subsystem: metricSubsystem, Name: "http_requests_total",
		Help: "HTTP 请求数",
	}, []string{"route", "method", "code"})
	s.reqDur = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Namespace: "fp", Subsystem: metricSubsystem, Name: "http_request_duration_seconds",
		Help: "HTTP 请求耗时", Buckets: []float64{.005, .01, .025, .05, .1, .25, .5, 1, 2.5},
	}, []string{"route"})
	prometheus.MustRegister(s.reqTotal, s.reqDur)

	s.Mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"ok":true}`))
	})
	s.Mux.Handle("GET /metrics", promhttp.Handler())
	s.Mux.HandleFunc("GET /readyz", s.readyz)
	return s
}

// WithDeps 注册就绪检查依赖。
func (s *Server) WithDeps(pg *pgxpool.Pool, rdb *redis.Client) *Server {
	s.pg, s.rdb = pg, rdb
	return s
}

func (s *Server) readyz(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	fail := ""
	if s.pg != nil {
		if err := s.pg.Ping(ctx); err != nil {
			fail = "postgres"
		}
	}
	if fail == "" && s.rdb != nil {
		if err := s.rdb.Ping(ctx).Err(); err != nil {
			fail = "redis"
		}
	}
	w.Header().Set("Content-Type", "application/json")
	if fail != "" {
		w.WriteHeader(http.StatusServiceUnavailable)
		w.Write([]byte(`{"ok":false,"dep":"` + fail + `"}`))
		return
	}
	w.Write([]byte(`{"ok":true}`))
}

// Handler 返回带中间件的最终 handler。
func (s *Server) Handler() http.Handler {
	return s.trace(s.metrics(s.Mux))
}

func (s *Server) trace(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { next.ServeHTTP(w, withTrace(w, r)) })
}

func serveSafely(w *statusRecorder, r *http.Request, next http.Handler) {
	defer func() {
		if v := recover(); v != nil {
			if v == http.ErrAbortHandler {
				panic(http.ErrAbortHandler)
			}
			if w.committed {
				// A partial response cannot be replaced with a JSON error.
				logError(r.Context(), CodeInternal, http.StatusInternalServerError)
				panic(http.ErrAbortHandler)
			}
			WriteError(w, r, CodeInternal)
		}
	}()
	next.ServeHTTP(w, r)
}

func (s *Server) metrics(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w, code: 200}
		serveSafely(rec, r, next)
		if r.URL.Path == "/metrics" {
			return
		}
		route := r.Pattern
		switch {
		case rec.code/100 == 3:
			// ServeMux can put the concrete target path in Pattern on redirects.
			route = "redirect"
		case route == "":
			route = "unmatched"
		}
		method := r.Method
		switch method {
		case http.MethodGet, http.MethodHead, http.MethodPost, http.MethodPut, http.MethodDelete,
			http.MethodConnect, http.MethodOptions, http.MethodTrace, http.MethodPatch:
		default:
			method = "OTHER"
		}
		s.reqTotal.WithLabelValues(route, method, http.StatusText(rec.code)).Inc()
		s.reqDur.WithLabelValues(route).Observe(time.Since(start).Seconds())
	})
}

type statusRecorder struct {
	http.ResponseWriter
	code      int
	committed bool
}

// Preserve the route-specific body read deadline through the metrics wrapper.
func (r *statusRecorder) SetReadDeadline(deadline time.Time) error {
	return http.NewResponseController(r.ResponseWriter).SetReadDeadline(deadline)
}

func (r *statusRecorder) WriteHeader(c int) {
	if !r.committed && (c >= 200 || c == http.StatusSwitchingProtocols) {
		r.code = c
		r.committed = true
	}
	r.ResponseWriter.WriteHeader(c)
}

func (r *statusRecorder) Write(p []byte) (int, error) {
	r.committed = true
	return r.ResponseWriter.Write(p)
}
