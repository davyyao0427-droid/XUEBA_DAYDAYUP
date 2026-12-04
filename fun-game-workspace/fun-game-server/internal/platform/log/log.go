// Package log emits structured diagnostics. Use fixed messages and pass data in attributes.
package log

import (
	"context"
	"log/slog"
	"os"
	"strings"
	"sync/atomic"
)

var base atomic.Pointer[slog.Logger]

func Init(service, level string) {
	var lv slog.Level
	switch strings.ToLower(level) {
	case "debug":
		lv = slog.LevelDebug
	case "warn":
		lv = slog.LevelWarn
	case "error":
		lv = slog.LevelError
	default:
		lv = slog.LevelInfo
	}
	h := slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: lv})
	base.Store(slog.New(h).With("svc", service))
}

func logger(request bool) *slog.Logger {
	l := base.Load()
	if l == nil {
		l = slog.Default()
	}
	return slog.New(metadataHandler{Handler: l.Handler(), request: request})
}

// WithTrace returns a request logger. Session IDs refer only to practice records,
// never to account session credentials.
func WithTrace(_ context.Context, traceID string) *slog.Logger {
	l := logger(true)
	if traceID != "" {
		l = l.With("trace_id", traceID)
	}
	return l
}

func Info(msg string, args ...any)  { logger(false).Info(msg, args...) }
func Warn(msg string, args ...any)  { logger(false).Warn(msg, args...) }
func Error(msg string, args ...any) { logger(false).Error(msg, args...) }

// Filter before delegating to slog so the same policy covers attributes attached
// with With, individual records, and the default logger used before Init.
type metadataHandler struct {
	slog.Handler
	request bool
	grouped bool
}

func (h metadataHandler) allowed(a slog.Attr) bool {
	if h.grouped {
		return false
	}
	kind := a.Value.Kind()
	switch a.Key {
	case "trace_id", "practice_session_id", "run_id", "error_code":
		return kind == slog.KindString
	case "user_id":
		return kind == slog.KindInt64
	}
	if h.request {
		return false
	}
	switch a.Key {
	case "service", "env", "addr", "rules_version", "operation", "config_error":
		return kind == slog.KindString
	case "port", "seats", "status":
		return kind == slog.KindInt64
	}
	return false
}

func (h metadataHandler) Handle(ctx context.Context, r slog.Record) error {
	clean := slog.NewRecord(r.Time, r.Level, r.Message, r.PC)
	r.Attrs(func(a slog.Attr) bool {
		if h.allowed(a) {
			clean.AddAttrs(a)
		}
		return true
	})
	return h.Handler.Handle(ctx, clean)
}

func (h metadataHandler) WithAttrs(attrs []slog.Attr) slog.Handler {
	var clean []slog.Attr
	for _, a := range attrs {
		if h.allowed(a) {
			clean = append(clean, a)
		}
	}
	h.Handler = h.Handler.WithAttrs(clean)
	return h
}

func (h metadataHandler) WithGroup(name string) slog.Handler {
	// All allowed fields are top-level scalars. Even a group's name may contain input.
	h.grouped = h.grouped || name != ""
	return h
}
