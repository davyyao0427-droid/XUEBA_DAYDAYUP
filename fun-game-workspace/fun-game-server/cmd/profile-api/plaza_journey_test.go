package main

import (
	"context"
	"testing"
	"time"

	"xueba.local/server/internal/platform/clock"
	"xueba.local/server/internal/testdb"
)

func TestPlaza05FreshDatabaseJourney(t *testing.T) {
	plazaTestDeps(t)
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	db := testdb.New(t)
	book := testdb.ReadTextbook(t, "../../config/content/example-textbook.json")
	if testdb.ImportTextbook(t, db, book) != 1 {
		t.Fatal("expected the first textbook import on a fresh database")
	}

	const user = 5
	live := startLivePlaza(t, ctx, db, 5, user)
	j := journey21{t: t, url: live.url, client: live.client, uid: user}
	t.Log("全新 PostgreSQL 库已迁移，教材版本为 1；profile-api 和 plaza-server 均已就绪")
	j.profile("/api/profile", nil, 0, true)
	j.profile("/api/onboarding/1", object21{"role": "student", "grade": float64(3)}, 1, false)
	j.profile("/api/onboarding/2", object21{"bookId": book.BookID}, 2, false)
	j.profile("/api/onboarding/3", object21{"trainerId": "green", "skinId": "classic", "nickname": "小林"}, 3, false)
	p := j.profile("/api/onboarding/4", object21{"cardNo": 129}, 4, false)
	active, _ := p["activeSprite"].(map[string]any)
	spriteID, _ := active["spriteId"].(string)
	if !validID21(spriteID) || active["speciesNo"] != float64(129) {
		t.Fatal("onboarding did not grant and select the requested starter")
	}
	t.Log("本地新账号完成首登步骤 1–4，已获得并出战 129 号精灵")

	// Use real production quota options without spending 15 wall-clock minutes.
	// The fixture represents past play. Only the live session can take it over
	// the threshold. Keep setup, accounting and re-entry on the same Shanghai day.
	now := clock.Clock{}.Now()
	midnight := time.Date(now.Year(), now.Month(), now.Day()+1, 0, 0, 0, 0, now.Location())
	if left := time.Until(midnight); left < 20*time.Second {
		time.Sleep(left)
	}
	const dailyMinutes, priorRuns = 15, 1
	const limitMS = int64(dailyMinutes * 60 * 1000)
	const priorMS = limitMS - 50
	day := clock.Day(time.Now())
	_, err := db.Exec(ctx, `INSERT INTO fp.fp_user_daily(user_id,day,fun_ms,fun_run_count)
		VALUES ($1,$2,$3,$4)`, user, day, priorMS, priorRuns)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("测试历史用量 %d 毫秒、%d 局，距默认最低额度还差 %d 毫秒", priorMS, priorRuns, limitMS-priorMS)
	beforeJoin := time.Now()
	info, ws, welcome := live.join(t, ctx, user)
	if welcome.StayMS != 0 {
		t.Fatalf("new account received stay limit %d ms", welcome.StayMS)
	}
	t.Log("进入接口返回 200，凭一次性口令连接 WebSocket，welcome 的房间与申请一致")
	verifyLivePlazaMove(t, ws, ws, welcome)
	t.Log("服务端快照确认本席位移动了 3 厘米，朝向和移动状态一致")
	if err := ws.WriteJSON(object21{"t": "leave"}); err != nil {
		t.Fatal(err)
	}
	var credited int64
	awaitPlaza(t, "final usage report for voluntary leave", func() bool {
		var ended bool
		err := db.QueryRow(ctx, `SELECT counted_ms,status='ended' AND ended_at IS NOT NULL
			FROM fp.fp_plaza_session WHERE user_id=$1 AND session_id=$2`, user, info.SessionID).Scan(&credited, &ended)
		if err != nil {
			t.Fatal(err)
		}
		return ended
	})
	var totalMS int64
	var runs int
	err = db.QueryRow(ctx, `SELECT fun_ms,fun_run_count FROM fp.fp_user_daily WHERE user_id=$1 AND day=$2`,
		user, day).Scan(&totalMS, &runs)
	if err != nil || credited < 150 || credited > time.Since(beforeJoin).Milliseconds()+1 ||
		totalMS-priorMS != credited || totalMS < limitMS || runs != priorRuns {
		t.Fatalf("leave accounting: credited=%d, daily=%d, runs=%d, error=%v", credited, totalMS, runs, err)
	}
	t.Logf("主动离开已结束会话，fun_ms 增量 %d 毫秒等于会话累计值，fun_run_count 增量为 0", credited)

	var saved struct {
		LearningMode    string
		FunDailyMinutes int
	}
	j.call("PUT", controlPath17, object21{"learningMode": "custom", "funDailyMinutes": dailyMinutes}, &saved, 200)
	if saved.LearningMode != "custom" || saved.FunDailyMinutes != dailyMinutes {
		t.Fatal("parent control receipt did not reflect the requested quota")
	}
	t.Log("家长通过设置接口保存了每日 15 分钟的趣味练时长限制")
	var denied struct{ Error string }
	j.call("POST", plazaJoin, object21{}, &denied, 403)
	if denied.Error != "FUN_TIME_USED_UP" {
		t.Fatalf("unexpected re-entry rejection: %q", denied.Error)
	}
	var sessions int
	err = db.QueryRow(ctx, "SELECT count(*) FROM fp.fp_plaza_session WHERE user_id=$1", user).Scan(&sessions)
	if err != nil || sessions != 1 {
		t.Fatalf("rejected entry created another session: count=%d, err=%v", sessions, err)
	}
	t.Log("再次进入返回 403 FUN_TIME_USED_UP，数据库中仍仅有首次入场的会话")
}
