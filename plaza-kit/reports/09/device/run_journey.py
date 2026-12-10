#!/usr/bin/env python3
"""Run the Card 09 real-backend end-to-end journey on Xueba_Phone or Xueba_Tablet."""
import argparse
import json
import math
from pathlib import Path
import re
import select
import subprocess
import sys
import time
from urllib.request import Request, urlopen
from uuid import uuid4


def api_call(port, uid, method, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    headers = {"X-User-Id": str(uid), "X-Experiment-Group": "full"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = Request(f"http://127.0.0.1:{port}{path}", data=data, headers=headers, method=method)
    with urlopen(req, timeout=10) as resp:
        raw = resp.read()
        return json.loads(raw) if raw else {}


def prepare_account(port, uid, nickname, starter_card):
    cfg = api_call(port, uid, "GET", "/api/config")
    assert "plaza" in cfg, cfg
    prof = api_call(port, uid, "GET", "/api/profile")
    books = api_call(port, uid, "GET", "/api/textbooks")["textbooks"]
    book = next(b for b in books if b.get("open") and b.get("grade", 0) > 0)
    if not prof["newUser"] and prof.get("profile", {}).get("onboardingStep") == 6:
        return {"uid": uid, "nickname": nickname, "starter": starter_card, "bookId": book["bookId"]}
    assert prof["newUser"] is True, f"uid {uid} partially onboarded in test DB"
    steps = [
        (1, {"role": "student", "grade": book["grade"]}),
        (2, {"bookId": book["bookId"]}),
        (3, {"trainerId": "blue" if starter_card == 130 else "green", "skinId": "classic", "nickname": nickname}),
        (4, {"cardNo": starter_card}),
    ]
    for step, payload in steps:
        res = api_call(port, uid, "POST", f"/api/onboarding/{step}", payload)
        assert res["profile"]["onboardingStep"] == step, (step, res)

    session = api_call(port, uid, "POST", "/api/practice/sessions", {"type": "onboarding"})
    answers = []
    for idx, q in enumerate(session["questions"]):
        ans = {
            "stepNo": idx + 1,
            "questionId": q["questionId"],
            "type": q["type"],
            "itemId": q["itemId"],
            "elapsedMs": 1600,
        }
        if q["type"] != "PK-T1":
            ans["isCorrect"] = True
        answers.append(ans)
    sid = session["sessionId"]
    time.sleep(len(answers) * 1.65)
    api_call(port, uid, "PUT", f"/api/practice/sessions/{sid}/progress", {"steps": answers})
    api_call(port, uid, "POST", f"/api/practice/sessions/{sid}/settle")
    for step in (5, 6):
        res = api_call(port, uid, "POST", f"/api/onboarding/{step}")
        assert res["profile"]["onboardingStep"] == step, (step, res)

    sprites = api_call(port, uid, "GET", "/api/sprites")["sprites"]
    balls = api_call(port, uid, "GET", "/api/balls")
    assert len(sprites) == 1 and sprites[0]["speciesNo"] == starter_card
    assert balls["advanced"] >= 2, balls
    return {"uid": uid, "nickname": nickname, "starter": starter_card, "bookId": book["bookId"]}


def pg_query(container, sql):
    return subprocess.check_output(
        ["docker", "exec", "-i", container, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-U", "fun", "-d", "fun"],
        input=sql.encode(),
        timeout=15,
    ).decode().strip()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("android", type=Path)
    parser.add_argument("serial")
    parser.add_argument("role", choices=["phone", "tablet"])
    parser.add_argument("output", type=Path)
    parser.add_argument("--api-port", type=int, default=18081)
    parser.add_argument("--ws-port", type=int, default=18090)
    parser.add_argument("--db-container", default="plaza09-pg")
    parser.add_argument("--bots-bin", type=Path, required=True)
    parser.add_argument("--uid", type=int)
    args = parser.parse_args()

    assert re.fullmatch(r"emulator-\d+", args.serial)
    sys.path.insert(0, str(args.android.resolve() / "tools"))
    from f03_practice_check import Device, PACKAGE
    from f03_startup_check import sign_in, use_debug_endpoint
    from f04_device import eventually, launch, view
    from f05_album_device import element
    from f06_device_check import Device as NativeDevice, check_game_errors, first_frame, wait_for

    device = Device(args.serial)
    native = NativeDevice(args.serial)
    device.dump = f"/data/local/tmp/plaza09-{args.role}-{uuid4().hex}.xml"
    out = args.output
    out.mkdir(parents=True, exist_ok=True)

    role = args.role
    uid = args.uid or (90901 if role == "phone" else 90902)
    nickname = "小禾" if role == "phone" else "小石"
    starter = 130 if role == "phone" else 129
    expected_screen = (2340, 1080) if role == "phone" else (1600, 1200)
    service_name = PACKAGE + "/cn.xueba.client.game.GameHostService"
    cmd_file = "files/plaza09-cmd.txt"
    cmd_seq = 0

    def shot(name):
        dims = native.screenshot(out / f"{role}-{name}.png")
        assert dims == expected_screen, f"expected {expected_screen}, got {dims}"
        return dims

    def read_state(pid):
        raw = native.run("logcat", "-d", "--pid=" + pid, "-e", "PLAZA09_STATE", "-v", "raw", "-t", "50")
        for line in reversed(raw.decode(errors="replace").splitlines()):
            if "PLAZA09_STATE {" in line:
                return json.loads(line.split("PLAZA09_STATE ", 1)[1])
        return {}

    def until(pid, desc, predicate, timeout=75):
        end = time.monotonic() + timeout
        last = {}
        while time.monotonic() < end:
            last = read_state(pid)
            if last and predicate(last):
                return last
            if last.get("panel") == "LevelUp":
                native.shell("input", "keyevent", "KEYCODE_1")
            time.sleep(0.14)
        raise AssertionError(f"{role} timed out waiting for {desc}: {last}")

    def tap_game(pid, name):
        s = until(pid, f"point {name}", lambda r: name in r.get("points", {}))
        x, y = s["points"][name]
        native.shell("input", "tap", str(x), str(y))
        return s

    def send_cmd(pid, action):
        nonlocal cmd_seq
        cmd_seq += 1
        val = f"{action}-{cmd_seq}"
        device.run("shell", f"run-as {PACKAGE} sh -c 'echo {val} > {cmd_file}'")
        return until(pid, f"cmd {val}", lambda r: r.get("lastCommand") == val)

    def host_bound():
        info = native.shell("dumpsys", "activity", "services", service_name)
        return "ConnectionRecord" in info and (PACKAGE + ":game") in info

    def read_events(main_pid):
        lines = native.run("logcat", "-d", "--pid=" + main_pid, "-v", "raw", "-s", "XuebaEvents:I").decode().splitlines()
        return [l.strip() for l in lines if l.strip().startswith(("plaza_", "fun_"))]

    account = prepare_account(args.api_port, uid, nickname, starter)
    avd_name = native.shell("getprop", "ro.boot.qemu.avd_name")
    print(f"[Plaza09] {role} on {avd_name} ({args.serial}), uid={uid}", flush=True)

    native.run("reverse", f"tcp:{args.api_port}", f"tcp:{args.api_port}")
    native.run("reverse", f"tcp:{args.ws_port}", f"tcp:{args.ws_port}")
    native.shell("input", "keyevent", "KEYCODE_WAKEUP")
    native.shell("wm", "dismiss-keyguard")

    bot = subprocess.Popen(
        [str(args.bots_bin), "-url", f"http://127.0.0.1:{args.api_port}", "-count", "1", "-duration", "6m"],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        assert select.select([bot.stdout], [], [], 25)[0], "companion bot did not become ready"
        bot_ready = json.loads(bot.stdout.readline())
        assert bot_ready.get("event") == "ready" and bot_ready.get("bots") == 1, bot_ready

        with use_debug_endpoint(device, f"http://127.0.0.1:{args.api_port}"):
            native.run("logcat", "-c")
            # 1. 登录 -> 主页
            launch(device)
            sign_in(device, str(uid), "full")
            view(device, "今日学习计划")
            main_pid = native.pid(PACKAGE)
            assert main_pid

            # 2. 准备页
            device.click("趣味练")
            view(device, "我的球")
            view(device, "进入广场")
            time.sleep(0.5)
            shot("01-preparation")

            # 3. 进入广场
            t_tap = time.monotonic()
            device.click("进入广场")
            game_pid = first_frame(native, PACKAGE + ":game")
            first_frame_ms = round((time.monotonic() - t_tap) * 1000)
            assert game_pid != main_pid
            wait_for("GameHostService bound", host_bound)
            plaza_in = until(
                game_pid,
                "live plaza welcome with companion bot",
                lambda r: r.get("joinCount") == 1
                and r.get("actors", 0) >= 2
                and (r.get("count") or "").replace(" ", "") == f"{r.get('actors')}/20"
                and r.get("pose") is not None,
            )
            welcome_ms = round((time.monotonic() - t_tap) * 1000)
            wait_for("loading overlay gone", lambda: "id/loading_woods" not in native.shell("dumpsys", "activity", "top"), 20)
            time.sleep(0.7)
            shot("02-plaza")

            # 4. 走动
            pose_before = dict(plaza_in["pose"])
            jx, jy = plaza_in["points"]["Touch-move"]
            native.shell("input", "swipe", str(jx), str(jy), str(jx + 115), str(jy - 45), "1700")
            plaza_walked = until(
                game_pid,
                "player walked >= 100cm in plaza",
                lambda r: r.get("pose")
                and math.hypot(r["pose"]["x"] - pose_before["x"], r["pose"]["z"] - pose_before["z"]) >= 100,
            )
            walk_distance_cm = round(
                math.hypot(
                    plaza_walked["pose"]["x"] - pose_before["x"],
                    plaza_walked["pose"]["z"] - pose_before["z"],
                ),
                1,
            )

            # 5. 匹配 -> 1.5s 过场 -> 森林
            tap_game(game_pid, "匹配")
            until(game_pid, "matching transition before forest start", lambda r: "匹配中" in r.get("points", {}) and r.get("startCount") == 0)
            shot("03-matching")

            forest_in = until(game_pid, "forest opened", lambda r: r.get("forest") and r.get("startCount") == 1)
            run_opened_at = time.monotonic()
            if forest_in.get("panel") == "FunTutorial":
                tap_game(game_pid, "Continue")
            until(game_pid, "forest HUD active", lambda r: r.get("forest") and r.get("panel") == "")
            time.sleep(0.6)
            shot("04-forest")

            # 6. 捕获（满 30 秒服务端开局门限后开笼投高级球）
            send_cmd(game_pid, "cage0")
            remaining_gate = 31.0 - (time.monotonic() - run_opened_at)
            if remaining_gate > 0:
                time.sleep(remaining_gate)
            for _ in range(8):
                st = read_state(game_pid)
                if st.get("panel") == "FunChoice":
                    break
                tap_game(game_pid, "Touch-interact")
                time.sleep(0.6)
            until(game_pid, "FunChoice capture panel", lambda r: r.get("panel") == "FunChoice")
            tap_game(game_pid, "Ball-advanced")
            until(game_pid, "FunHit capture result", lambda r: r.get("panel") in ("FunHit", "FunPity"))
            time.sleep(0.8)
            shot("05-capture")
            sprites_after = api_call(args.api_port, uid, "GET", "/api/sprites")["sprites"]
            captured = next(s for s in sprites_after if s["sourceType"] == "capture")
            tap_game(game_pid, "Continue")
            until(game_pid, "capture panel closed", lambda r: r.get("forest") and r.get("panel") == "")

            # 7. 结算（手机走击败守护者 + 传送门通关胜利；平板走战败结算核对三按钮）
            win = role == "phone"
            if win:
                send_cmd(game_pid, "boss")
                for _ in range(6):
                    tap_game(game_pid, "Touch-interact")
                    time.sleep(0.65)
                    if read_state(game_pid).get("boss") != "exploring":
                        break
                send_cmd(game_pid, "guardian")
                until(game_pid, "guardian capture offer", lambda r: "Ball-normal" in r.get("points", {}), timeout=100)
                tap_game(game_pid, "Ball-normal")
                until(game_pid, "guardian throw resolved", lambda r: "Continue" in r.get("points", {}), timeout=30)
                tap_game(game_pid, "Continue")
                until(game_pid, "guardian panel closed", lambda r: r.get("forest") and r.get("panel") == "")
                send_cmd(game_pid, "portal")
                for _ in range(10):
                    st = until(
                        game_pid,
                        "portal ready or finishing",
                        lambda r: r.get("finishCount", 0) >= 1
                        or r.get("panel") in ("FunVictory", "FunFinishing")
                        or (r.get("panel") == "" and r.get("nearest") == "portal"),
                    )
                    if st.get("finishCount", 0) >= 1 or st.get("panel") in ("FunVictory", "FunFinishing"):
                        break
                    px, py = st["points"]["Touch-interact"]
                    native.shell("input", "tap", str(px), str(py))
                    time.sleep(0.75)
                settlement_panel = "FunVictory"
                expected_buttons = ["再来一局", "回广场"]
            else:
                send_cmd(game_pid, "defeat")
                settlement_panel = "FunDefeat"
                expected_buttons = ["再来一局", "回广场", "带它去学习"]

            settle_state = until(
                game_pid,
                settlement_panel,
                lambda r: r.get("panel") == settlement_panel and r.get("finishCount") == 1,
            )
            actual_buttons = sorted(set(settle_state["points"]) & {"再来一局", "回广场", "带它去学习"})
            assert actual_buttons == expected_buttons, (actual_buttons, expected_buttons)
            time.sleep(0.8)
            shot("06-settlement")

            # 8. 回广场
            tap_game(game_pid, "回广场")
            rejoined = until(
                game_pid,
                "returned to live plaza",
                lambda r: not r.get("forest")
                and r.get("joinCount") == 2
                and r.get("actors", 0) >= 2
                and (r.get("count") or "").replace(" ", "") == f"{r.get('actors')}/20",
            )
            assert native.pid(PACKAGE + ":game") == game_pid and host_bound()
            time.sleep(0.7)
            shot("07-returned-plaza")

            # 9. 返回主页 & 核对卡册与数据库记账
            tap_game(game_pid, "返回")
            view(device, "今日学习计划")
            wait_for("game process exited cleanly", lambda: not native.pid(PACKAGE + ":game"))
            wait_for("GameHostService unbound", lambda: not host_bound())
            check_game_errors(native, game_pid)
            assert native.pid(PACKAGE) == main_pid
            shot("08-returned-home")

            # Check captured sprite visible in native Sprite Album
            device.click("精灵卡册")
            element(device, "album_sprite_" + captured["spriteId"])
            shot("09-captured-album")
            device.tap(element(device, "album_back"))
            view(device, "今日学习计划")

            # Wait for plaza-server final usage report of 2nd plaza session to settle in PostgreSQL
            eventually(
                lambda: pg_query(
                    args.db_container,
                    f"SELECT count(*) FROM fp.fp_plaza_session WHERE user_id={uid} AND status='ended' AND ended_at IS NOT NULL",
                )
                == "2",
                "two ended plaza sessions in PostgreSQL",
            )
            plaza_ms = int(
                pg_query(args.db_container, f"SELECT COALESCE(sum(counted_ms),0) FROM fp.fp_plaza_session WHERE user_id={uid}")
            )
            daily_row = pg_query(
                args.db_container, f"SELECT fun_ms, fun_run_count FROM fp.fp_user_daily WHERE user_id={uid}"
            ).split("|")
            daily_fun_ms, daily_runs = int(daily_row[0]), int(daily_row[1])
            report_today = api_call(args.api_port, uid, "GET", "/api/parent/report?range=7d")["today"]
            telemetry = read_events(main_pid)

            assert plaza_ms > 0 and daily_fun_ms > plaza_ms and daily_runs == 1, (plaza_ms, daily_fun_ms, daily_runs)
            assert report_today["funMs"] == daily_fun_ms, (report_today, daily_fun_ms)

            summary = {
                "role": role,
                "avd": avd_name,
                "serial": args.serial,
                "screen": list(expected_screen),
                "build": "probe-debug-apk (same signature as app-debug.apk, with observe.js for 3D forest navigation)",
                "account": account,
                "entry_first_frame_ms": first_frame_ms,
                "entry_welcome_ms": welcome_ms,
                "initial_room_id": plaza_in["roomId"],
                "initial_room_count": plaza_in["count"],
                "walk_pose_before": pose_before,
                "walk_pose_after": plaza_walked["pose"],
                "walk_distance_cm": walk_distance_cm,
                "captured_sprite": {
                    "spriteId": captured["spriteId"],
                    "speciesNo": captured["speciesNo"],
                    "sourceType": captured["sourceType"],
                },
                "settlement_panel": settlement_panel,
                "settlement_buttons": actual_buttons,
                "rejoined_room_id": rejoined["roomId"],
                "rejoined_room_count": rejoined["count"],
                "same_game_pid_across_roundtrip": True,
                "host_bound_during_game": True,
                "host_unbound_after_exit": True,
                "accounting": {
                    "ended_plaza_sessions": 2,
                    "plaza_counted_ms": plaza_ms,
                    "daily_total_fun_ms": daily_fun_ms,
                    "daily_fun_runs": daily_runs,
                    "parent_report_today_fun_ms": report_today["funMs"],
                },
                "events": telemetry,
            }
            (out / f"{role}-journey.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n")
            print(f"[Plaza09] {role} OK:", json.dumps(summary["accounting"], ensure_ascii=False), flush=True)
    finally:
        if bot.poll() is None:
            bot.terminate()
            try:
                bot.wait(timeout=8)
            except subprocess.TimeoutExpired:
                bot.kill()
        native.shell("am", "force-stop", PACKAGE, check=False)
        native.shell("run-as", PACKAGE, "rm", "-f", cmd_file, check=False)
        native.shell("rm", "-f", device.dump, check=False)


if __name__ == "__main__":
    main()
