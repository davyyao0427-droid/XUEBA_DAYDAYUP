package log

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"strings"
	"testing"
)

func Test01RequestLogsOnlyContainDiagnosticIDsAndCode(t *testing.T) {
	var out bytes.Buffer
	prior := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&out, nil)))
	t.Cleanup(func() { slog.SetDefault(prior) })

	ctx := context.Background()
	logger := WithTrace(ctx, "request-01").With("user_id", int64(42), "Authorization", "Bearer bearer-secret")
	logger.Warn("请求失败",
		"error_code", "INTERNAL", "run_id", "run-01", "practice_session_id", "practice-01",
		"ps_session", "cookie-secret", "X-Internal-Token", "internal-secret", "password", "passwd-secret",
		"ticket", "ticket-secret", "answer", "learner-secret", "err", errors.New("error-secret"),
		"status", 403, "operation", "path-secret",
		slog.Group("request", "user_id", "nested-secret"),
	)
	logger.WithGroup("body-secret").Info("嵌套字段", "run_id", "group-secret")
	logger.Info("字段类型检查", "run_id", map[string]string{"answer": "map-secret"})

	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 3 {
		t.Fatalf("got %d records, want 3", len(lines))
	}
	var data map[string]any
	if err := json.Unmarshal([]byte(lines[0]), &data); err != nil {
		t.Fatal(err)
	}
	for key, want := range map[string]any{
		"trace_id": "request-01", "user_id": float64(42), "run_id": "run-01",
		"practice_session_id": "practice-01", "error_code": "INTERNAL",
	} {
		if data[key] != want {
			t.Errorf("missing diagnostic field %s", key)
		}
	}
	for _, forbidden := range []string{"-secret", `"status"`, `"operation"`} {
		if strings.Contains(out.String(), forbidden) {
			t.Error("request log contains an attribute outside the diagnostic allowlist")
		}
	}
}

func Test01OperationalLogsKeepUpstreamStatusAndDropRawErrors(t *testing.T) {
	var out bytes.Buffer
	// Use the JSON logger configured for a running service.
	prior := base.Swap(slog.New(slog.NewJSONHandler(&out, nil)).With("svc", "profile-api"))
	t.Cleanup(func() { base.Store(prior) })
	Warn("主项目请求", "trace_id", "request-01", "operation", "quiz/submit", "status", 503,
		"err", errors.New("token-secret"), "answers", []string{"learner-secret"})
	var data map[string]any
	if err := json.Unmarshal(out.Bytes(), &data); err != nil {
		t.Fatal(err)
	}
	if data["svc"] != "profile-api" || data["operation"] != "quiz/submit" || data["status"] != float64(503) || data["trace_id"] != "request-01" {
		t.Error("missing upstream diagnostic fields")
	}
	if strings.Contains(out.String(), "-secret") {
		t.Error("sensitive upstream data was logged")
	}
}
