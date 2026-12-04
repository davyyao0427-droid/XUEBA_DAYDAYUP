package main

import (
	"context"
	"fmt"
	"net/http/httptest"
	"reflect"
	"sync"
	"testing"

	"xueba.local/server/internal/testdb"
)

func Test17ConcurrentFirstSavesKeepCompleteAuditHistory(t *testing.T) {
	db := testdb.New(t)
	mux := dailyMux(t, "local", "", db)
	const uid = 17
	const path = "/api/parent/control"
	read := func() map[string]any {
		t.Helper()
		var settings map[string]any
		spriteJSON05(t, spriteRequest05(mux, "GET", path, uid, "", ""), &settings)
		return settings
	}
	last := read()
	minutes := []int{15, 30, 45, 60}
	receipts := make([]*httptest.ResponseRecorder, len(minutes))
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i, limit := range minutes {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			body := fmt.Sprintf(`{"learningMode":"custom","funDailyMinutes":%d}`, limit)
			receipts[i] = spriteRequest05(mux, "PUT", path, uid, "", body)
		}()
	}
	close(start)
	wg.Wait()
	pending := map[int]bool{}
	for i, receipt := range receipts {
		var result struct{ FunDailyMinutes int }
		spriteJSON05(t, receipt, &result)
		if result.FunDailyMinutes != minutes[i] {
			t.Fatalf("saved %d minutes, reply %+v", minutes[i], result)
		}
		pending[minutes[i]] = true
	}
	rows, err := db.Query(context.Background(), `SELECT before_settings, after_settings, (after_settings->>'funDailyMinutes')::int
		FROM fp.fp_parent_control_log WHERE user_id=$1 ORDER BY id`, uid)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		var before, after map[string]any
		var limit int
		if err := rows.Scan(&before, &after, &limit); err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(last, before) || !pending[limit] {
			t.Fatalf("discontinuous or duplicate audit record: last=%v before=%v after=%v", last, before, after)
		}
		last = after
		delete(pending, limit)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	if len(pending) != 0 || !reflect.DeepEqual(read(), last) {
		t.Fatalf("missing saves %v or final settings differ from last audit %v", pending, last)
	}
}
