package httpsrv

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/prometheus/client_golang/prometheus"
)

func TestProfileAPIMetrics(t *testing.T) {
	server := New("profile-api")
	t.Cleanup(func() {
		prometheus.Unregister(server.reqTotal)
		prometheus.Unregister(server.reqDur)
	})

	health := httptest.NewRecorder()
	server.Handler().ServeHTTP(health, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if health.Code != http.StatusOK {
		t.Fatalf("GET /healthz returned %d", health.Code)
	}

	metrics := httptest.NewRecorder()
	server.Handler().ServeHTTP(metrics, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	if metrics.Code != http.StatusOK {
		t.Fatalf("GET /metrics returned %d", metrics.Code)
	}
	for _, name := range []string{"fp_profile_api_http_requests_total", "fp_profile_api_http_request_duration_seconds_count"} {
		if !strings.Contains(metrics.Body.String(), name+"{") {
			t.Errorf("missing exposed metric %s", name)
		}
	}
}

func Test01MetricsExcludeRawRequestData(t *testing.T) {
	s := New("test-01-labels")
	t.Cleanup(func() {
		prometheus.Unregister(s.reqTotal)
		prometheus.Unregister(s.reqDur)
	})
	s.Mux.HandleFunc("GET /records/{id}/", func(http.ResponseWriter, *http.Request) {})
	serve := func(method, path string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		s.Handler().ServeHTTP(w, httptest.NewRequest(method, path, nil))
		return w
	}
	for _, tc := range []struct {
		method, path string
		statusClass  int
	}{
		{"GET", "/healthz", 2},
		{"GET", "/records/session-secret/?answer=answer-secret", 2},
		{"GET", "/records/redirect-secret", 3},
		{"method-secret", "/missing/token-secret", 4},
	} {
		if got := serve(tc.method, tc.path).Code; got/100 != tc.statusClass {
			t.Fatalf("%s %s: got %d, want %dxx", tc.method, tc.path, got, tc.statusClass)
		}
	}
	data := serve("GET", "/metrics").Body.String()
	if strings.Contains(data, "-secret") {
		t.Fatal("metrics include raw request data")
	}
	for _, labels := range []string{
		`method="GET",route="GET /healthz"`,
		`method="GET",route="GET /records/{id}/"`,
		`method="GET",route="redirect"`,
		`method="OTHER",route="unmatched"`,
	} {
		if !strings.Contains(data, labels) {
			t.Errorf("missing metric labels %s", labels)
		}
	}
}
