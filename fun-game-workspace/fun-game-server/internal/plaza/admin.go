package plaza

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"

	"xueba.local/server/internal/platform/httpsrv"
)

// The node has its own metrics registry so multiple nodes can share a process in tests.
func adminHandler(rooms *Rooms, token string, ready func() bool, drain func()) http.Handler {
	metrics := prometheus.NewRegistry()
	rooms.metrics.register(metrics, rooms.usage)
	metrics.MustRegister(prometheus.NewGaugeFunc(prometheus.GaugeOpts{
		Name: "fp_plaza_players", Help: "Connected players on this node.",
	}, func() float64 {
		players, _ := rooms.Counts()
		return float64(players)
	}))
	metrics.MustRegister(prometheus.NewGaugeFunc(prometheus.GaugeOpts{
		Name: "fp_plaza_rooms", Help: "Rooms on this node, including rooms with only reservations.",
	}, func() float64 {
		_, count := rooms.Counts()
		return float64(count)
	}))
	reservations := prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "fp_plaza_reservations_total", Help: "Seat allocations by outcome.",
	}, []string{"result"})
	metrics.MustRegister(reservations)

	mux := http.NewServeMux()
	mux.Handle("GET /metrics", promhttp.HandlerFor(metrics, promhttp.HandlerOpts{}))
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		io.WriteString(w, `{"ok":true}`)
	})
	mux.HandleFunc("GET /readyz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if !ready() {
			w.WriteHeader(http.StatusServiceUnavailable)
			io.WriteString(w, `{"ok":false}`)
			return
		}
		io.WriteString(w, `{"ok":true}`)
	})
	mux.HandleFunc("POST /internal/plaza/drain", func(w http.ResponseWriter, r *http.Request) {
		drain()
		w.WriteHeader(http.StatusAccepted)
	})
	mux.HandleFunc("POST /internal/plaza/reserve", func(w http.ResponseWriter, r *http.Request) {
		var req ReserveRequest
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10))
		dec.DisallowUnknownFields()
		if dec.Decode(&req) != nil || dec.Decode(new(any)) != io.EOF || !validReservationRequest(req) {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		seat, err := rooms.Reserve(req)
		if errors.Is(err, errNoSeat) {
			reservations.WithLabelValues("rejected").Inc()
			w.WriteHeader(http.StatusConflict)
			return
		}
		if err != nil {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		reservations.WithLabelValues("accepted").Inc()
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(seat)
	})
	mux.HandleFunc("DELETE /internal/plaza/sessions/{id}", func(w http.ResponseWriter, r *http.Request) {
		sessionID := r.PathValue("id")
		if !validID(sessionID) {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		// The caller may retry a removal after the connection has already left.
		rooms.Remove(sessionID)
		w.WriteHeader(http.StatusNoContent)
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if token == "" || subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Internal-Token")), []byte(token)) != 1 {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		mux.ServeHTTP(w, r)
	})
}

func validReservationRequest(req ReserveRequest) bool {
	if !validID(req.SessionID) || req.UserID <= 0 || req.SpeciesNo <= 0 || req.Level <= 0 ||
		(req.PreferRoomID != "" && !validID(req.PreferRoomID)) {
		return false
	}
	if req.MaxStayMs == 0 {
		return req.StayReason == ""
	}
	return req.MaxStayMs > 0 && (req.StayReason == string(httpsrv.CodeFunTimeUsedUp) || req.StayReason == string(httpsrv.CodeOutOfWindow))
}
