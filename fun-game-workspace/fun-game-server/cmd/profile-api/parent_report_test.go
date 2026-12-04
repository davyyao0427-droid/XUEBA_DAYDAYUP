package main

import (
	"context"
	"encoding/json"
	"net/http"
	"reflect"
	"slices"
	"testing"
	"time"

	"xueba.local/server/internal/asset"
)

const reportPath19 = "/api/parent/report?range=7d"

type sprite19 struct {
	ID string `json:"spriteId"`
	No int    `json:"speciesNo"`
}

type companion19 struct {
	sprite19
	Questions int `json:"questions"`
}

type mistake19 struct {
	BookID     string `json:"bookId"`
	ItemType   string `json:"itemType"`
	ItemID     string `json:"itemId"`
	English    string `json:"english"`
	WrongCount int    `json:"wrongCount"`
}

type period19 struct {
	StudyMS           int           `json:"studyMs"`
	FunMS             int           `json:"funMs"`
	CompletedPlanDays int           `json:"completedPlanDays"`
	QuestionCount     int           `json:"questionCount"`
	Accuracy          float64       `json:"accuracy"`
	NewSprites        []sprite19    `json:"newSprites"`
	TopCompanions     []companion19 `json:"topCompanions"`
}

func wantReport19(t *testing.T, f *planFixture07, user int64, today, week period19, mistakes []mistake19) {
	t.Helper()
	// Compare JSON objects so that a missing zero or null in place of [] also fails.
	rec := spriteRequest05(f.mux, http.MethodGet, reportPath19, user, "", "")
	var got, want map[string]any
	spriteJSON05(t, rec, &got)
	data, err := json.Marshal(map[string]any{"today": today, "last7Days": week, "topMistakes": mistakes})
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, &want); err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"today", "last7Days", "topMistakes"} {
		if !reflect.DeepEqual(got[field], want[field]) {
			t.Errorf("report %s = %+v\nwant %+v", field, got[field], want[field])
		}
	}
}

type repeatMiss19 struct {
	item  string
	times int
}

// All graded base answers are correct. The explicit repeats below are the wrong
// attempts. An empty item picks the first graded question in the issued snapshot.
func playRound19(t *testing.T, f *planFixture07, user int64, kind string, elapsed time.Duration, misses ...repeatMiss19) {
	t.Helper()
	s := start08(t, f, user, kind)
	base := answers09(s)
	right, wrong := true, false
	for i := range base {
		if base[i].IsCorrect != nil {
			base[i].IsCorrect = &right
		}
	}
	steps := slices.Clone(base)
	for _, miss := range misses {
		idx := slices.IndexFunc(base, func(a answer09) bool {
			return a.IsCorrect != nil && (a.ItemID == miss.item || miss.item == "")
		})
		if idx < 0 {
			t.Fatalf("expected a graded %q in plan day %d", miss.item, s.DayNo)
		}
		for range miss.times {
			repeat := base[idx]
			repeat.StepNo, repeat.IsRepeat, repeat.IsCorrect = len(steps)+1, true, &wrong
			steps = append(steps, repeat)
		}
	}
	f.now = f.now.Add(elapsed)
	save09(t, f, user, s, len(base), steps...)
	var result settlementJSON10
	spriteJSON05(t, postSettlement10(f.mux, user, s.SessionID), &result)
	result.fields(t, settlementJSON10{"valid": true})
}

func Test19ReportTodayAndSevenShanghaiDaysFromSettledActivities(t *testing.T) {
	f := settlementFixture10(t, nil)
	ctx := context.Background()
	// June 2 at 00:00 in Shanghai; the report is read on June 8.
	first := time.Date(2026, 6, 1, 16, 0, 0, 0, time.UTC)
	today := first.AddDate(0, 0, 6)
	tx := begin05(t, f.db)
	grant := func(no int, ref string, at time.Time) sprite19 {
		t.Helper()
		return sprite19{grant05(t, tx, learner10, no, ref, at), no}
	}
	a := grant(129, "a", first.Add(-time.Hour))
	b := grant(130, "b", first)
	c := grant(132, "c", first.AddDate(0, 0, 2))
	d := grant(133, "d", first.Add(-time.Hour))
	e := grant(129, "e", today)
	g := grant(129, "g", today.Add(time.Hour))
	grant(136, "tomorrow", today.AddDate(0, 0, 1))
	grant05(t, tx, learner10+1, 137, "other-account", today)
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}

	// This eighth-day session would lift D into first place on its lifetime count.
	f.now = first.Add(-5 * time.Minute)
	selectSprite10(t, f, d.ID)
	playRound19(t, f, learner10, "onboarding", time.Minute, repeatMiss19{"", 25})

	// A's 40 attempts settle exactly at the start of the reporting week.
	f.now = first.Add(-2 * time.Minute)
	selectSprite10(t, f, a.ID)
	playRound19(t, f, learner10, "dailyPk", 2*time.Minute,
		repeatMiss19{"park-boat", 8}, repeatMiss19{"park-bridge", 5}, repeatMiss19{"park-paper-boat", 7})
	run := startRun13(t, f, learner10)
	f.now = f.now.Add(45200 * time.Millisecond)
	checkReceipt15(t, postFinish15(f, run.RunID, learner10, "", `{"won":null}`), "null", 45200*time.Millisecond)

	f.now = first.AddDate(0, 0, 1)
	selectSprite10(t, f, b.ID)
	playRound19(t, f, learner10, "dailyPk", 90*time.Second,
		repeatMiss19{"park-hill", 9}, repeatMiss19{"park-winding-road", 4}, repeatMiss19{"park-road", 3}, repeatMiss19{"park-pond", 2})

	f.now = first.AddDate(0, 0, 3)
	selectSprite10(t, f, c.ID)
	playRound19(t, f, learner10, "dailyPk", 3*time.Minute,
		repeatMiss19{"park-bike", 6}, repeatMiss19{"park-blue-bike", 10}, repeatMiss19{"park-gate", 1})

	f.now = first.AddDate(0, 0, 5)
	selectSprite10(t, f, d.ID)
	playRound19(t, f, learner10, "dailyPk", 4*time.Minute,
		repeatMiss19{"park-tree-shade", 11}, repeatMiss19{"park-house", 3})

	// Both long rounds count 30 minutes each. E and G are separate individuals
	// of the same species; consuming E later preserves its reporting history.
	f.now = today
	selectSprite10(t, f, e.ID)
	playRound19(t, f, learner10, "dailyPk", 48*time.Minute, repeatMiss19{"park-bench", 12})
	f.now = today.Add(time.Hour)
	selectSprite10(t, f, g.ID)
	playRound19(t, f, learner10, "replayPk", 35*time.Minute)
	tx = begin05(t, f.db)
	if err := asset.ConsumeSprite(ctx, tx, learner10, e.ID); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}

	run = startRun13(t, f, learner10)
	f.now = f.now.Add(75 * time.Second)
	checkReceipt15(t, postFinish15(f, run.RunID, learner10, "", `{"won":null}`), "null", 75*time.Second)

	// An invalid round still contributes one second of server study time. A
	// saved but unsettled round and the other learner contribute no metrics.
	invalid := saveRound10(t, f, "replayPk", 40)
	f.now = f.now.Add(200 * time.Millisecond)
	settle10(t, f, invalid).fields(t, settlementJSON10{"valid": false})
	saveRound10(t, f, "replayPk", 1600)
	playRound19(t, f, learner10+1, "dailyPk", 2*time.Minute, repeatMiss19{"park-boat", 22})

	// Six valid PK rounds have 5 ungraded flips and 15 correct answers each.
	// There are 81 incorrect repeats for the week, 12 of them today.
	wantToday := period19{3601000, 75000, 1, 52, 30.0 / 42,
		[]sprite19{g, e}, []companion19{{e, 32}, {g, 20}}}
	wantWeek := period19{4231000, 120200, 5, 201, 90.0 / 171,
		[]sprite19{g, e, c, b}, []companion19{{a, 40}, {b, 38}, {c, 37}, {d, 34}, {e, 32}}}
	book := f.first.BookID
	wantReport19(t, f, learner10, wantToday, wantWeek, []mistake19{
		{book, "word", "park-bench", "bench", 12},
		{book, "sentence", "park-tree-shade", "A tall tree shades the little house.", 11},
		{book, "sentence", "park-blue-bike", "My blue bike stands by the gate.", 10},
		{book, "word", "park-hill", "hill", 9},
		{book, "word", "park-boat", "boat", 8},
		{book, "sentence", "park-paper-boat", "My paper boat floats under the bridge.", 7},
		{book, "word", "park-bike", "bike", 6},
		{book, "word", "park-bridge", "bridge", 5},
		{book, "sentence", "park-winding-road", "The road winds up the hill.", 4},
		{book, "word", "park-house", "house", 3}, // tied with road at the cutoff
	})
}

func Test19ReportForNewAccountHasExplicitZerosAndEmptyLists(t *testing.T) {
	f := settlementFixture10(t, nil)
	zero := period19{NewSprites: []sprite19{}, TopCompanions: []companion19{}}
	wantReport19(t, f, 19, zero, zero, []mistake19{})
	expectDaily(t, spriteRequest05(f.mux, http.MethodGet, "/api/profile", 19, "", ""), true)
}
