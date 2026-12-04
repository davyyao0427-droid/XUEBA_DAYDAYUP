package content

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
)

func TestTask03StrictConfigMembers(t *testing.T) {
	cfg := task03ValidationFixture(t)
	data, err := json.Marshal(cfg)
	if err != nil {
		t.Fatal(err)
	}
	tier, err := json.Marshal(cfg.Tiers["free"])
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name, original, replacement, want string
	}{
		{"duplicate_top_level", `"version":1`, `"version":7,"version":1`, "duplicate"},
		{"duplicate_tier", `"free":{`, `"free":` + string(tier) + `,"free":{`, "duplicate"},
		{"duplicate_nested", `"dailyXpCap":500`, `"dailyXpCap":-1,"dailyXpCap":500`, "duplicate"},
		{"escaped_duplicate", `"visible":false`, `"visibl\u0065":true,"visible":false`, "duplicate"},
		{"missing_zero", `"firstRunGuaranteedSlot":0,`, "", "firstRunGuaranteedSlot"},
		{"missing_false", `"visible":false`, "", "visible"},
		{"null_scalar", `"visible":false`, `"visible":null`, "visible"},
		{"null_map_value", `"free":` + string(tier), `"free":null`, "tiers"},
		{"null_array_element", `"levelXp":[100,`, `"levelXp":[null,`, "levelXp[0]"},
		{"unknown", `"visible":false`, `"private_marker":true,"visible":false`, "unknown"},
		{"trailing", string(data), string(data) + `{"private_marker":true}`, "JSON"},
		{"wrong_type", `"visible":false`, `"visible":"private_marker"`, "type"},
		{"overflow", `"version":1`, `"version":987654321012345678901`, "type"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			before := string(data)
			if strings.Count(before, tc.original) != 1 {
				t.Fatal("test rewrite did not match a unique field in the config")
			}
			bad := strings.Replace(before, tc.original, tc.replacement, 1)
			path := filepath.Join(t.TempDir(), "rules.json")
			if err := os.WriteFile(path, []byte(bad), 0600); err != nil {
				t.Fatal(err)
			}
			_, err := OpenConfig(path)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("wanted %q diagnostic, got %v", tc.want, err)
			}
			if strings.Contains(err.Error(), "private_marker") || strings.Contains(err.Error(), "987654321012345678901") {
				t.Fatalf("diagnostic included private input: %s", err)
			}
		})
	}
	if _, err := OpenConfig(filepath.Join(t.TempDir(), "private_marker")); err == nil || strings.Contains(err.Error(), "private_marker") {
		t.Fatalf("missing-file diagnostic must omit the path, got %v", err)
	}
}

func TestTask03ConcurrentReadersSeeCompleteReleases(t *testing.T) {
	cfg := task03ValidationFixture(t)
	path := filepath.Join(t.TempDir(), "rules.json")
	write := func() {
		t.Helper()
		data, err := json.Marshal(cfg)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	write()
	s, err := OpenConfig(path)
	if err != nil {
		t.Fatal(err)
	}

	const readers = 4
	stop := make(chan struct{})
	readerErrors := make(chan error, readers)
	var ready, finished sync.WaitGroup
	ready.Add(readers)
	finished.Add(readers)
	for i := 0; i < readers; i++ {
		go func() {
			defer finished.Done()
			ready.Done()
			for {
				select {
				case <-stop:
					return
				default:
				}
				c := s.Snapshot()
				cap := c.Tiers["free"].DailyXPCap
				switch {
				case c.Version == 1 && cap == 500 && !c.Promotion.Visible:
				case c.Version == 2 && cap == 750 && c.Promotion.Visible:
				default:
					readerErrors <- fmt.Errorf("partially published config: version %d, cap %d, visibility %t", c.Version, cap, c.Promotion.Visible)
					return
				}
				runtime.Gosched()
			}
		}()
	}
	defer func() {
		close(stop)
		finished.Wait()
		close(readerErrors)
		for err := range readerErrors {
			t.Error(err)
		}
	}()
	ready.Wait()
	for _, version := range []int{2, 1, 2, 1} {
		cfg.Version = version
		cfg.Promotion.Visible = version == 2
		tier := cfg.Tiers["free"]
		tier.DailyXPCap = 500
		if version == 2 {
			tier.DailyXPCap = 750
		}
		cfg.Tiers["free"] = tier
		write()
		if err := s.Reload(); err != nil {
			t.Fatalf("load version %d: %v", version, err)
		}
		valid := s.Snapshot()
		if valid.Version != version || valid.Tiers["free"].DailyXPCap != tier.DailyXPCap {
			t.Fatal("new valid release was not published")
		}
		tier.DailyXPCap = -1
		cfg.Tiers["free"] = tier
		write()
		if err := s.Reload(); err == nil || s.Snapshot() != valid {
			t.Fatalf("bad reload changed the active snapshot or returned success: %v", err)
		}
	}
}
