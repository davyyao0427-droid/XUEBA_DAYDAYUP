package main

import (
	"bytes"
	"encoding/hex"
	"encoding/json"
	"io"
	"maps"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"xueba.local/server/internal/content"
	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/platform/httpsrv"
	"xueba.local/server/internal/testdb"
)

type journey21 struct {
	uid    int64
	t      *testing.T
	url    string
	client *http.Client
	timeMS atomic.Int64
}

func newJourney21(t *testing.T) *journey21 {
	t.Helper()
	dsn := os.Getenv("FUN_MIGRATION_TEST_ADMIN_DSN")
	if dsn == "" {
		t.Skip("requires a local PostgreSQL instance with database creation privileges")
	}
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal("invalid local PostgreSQL configuration")
	}
	local := func(host string) bool {
		return host == "localhost" || net.ParseIP(host).IsLoopback() || filepath.IsAbs(host)
	}
	if !local(cfg.ConnConfig.Host) {
		t.Fatal("the journey requires a local PostgreSQL address")
	}
	for _, fallback := range cfg.ConnConfig.Fallbacks {
		if !local(fallback.Host) {
			t.Fatal("the journey requires local PostgreSQL fallback addresses")
		}
	}

	db := testdb.New(t)
	book := testdb.ReadTextbook(t, "../../config/content/example-textbook.json")
	if version := testdb.ImportTextbook(t, db, book); version != 1 {
		t.Fatalf("first textbook import on fresh database returned version %d", version)
	}
	t.Setenv("FUN_ENV", "local")
	t.Setenv("FUN_AUTH_MODE", "dev-header")
	t.Setenv("ACCOUNT_VERIFY_URL", "")
	t.Setenv("FUN_MAIN_BASE_URL", "")
	t.Setenv("FUN_MAIN_INTERNAL_TOKEN", "")
	t.Setenv("FUN_PRACTICE_CONFIG", "../../"+content.DefaultPracticeConfig)
	j := &journey21{t: t, uid: 21}
	// Monday 16:00 in Shanghai. Advance the real server's injected clock between HTTP calls.
	j.timeMS.Store(time.Date(2026, 6, 8, 8, 0, 0, 0, time.UTC).UnixMilli())
	api := testAPI(t)
	api.clock = clock.New(func() time.Time { return time.UnixMilli(j.timeMS.Load()) })
	srv := &httpsrv.Server{Mux: http.NewServeMux()}
	if err := api.setup(srv, db, nil); err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(srv.Mux)
	j.url, j.client = server.URL, server.Client()
	t.Cleanup(server.Close)
	t.Log("已新建独立空库，迁移并导入示例教材版本 1；启动回环 HTTP 服务")
	return j
}

func (j *journey21) call(method, path string, body, result any, status int) {
	j.t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			j.t.Fatal(err)
		}
	}
	req, err := http.NewRequest(method, j.url+path, &buf)
	if err != nil {
		j.t.Fatal(err)
	}
	req.Header.Set("X-User-Id", strconv.FormatInt(j.uid, 10))
	req.Header.Set("Content-Type", "application/json")
	if path == "/api/sprites/exchange" {
		req.Header.Set("Idempotency-Key", "task21-user21-exchange1")
	}
	res, err := j.client.Do(req)
	if err != nil {
		j.t.Fatalf("%s %s: %v", method, path, err)
	}
	defer res.Body.Close()
	if res.StatusCode != status {
		var failure struct{ Error string }
		_ = json.NewDecoder(res.Body).Decode(&failure)
		j.t.Fatalf("%s %s: HTTP %d, error %q, want %d", method, path, res.StatusCode, failure.Error, status)
	}
	dec := json.NewDecoder(res.Body)
	if result != nil {
		if err := dec.Decode(result); err != nil {
			j.t.Fatalf("%s %s: %v", method, path, err)
		}
	}
	if err := dec.Decode(new(any)); err != io.EOF {
		j.t.Fatalf("%s %s: unexpected response body or trailing JSON", method, path)
	}
}

type object21 = map[string]any

func validID21(s string) bool {
	raw, err := hex.DecodeString(s)
	return err == nil && len(raw) == 16
}

func (j *journey21) profile(path string, body object21, step int, newUser bool) settlementJSON10 {
	j.t.Helper()
	var out struct {
		NewUser *bool
		Profile settlementJSON10
	}
	method := "POST"
	if body == nil {
		method = "GET"
	}
	j.call(method, path, body, &out, 200)
	if out.NewUser == nil || *out.NewUser != newUser {
		j.t.Fatalf("%s: newUser %v, want %v", path, out.NewUser, newUser)
	}
	out.Profile.fields(j.t, settlementJSON10{"experimentGroup": "full", "onboardingStep": float64(step)})
	for k, v := range body {
		if k == "cardNo" {
			continue // The grant is nested inside activeSprite.
		}
		if !reflect.DeepEqual(out.Profile[k], v) {
			j.t.Fatalf("onboarding step %d returned a different %s", step, k)
		}
	}
	return out.Profile
}

func (j *journey21) practice(body object21, count, xp, balls int, activeID string) {
	j.t.Helper()
	var session vocabSession12
	j.call("POST", sessionsPath08, body, &session, 200)
	if !validID21(session.SessionID) || session.Type != body["type"] || len(session.Questions) != count ||
		session.NextStepNo != 1 || session.CompletedSteps != 0 {
		j.t.Fatalf("unexpected %v start: %d questions, steps %d/%d", body["type"], len(session.Questions), session.CompletedSteps, session.NextStepNo)
	}
	if session.Type == "vocab" && (session.UnitID != body["unitId"] || session.LevelNo != 1) {
		j.t.Fatal("vocab start returned a different unit or level")
	}
	steps := answers09(session.session08)
	correct := true
	for i := range steps {
		steps[i].ElapsedMS = 2000
		if steps[i].IsCorrect != nil {
			steps[i].IsCorrect = &correct
		}
	}
	j.timeMS.Add(int64(2000 * count))
	path := sessionsPath08 + "/" + session.SessionID
	var progress struct{ CompletedSteps, NextStepNo int }
	j.call("PUT", path+"/progress", object21{"steps": steps}, &progress, 200)
	if progress.CompletedSteps != count || progress.NextStepNo != count+1 {
		j.t.Fatalf("%s progress = %+v", session.Type, progress)
	}
	var result settlementJSON10
	j.call("POST", path+"/settle", nil, &result, 200)
	result.expect(j.t, true, xp, balls)
	result.fields(j.t, settlementJSON10{"checkedIn": session.Type == "dailyPk", "accuracy": float64(1),
		"elapsedMs": float64(count * 2000), "spriteId": activeID})
	j.t.Logf("%s：%d 道题，进度 %d，结算 %d 经验、%d 个高级球", session.Type, count, progress.CompletedSteps, xp, balls)
}

func (j *journey21) balls(want int) {
	j.t.Helper()
	var got map[string]int
	j.call("GET", "/api/balls", nil, &got, 200)
	if !maps.Equal(got, map[string]int{"advanced": want, "master": 0}) {
		j.t.Fatalf("ball balance = %v, want %d advanced and 0 master", got, want)
	}
}

func (j *journey21) dexState(card int, want string) {
	j.t.Helper()
	var dex struct {
		Total int
		Cards []struct {
			No    int
			State string
		}
	}
	j.call("GET", "/api/sprites/dex", nil, &dex, 200)
	if dex.Total != 96 || len(dex.Cards) != dex.Total {
		j.t.Fatal("incomplete dex")
	}
	for _, entry := range dex.Cards {
		if entry.No == card && entry.State == want {
			return
		}
	}
	j.t.Fatalf("card %d not present in dex with state %s", card, want)
}

// Play the default game, including its real encounter and capture draws. Keep one
// copy per species and reserve the first seen-but-unowned R card for the exchange.
func (j *journey21) captureAndExchange(starter sprite19) (map[string]int, int) {
	j.t.Helper()
	earned := map[string]int{starter.ID: starter.No}
	ownedSpecies := map[int]bool{starter.No: true}
	var materials []string
	var target, runs int
	for target == 0 || len(materials) < 3 {
		if runs == 256 {
			j.t.Fatal("256 forest runs did not yield three spare R cards and an unowned seen target")
		}
		var run run13
		j.call("POST", runs13, nil, &run, 200)
		if !validID21(run.RunID) || len(run.Encounters) != 3 || run.LevelMultiplier != 1.08 || run.RulesVersion != 1 {
			j.t.Fatalf("unexpected forest run: %+v", run)
		}
		runs++
		j.timeMS.Add(30000)
		var caught []finishSprite15
		for slot, e := range run.Encounters {
			first := runs == 1 && slot == 0
			if e.Slot != slot || e.Guaranteed != first || e.Kind != []string{"cage", "cage", "guard"}[slot] || e.CardNo <= 0 {
				j.t.Fatalf("unexpected encounter at %d: %+v", slot, e)
			}
			if !first && (e.Rarity != "R" || e.CardNo == target) {
				continue
			}
			ball := "normal"
			if first {
				ball = "advanced"
			}
			var receipt receipt14
			j.call("POST", runs13+"/"+run.RunID+"/captures", object21{"slot": slot, "ballKind": ball}, &receipt, 200)
			if receipt.Slot != slot || receipt.BallKind != ball || receipt.Hit != (receipt.Roll < receipt.Probability) ||
				(first && (!receipt.Hit || receipt.Probability != 1)) {
				j.t.Fatalf("capture disagrees with slot, ball or draw: %+v", receipt)
			}
			j.t.Logf("森林第 %d 局：%d 号位，卡号 %d，%s 球，命中 %t", runs, slot, e.CardNo, ball, receipt.Hit)
			if !receipt.Hit {
				if receipt.SpriteID != "" {
					j.t.Fatal("miss returned a sprite ID")
				}
				if e.Rarity == "R" && target == 0 && !ownedSpecies[e.CardNo] {
					target = e.CardNo
				}
				continue
			}
			if !validID21(receipt.SpriteID) || earned[receipt.SpriteID] != 0 {
				j.t.Fatal("capture did not grant a new sprite ID")
			}
			earned[receipt.SpriteID] = e.CardNo
			caught = append(caught, finishSprite15{receipt.SpriteID, e.CardNo})
			if e.Rarity == "R" && ownedSpecies[e.CardNo] {
				materials = append(materials, receipt.SpriteID)
			}
			ownedSpecies[e.CardNo] = true
		}
		var finish struct {
			ElapsedMS int
			Won       *bool
			Sprites   []finishSprite15
		}
		j.call("POST", runs13+"/"+run.RunID+"/finish", object21{"won": true}, &finish, 200)
		if finish.Won == nil || !*finish.Won || finish.ElapsedMS != 30000 || finish.Sprites == nil || !slices.Equal(finish.Sprites, caught) {
			j.t.Fatalf("run %d finish disagrees with its captures or duration", runs)
		}
		j.t.Logf("森林第 %d 局：结束回执胜利，30000 毫秒，获得 %d 只", runs, len(caught))
	}
	j.balls(4)
	j.dexState(target, "seen")
	j.timeMS.Add(1000)
	var grant struct {
		SpriteID string
		CardNo   int
	}
	j.call("POST", "/api/sprites/exchange", object21{"materialSpriteIds": materials[:3], "targetCardNo": target}, &grant, 200)
	if !validID21(grant.SpriteID) || earned[grant.SpriteID] != 0 || grant.CardNo != target {
		j.t.Fatalf("invalid exchange receipt for target %d", target)
	}
	earned[grant.SpriteID] = target
	j.dexState(target, "owned")

	want := maps.Clone(earned)
	for _, id := range materials[:3] {
		delete(want, id)
	}
	var list struct{ Sprites []sprite19 }
	j.call("GET", "/api/sprites", nil, &list, 200)
	for _, row := range list.Sprites {
		if want[row.ID] != row.No || row.No <= 0 {
			j.t.Fatal("collection includes an unexpected sprite")
		}
		delete(want, row.ID)
	}
	if len(want) != 0 {
		j.t.Fatal("collection is missing a retained or exchanged sprite")
	}
	j.t.Logf("森林 %d 局，每局核对捕获和结束回执；保留同种个体，3 只重复 R 兑换卡号 %d，图鉴 seen → owned", runs, target)
	return earned, runs
}

func Test21FreshDatabaseJourney(t *testing.T) {
	j := newJourney21(t)
	j.profile("/api/profile", nil, 0, true)
	var config struct{ StarterCards []int }
	j.call("GET", "/api/config", nil, &config, 200)
	if !slices.Equal(config.StarterCards, []int{129, 130, 132}) {
		t.Fatalf("unexpected starter choices %v", config.StarterCards)
	}
	var catalog struct{ Textbooks []content.TextbookCard }
	j.call("GET", "/api/textbooks", nil, &catalog, 200)
	if len(catalog.Textbooks) != 1 || !catalog.Textbooks[0].Open || catalog.Textbooks[0].BookID == "" {
		t.Fatal("fresh catalog must contain one open sample book")
	}
	bookID := catalog.Textbooks[0].BookID
	step := func(n int, body object21) settlementJSON10 {
		t.Helper()
		return j.profile("/api/onboarding/"+strconv.Itoa(n), body, n, false)
	}
	step(1, object21{"role": "student", "grade": float64(3)})
	step(2, object21{"bookId": bookID})
	step(3, object21{"trainerId": "green", "skinId": "classic", "nickname": "小林"})
	p := step(4, object21{"cardNo": config.StarterCards[0]})
	active, _ := p["activeSprite"].(map[string]any)
	id, _ := active["spriteId"].(string)
	starter := sprite19{id, config.StarterCards[0]}
	if !validID21(id) || active["speciesNo"] != float64(starter.No) || active["level"] != float64(1) {
		t.Fatal("step 4 did not assign the selected active sprite")
	}
	j.practice(object21{"type": "onboarding"}, 3, 30, 0, id)
	step(5, object21{})
	step(6, object21{})
	j.profile("/api/profile", nil, 6, false)
	j.balls(2)

	plan := func(completed bool) string {
		t.Helper()
		var card struct {
			Textbook       content.TextbookCard
			Unit           struct{ UnitID string }
			DayNo          int
			CompletedToday *bool
		}
		j.call("GET", "/api/plan/today", nil, &card, 200)
		if card.Textbook.BookID != bookID || card.Unit.UnitID == "" || card.DayNo != 1 || card.CompletedToday == nil || *card.CompletedToday != completed {
			t.Fatalf("unexpected plan card %+v", card)
		}
		return card.Unit.UnitID
	}
	unitID := plan(false)
	j.practice(object21{"type": "dailyPk"}, 20, 100, 2, id)
	if plan(true) != unitID {
		t.Fatal("completed plan belongs to a different unit")
	}
	j.practice(object21{"type": "vocab", "unitId": unitID, "levelNo": 1}, 30, 60, 1, id)
	var vocab struct {
		UnitID          string
		CompletedLevels int
	}
	j.call("GET", "/api/vocab/"+unitID, nil, &vocab, 200)
	if vocab.UnitID != unitID || vocab.CompletedLevels != 1 {
		t.Fatal("level 1 was not completed")
	}
	j.balls(5)
	var allowed struct{ Allowed *bool }
	j.call("GET", permission13, nil, &allowed, 200)
	if allowed.Allowed == nil || !*allowed.Allowed {
		t.Fatal("unexpected denial before parental controls")
	}
	earned, runs := j.captureAndExchange(starter)

	var settings struct{ LearningMode string }
	j.call("PUT", controlPath17, object21{"learningMode": "weekdayStudy"}, &settings, 200)
	if settings.LearningMode != "weekdayStudy" {
		t.Fatal("parent control did not save the selected learning mode")
	}
	var permission struct {
		Allowed *bool
		Reason  string
	}
	j.call("GET", permission13, nil, &permission, 200)
	if permission.Allowed == nil || *permission.Allowed || permission.Reason != "STRICT_DAY" {
		t.Fatal("permission did not reflect the weekday restriction")
	}
	var denied struct{ Error, Message, RequestID string }
	j.call("POST", runs13, nil, &denied, 403)
	if denied.Error != "STRICT_DAY" || denied.RequestID == "" || denied.Message == "" {
		t.Fatalf("unexpected rejection %q", denied.Error)
	}

	var report struct {
		Today, Last7Days period19
		TopMistakes      []mistake19
	}
	j.call("GET", reportPath19, nil, &report, 200)
	day := report.Today
	if !reflect.DeepEqual(day, report.Last7Days) || day.StudyMS != 106000 || day.FunMS != runs*30000 || day.CompletedPlanDays != 1 ||
		day.QuestionCount != 53 || day.Accuracy != 1 || !slices.Equal(day.TopCompanions, []companion19{{starter, 53}}) ||
		report.TopMistakes == nil || len(report.TopMistakes) != 0 || len(day.NewSprites) != len(earned) {
		t.Fatalf("report disagrees with 3 settled rounds, %d runs and %d grants", runs, len(earned))
	}
	for _, row := range day.NewSprites {
		if row.No <= 0 || earned[row.ID] != row.No {
			t.Fatal("report included a duplicate or unexpected grant")
		}
		delete(earned, row.ID)
	}
	j.call("POST", "/api/feedback", object21{"text": "希望增加朗读示例"}, nil, 204)
	t.Logf("家长工作日限制返回 403 STRICT_DAY；今天和七天报告均为 1 个计划日、53 题、106000 毫秒学习、%d 毫秒趣味练；文字反馈 204", day.FunMS)
}
