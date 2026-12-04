package httpsrv

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"strings"

	"xueba.local/server/internal/platform/id"
)

const requestIDHeader = "X-Request-Id"

var validRequestID = regexp.MustCompile(`^[a-zA-Z0-9._-]{1,64}$`)

// EmptyRequest accepts an empty body or a single empty JSON object.
func EmptyRequest(w http.ResponseWriter, r *http.Request) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10))
	dec.DisallowUnknownFields()
	var empty *struct{}
	err := dec.Decode(&empty)
	return err == io.EOF || (err == nil && empty != nil && dec.Decode(new(any)) == io.EOF)
}

// IdempotencyKey reads the client's opaque retry key (K07). A missing, blank
// or repeated header cannot identify one operation. Callers own the business key.
func IdempotencyKey(r *http.Request) string {
	values := r.Header.Values("Idempotency-Key")
	if len(values) != 1 {
		return ""
	}
	return strings.Trim(values[0], " \t")
}

func withTrace(w http.ResponseWriter, r *http.Request) *http.Request {
	requestID := incomingRequestID(r)
	if requestID == "" {
		var err error
		requestID, err = id.New()
		if err != nil {
			// Do not run an untraceable request if the entropy source fails.
			panic(http.ErrAbortHandler)
		}
	}
	w.Header().Set(requestIDHeader, requestID)
	return r.WithContext(context.WithValue(r.Context(), traceKey{}, requestID))
}

func incomingRequestID(r *http.Request) string {
	values := r.Header.Values(requestIDHeader)
	if len(values) != 1 || !validRequestID.MatchString(values[0]) {
		return ""
	}
	candidate := values[0]
	// A client can inadvertently copy its session into the correlation header.
	auth := r.Header.Get("Authorization")
	_, bearer, _ := strings.Cut(auth, " ")
	if candidate == auth || candidate == strings.TrimSpace(bearer) || candidate == r.Header.Get("X-Internal-Token") {
		return ""
	}
	for _, cookie := range r.Cookies() {
		if candidate == cookie.Value {
			return ""
		}
	}
	return candidate
}

type traceKey struct{}

func TraceID(ctx context.Context) string {
	v, _ := ctx.Value(traceKey{}).(string)
	return v
}
