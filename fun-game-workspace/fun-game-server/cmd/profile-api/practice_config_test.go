package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"syscall"
	"testing"
	"time"

	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/httpsrv"
)

func task03Fixture(t *testing.T) map[string]any {
	t.Helper()
	data, err := os.ReadFile("../../config/gameplay/practice.v1.json")
	if err != nil {
		t.Fatal(err)
	}
	var cfg map[string]any
	if err := json.Unmarshal(data, &cfg); err != nil {
		t.Fatal(err)
	}
	return cfg
}

func task03FreeTier(cfg map[string]any) map[string]any {
	return cfg["tiers"].(map[string]any)["free"].(map[string]any)
}

func task03Write(t *testing.T, path string, cfg map[string]any) {
	t.Helper()
	data, err := json.Marshal(cfg)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
}

// The subprocess runs the real entry point with explicit local dependencies.
func task03Command(t *testing.T, path, port, dsn, redis string) *exec.Cmd {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	t.Cleanup(cancel)
	cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestTask03InvalidConfigRefusesStartup$")
	cmd.Dir = "../.."
	cmd.Env = append(os.Environ(), "FUN_TEST03_PROFILE_MAIN=1", "FUN_PRACTICE_CONFIG="+path,
		"FUN_PORT="+port, "FUN_PG_DSN="+dsn, "FUN_REDIS_ADDR="+redis, "FUN_REDIS_DB=0",
		"FUN_ENV=local", "FUN_LOG_LEVEL=info", "FUN_AUTH_MODE=dev-header",
		"FUN_MAIN_BASE_URL=", "FUN_MAIN_INTERNAL_TOKEN=", "ACCOUNT_VERIFY_URL=")
	return cmd
}

func TestTask03InvalidConfigRefusesStartup(t *testing.T) {
	if os.Getenv("FUN_TEST03_PROFILE_MAIN") == "1" {
		main()
		return
	}
	for _, tc := range []struct {
		name, field string
		breakConfig func(map[string]any)
	}{
		{"missing_field", "visible", func(c map[string]any) { delete(c["promotion"].(map[string]any), "visible") }},
		{"out_of_range", "dailyXpCap", func(c map[string]any) { task03FreeTier(c)["dailyXpCap"] = -1 }},
		{"weights_do_not_sum_to_one", "encounterWeights.cage", func(c map[string]any) {
			task03FreeTier(c)["encounterWeights"].(map[string]any)["cage"].(map[string]any)["R"] = 0.6
		}},
		{"duplicate_card", "cards", func(c map[string]any) {
			cards := c["cards"].([]any)
			cards[1].(map[string]any)["no"] = cards[0].(map[string]any)["no"]
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "config.json")
			cfg := task03Fixture(t)
			tc.breakConfig(cfg)
			task03Write(t, path, cfg)
			// If the process accepts the file it will get a different error from PostgreSQL.
			cmd := task03Command(t, path, "8081", "postgres://127.0.0.1:1/unused?sslmode=disable", "127.0.0.1:1")
			out, err := cmd.CombinedOutput()
			var exit *exec.ExitError
			if !errors.As(err, &exit) || exit.ExitCode() != 1 ||
				!bytes.Contains(out, []byte("practice config:")) || !bytes.Contains(out, []byte(tc.field)) {
				t.Fatalf("want refusal due to %s, got %v: %s", tc.field, err, out)
			}
		})
	}
}

func TestTask03ConfigClientContract(t *testing.T) {
	t.Setenv("PLAZA_INTERNAL_TOKEN", "test-plaza-01")
	cfg := task03Fixture(t)
	path := filepath.Join(t.TempDir(), "config.json")
	task03Write(t, path, cfg)
	t.Setenv("FUN_PRACTICE_CONFIG", path)
	mux := dailyMux(t, "local", "", nil)
	req := httptest.NewRequest(http.MethodGet, "/api/config", nil)
	unauth := httptest.NewRecorder()
	mux.ServeHTTP(unauth, req)
	dailyError(t, unauth, http.StatusUnauthorized, "SESSION_INVALID")

	req = httptest.NewRequest(http.MethodGet, "/api/config", nil)
	req.Header.Set("X-User-Id", "72")
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	var got map[string]any
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &got) != nil {
		t.Fatalf("unexpected config response: %d %s", rec.Code, rec.Body)
	}
	want := map[string]any{"plaza": map[string]any{
		"capacity": float64(20), "idleKickSeconds": float64(600),
		"showNicknames": true, "backgroundLeaveSeconds": float64(30),
	}}
	for _, key := range []string{"version", "contentVersion", "promotion"} {
		want[key] = cfg[key]
	}
	free := task03FreeTier(cfg)
	for _, key := range []string{"rewards", "dailyXpCap", "capture", "exchangeRatio", "milestones", "starterCards", "onboardingAdvancedBalls", "heartbeatSeconds", "parentOptions"} {
		want[key] = free[key]
	}
	if !reflect.DeepEqual(want, got) {
		t.Fatalf("public config mismatch\nwant %v\n got %v", want, got)
	}
}

func Test20ConfigReturnsCurrentStarterCards(t *testing.T) {
	cfg := task03Fixture(t)
	path := filepath.Join(t.TempDir(), "config.json")
	task03Write(t, path, cfg)
	store, err := content.OpenConfig(path)
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	content.RegisterConfig(mux, store, httpsrv.NewPracticeSession("local", "", nil), false)
	check := func(want []int) {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/api/config", nil)
		req.Header.Set("X-User-Id", "72")
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		var reply struct {
			StarterCards []int `json:"starterCards"`
		}
		if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &reply) != nil || !slices.Equal(reply.StarterCards, want) {
			t.Fatalf("config returned %d, starterCards=%v, want %v", rec.Code, reply.StarterCards, want)
		}
	}
	check([]int{129, 130, 132})
	updated := []int{136, 133, 137}
	task03FreeTier(cfg)["starterCards"] = updated
	task03Write(t, path, cfg)
	if err := store.Reload(); err != nil {
		t.Fatal(err)
	}
	check(updated)
}

func task03Await(t *testing.T, event string, check func() bool) {
	t.Helper()
	deadline := time.Now().Add(8 * time.Second)
	for time.Now().Before(deadline) {
		if check() {
			return
		}
		time.Sleep(25 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", event)
}

func TestTask03SIGHUPPreservesLastGoodConfig(t *testing.T) {
	dsn, redis := os.Getenv("FUN_PROFILE_TEST_PG_DSN"), os.Getenv("FUN_PROFILE_TEST_REDIS_ADDR")
	if dsn == "" || redis == "" {
		t.Skip("requires isolated PostgreSQL and Redis for the profile-api process")
	}
	dir := t.TempDir()
	path := filepath.Join(dir, "config.json")
	cfg := task03Fixture(t)
	cfg["version"] = 103
	task03Write(t, path, cfg)

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := strconv.Itoa(listener.Addr().(*net.TCPAddr).Port)
	if err := listener.Close(); err != nil {
		t.Fatal(err)
	}
	cmd := task03Command(t, path, port, dsn, redis)
	logPath := filepath.Join(dir, "profile.log")
	logFile, err := os.Create(logPath)
	if err != nil {
		t.Fatal(err)
	}
	cmd.Stdout, cmd.Stderr = logFile, logFile
	err = cmd.Start()
	logFile.Close()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = cmd.Process.Signal(syscall.SIGTERM)
		if err := cmd.Wait(); err != nil {
			t.Errorf("profile-api did not shut down normally: %v", err)
		}
	})
	client := &http.Client{Timeout: time.Second}
	get := func() (map[string]any, bool) {
		req, err := http.NewRequest(http.MethodGet, "http://127.0.0.1:"+port+"/api/config", nil)
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("X-User-Id", "72")
		res, err := client.Do(req)
		if err != nil {
			return nil, false
		}
		defer res.Body.Close()
		var reply map[string]any
		err = json.NewDecoder(res.Body).Decode(&reply)
		return reply, err == nil && res.StatusCode == http.StatusOK
	}
	var original map[string]any
	task03Await(t, "initial authenticated config", func() bool {
		reply, ok := get()
		original = reply
		return ok && reply["version"] == float64(103) && reply["dailyXpCap"] == task03FreeTier(cfg)["dailyXpCap"]
	})

	cfg["version"] = 104
	task03FreeTier(cfg)["dailyXpCap"] = -1
	task03Write(t, path, cfg)
	if err := cmd.Process.Signal(syscall.SIGHUP); err != nil {
		t.Fatal(err)
	}
	// Wait until the failed reload has actually run before asserting the effective value.
	task03Await(t, "reload error log", func() bool {
		data, err := os.ReadFile(logPath)
		if err != nil {
			return false
		}
		for _, line := range bytes.Split(data, []byte("\n")) {
			var record struct{ Level, Msg string }
			if json.Unmarshal(line, &record) == nil && record.Level == "ERROR" && record.Msg == "学霸配置重载失败" {
				return true
			}
		}
		return false
	})
	if reply, ok := get(); !ok || !reflect.DeepEqual(reply, original) {
		t.Fatalf("failed reload changed the served config: %v", reply)
	}

	task03FreeTier(cfg)["dailyXpCap"] = 620
	task03Write(t, path, cfg)
	if err := cmd.Process.Signal(syscall.SIGHUP); err != nil {
		t.Fatal(err)
	}
	task03Await(t, "corrected release and new cap", func() bool {
		reply, ok := get()
		return ok && reply["version"] == float64(104) && reply["dailyXpCap"] == float64(620)
	})
}
