package main

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"xueba.local/server/internal/testdb"
)

const feedbackPath21 = "/api/feedback"

func Test21FeedbackRejectsInvalidTextAndMissingSession(t *testing.T) {
	mux := dailyMux(t, "local", "", nil)
	dailyError(t, spriteRequest05(mux, "POST", feedbackPath21, 0, "", `{"text":"好"}`), 401, "SESSION_INVALID")
	for name, body := range map[string]string{
		"missing":      `{}`,
		"null":         `{"text":null}`,
		"number":       `{"text":42}`,
		"empty":        `{"text":""}`,
		"whitespace":   `{"text":" \n\t　"}`,
		"501":          `{"text":"` + strings.Repeat("芽", 500) + `🐾"}`,
		"nul":          `{"text":"A\u0000B"}`,
		"image":        `{"text":"好","image":"example.png"}`,
		"account":      `{"text":"好","userId":3}`,
		"trailing":     `{"text":"好"}{}`,
		"invalid utf8": "{\"text\":\"\xff\"}",
		"large body":   `{"text":"好"}` + strings.Repeat(" ", 9<<10),
	} {
		t.Run(name, func(t *testing.T) {
			dailyError(t, spriteRequest05(mux, "POST", feedbackPath21, 21, "", body), 400, "BAD_REQUEST")
		})
	}
}

func Test21FeedbackDatabaseFailure(t *testing.T) {
	db, err := pgxpool.New(context.Background(), "postgres://localhost/unused")
	if err != nil {
		t.Fatal(err)
	}
	db.Close()
	mux := dailyMux(t, "local", "", db)
	dailyError(t, spriteRequest05(mux, "POST", feedbackPath21, 21, "", `{"text":"好"}`), 503, "DEPENDENCY_UNAVAILABLE")
}

func Test21FeedbackPersistsTextOwnerAndServerTime(t *testing.T) {
	db := testdb.New(t)
	mux := dailyMux(t, "local", "", db)
	before := time.Now().Truncate(time.Microsecond)
	longText := " \n" + strings.Repeat("星", 497) + "🌟"
	for i, tc := range []struct {
		user        int64
		group, text string
	}{
		{21, "full", "好"},
		{22, "control", longText},
		{21, "full", strings.Repeat("🌟", 500)},
	} {
		payload, err := json.Marshal(map[string]string{"text": tc.text})
		if err != nil {
			t.Fatal(err)
		}
		if i == 2 {
			// A surrogate pair is twelve ASCII bytes on the wire and one code point.
			payload = []byte(`{"text":"` + strings.Repeat(`\ud83c\udf1f`, 500) + `"}`)
		}
		rec := spriteRequest05(mux, "POST", feedbackPath21, tc.user, tc.group, string(payload))
		if rec.Code != 204 || rec.Body.Len() != 0 {
			t.Fatalf("submission %d: got %d; response has %d bytes", i, rec.Code, rec.Body.Len())
		}
		var count int
		err = db.QueryRow(context.Background(), `SELECT count(*) FROM fp.fp_feedback
			WHERE user_id=$1 AND body=$2 AND submitted_at BETWEEN $3 AND $4`,
			tc.user, tc.text, before, time.Now()).Scan(&count)
		if err != nil || count != 1 {
			t.Fatalf("submission %d: matching rows %d, error %v", i, count, err)
		}
	}
}
