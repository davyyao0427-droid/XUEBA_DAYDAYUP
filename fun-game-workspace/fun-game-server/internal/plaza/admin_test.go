package plaza

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"xueba.local/server/internal/content"
)

func TestPlaza03AdminRoutes(t *testing.T) {
	cfg := content.PlazaConfig{Capacity: 1, ReserveSeconds: 30, MaxRoomsPerNode: 1}
	rooms := NewRooms(func() content.PlazaConfig { return cfg }, time.Now)
	defer rooms.Close()
	ready := false
	handler := adminHandler(rooms, allocatorTestToken, func() bool { return ready }, newNodeDrain(rooms).start)
	request := func(method, path, token string, body []byte, want int) []byte {
		t.Helper()
		req := httptest.NewRequest(method, path, bytes.NewReader(body))
		req.Header.Set("X-Internal-Token", token)
		reply := httptest.NewRecorder()
		handler.ServeHTTP(reply, req)
		if reply.Code != want {
			t.Fatalf("%s expected %d, got %d", method, want, reply.Code)
		}
		return reply.Body.Bytes()
	}

	const reserve = "/internal/plaza/reserve"
	const remove = "/internal/plaza/sessions/"
	id := fmt.Sprintf("%032x", 1)
	for _, tc := range []struct{ method, path string }{
		{"GET", "/healthz"}, {"GET", "/readyz"}, {"GET", "/metrics"},
		{"POST", "/internal/plaza/drain"}, {"POST", reserve}, {"DELETE", remove + id},
	} {
		for _, token := range []string{"", "incorrect"} {
			request(tc.method, tc.path, token, nil, http.StatusUnauthorized)
		}
	}
	request("GET", "/healthz", allocatorTestToken, nil, http.StatusOK)
	request("GET", "/readyz", allocatorTestToken, nil, http.StatusServiceUnavailable)
	ready = true
	request("GET", "/readyz", allocatorTestToken, nil, http.StatusOK)
	request("DELETE", remove+"invalid", allocatorTestToken, nil, http.StatusBadRequest)
	for _, invalid := range []string{`{}`, `null`, `{"unknown":1}`, strings.Repeat(" ", 4096) + "{}"} {
		request("POST", reserve, allocatorTestToken, []byte(invalid), http.StatusBadRequest)
	}

	input := ReserveRequest{SessionID: id, UserID: 10, SpeciesNo: 3, Level: 1, MaxStayMs: 1000, StayReason: "OUT_OF_WINDOW"}
	encode := func(in ReserveRequest) []byte {
		data, err := json.Marshal(in)
		if err != nil {
			t.Fatal(err)
		}
		return data
	}
	request("POST", reserve, allocatorTestToken, append(encode(input), []byte(" {}")...), http.StatusBadRequest)
	bad := input
	bad.StayReason = "unrecognized"
	request("POST", reserve, allocatorTestToken, encode(bad), http.StatusBadRequest)
	var seat Reservation
	if err := json.Unmarshal(request("POST", reserve, allocatorTestToken, encode(input), http.StatusOK), &seat); err != nil {
		t.Fatal(err)
	}
	if !validID(seat.RoomID) || !validID(seat.Token) || seat.Slot != 0 || !seat.ExpiresAt.After(time.Now()) {
		t.Fatal("allocation did not return a valid seat")
	}
	next := input
	next.SessionID = fmt.Sprintf("%032x", 2)
	request("POST", reserve, allocatorTestToken, encode(next), http.StatusConflict)
	body := string(request("GET", "/metrics", allocatorTestToken, nil, http.StatusOK))
	for _, metric := range []string{"fp_plaza_players 0", "fp_plaza_rooms 1", `fp_plaza_reservations_total{result="accepted"} 1`, `fp_plaza_reservations_total{result="rejected"} 1`} {
		if !strings.Contains(body, metric) {
			t.Errorf("missing metric %s", metric)
		}
	}
	request("DELETE", remove+id, allocatorTestToken, nil, http.StatusNoContent)
	request("DELETE", remove+id, allocatorTestToken, nil, http.StatusNoContent)
	request("POST", reserve, allocatorTestToken, encode(next), http.StatusOK)
}
