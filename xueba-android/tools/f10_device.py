#!/usr/bin/env python3
"""F10 fresh-account journey on a local Go profile-api and disposable PostgreSQL container."""
import argparse
from contextlib import contextmanager
from datetime import datetime
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import struct
import subprocess
from threading import Event, Thread
import time
from urllib.request import Request, urlopen
from uuid import uuid4
from zoneinfo import ZoneInfo

from f03_practice_check import Device, PACKAGE, bounds, label, tag
from f03_startup_check import sign_in, temporary_source
from f04_device import eventually, shot, view
from f05_album_device import dialog_action
from f06_device_check import Device as ForestDevice, check_game_errors, first_frame
from f08_device import Forest, clear_command
from f09_device import back, element, parent, scroll_to, tap
from f10_event_check import journey_events


@contextmanager
def measured_startup(port):
    # Hold the first genuine config read until the short-lived P01-a has been recorded.
    # The Go API handles every request. Relay its status, JSON body and request ID.
    release = Event()

    class Relay(BaseHTTPRequestHandler):
        def forward(self):
            if self.path == "/api/config":
                release.wait(5)
            size = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(size) if size else None
            target = HTTPConnection("127.0.0.1", port, timeout=30)
            try:
                headers = {k: v for k, v in self.headers.items() if k.lower() not in ("host", "connection")}
                target.request(self.command, self.path, body, headers)
                response = target.getresponse()
                data = response.read()
                self.send_response(response.status)
                self.send_header("Content-Type", response.getheader("Content-Type", "application/json"))
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Connection", "close")
                if response.getheader("X-Request-Id"):
                    self.send_header("X-Request-Id", response.getheader("X-Request-Id"))
                self.end_headers()
                self.wfile.write(data)
            finally:
                target.close()

        do_GET = do_POST = do_PUT = forward

        def log_message(self, *_):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Relay) as srv:
        worker = Thread(target=srv.serve_forever, daemon=True)
        worker.start()
        try:
            yield srv.server_port, release
        finally:
            release.set()
            srv.shutdown()
            worker.join()


class LocalAccount:
    def __init__(self, port, database):
        # The seed grants use a disposable database explicitly named for F10.
        self.uid = 10000000 + uuid4().int % 800000000
        self.port = port
        self.database = database

    def sql(self, statement):
        return subprocess.check_output(["docker", "exec", "-i", self.database,
            "psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-U", "fun", "-d", "fun"],
            input=statement.encode(), timeout=15).decode().strip()

    def get(self, path):
        req = Request(f"http://127.0.0.1:{self.port}{path}", headers={"X-User-Id": str(self.uid)})
        with urlopen(req, timeout=8) as resp:
            return json.load(resp)

    def practice(self, kind, field):
        assert kind in ("onboarding", "dailyPk", "vocab") and field in ("questions", "settlement_result")
        def value():
            return self.sql(f"SELECT {field} FROM fp.fp_practice_session WHERE user_id={self.uid} AND type='{kind}'")
        eventually(value, kind + " " + field)
        return json.loads(value())

    def prepare_exchange(self):
        # The first day's single capture cannot supply three duplicate R cards. Grant the
        # three spare individuals for the starter species and one sighting only in this test DB.
        owned = self.get("/api/sprites")["sprites"]
        starter = next(s["speciesNo"] for s in owned if s["sourceType"] == "starter")
        cards = self.get("/api/sprites/dex")["cards"]
        species = {s["speciesNo"] for s in owned}
        target = next(c for c in cards if c["rarity"] == "R" and c["no"] not in species)
        materials = [uuid4().hex for _ in range(3)]
        sql = ["BEGIN;"]
        for sid in materials:
            sql.append(f"""INSERT INTO fp.fp_sprite(sprite_id,user_id,species_no,source_type,source_ref,obtained_at)
                VALUES ('{sid}',{self.uid},{starter},'event','f10-{sid}',now());""")
        sql.append(f"""INSERT INTO fp.fp_sprite_dex(user_id,species_no,first_seen_at)
            VALUES ({self.uid},{target['no']},now()) ON CONFLICT DO NOTHING; COMMIT;""")
        self.sql("\n".join(sql))
        return set(materials), target


def actions(q):
    # Different positions can carry an identical word chunk. Use each tile only once.
    available = list(enumerate(q.get("options", [])))
    indices = []
    for answer in q.get("answer", []):
        tile = next(t for t in available if t[1] == answer)
        indices.append(tile[0])
        available.remove(tile)
    kind = q["type"]
    if kind == "PK-T1":
        return [f"flip_{i}" for i in range(1, len(q["cards"]))]
    if kind in ("PK-T3", "PK-T5"):
        return [key for left, right in enumerate(indices) for key in (f"left_{left}", f"right_{right}")]
    if kind == "PK-T7":
        return [f"token_{i}" for i in indices]
    return [f"option_{indices[0]}"]


def answer(d, q, index, count, out, feedback=None):
    keys = actions(q)
    if feedback == "P18-b":
        keys[0] = f"option_{(int(keys[0].split('_')[1]) + 1) % len(q['options'])}"
    _, nodes = d.wait(lambda n: label(n, f"{index} / {count}"), f"{index}/{count}")
    for pos, key in enumerate(keys):
        target = next((n for n in nodes if tag(n, key) and n.get("enabled") == "true"), None)
        if target is None:
            target, nodes = d.wait(lambda n: tag(n, key) and n.get("enabled") == "true", key)
        if pos == 0:
            time.sleep(1.8)  # Full attention time, outside the previous question's feedback animation.
        if feedback and key == keys[-1]:
            l,t,r,b = bounds(target)
            # Capture on the guest to keep host transfer / PNG compression outside the tap-to-frame interval.
            png = d.run("exec-out", f"input tap {(l+r)//2} {(t+b)//2} >/dev/null; sleep .22; screencap -p")
            assert png.startswith(b"\x89PNG")
            (out / (feedback + ".png")).write_bytes(png)
        else:
            d.tap(target)
    progress = f"{index + 1}/{count}" if index < count else "repeat"
    print(f"F10 {q['type']} {progress}", flush=True)


def round_ui(d, account, kind, out):
    questions = account.practice(kind, "questions")
    total = {"onboarding":3, "dailyPk":20, "vocab":30}[kind]
    assert len(questions) == total
    wrong = None
    right = False
    for i,q in enumerate(questions):
        feedback = None
        if kind == "dailyPk" and len(actions(q)) == 1 and q["type"] in ("PK-T2", "PK-T4"):
            if wrong is None:
                feedback, wrong = "P18-b", q
            elif not right:
                feedback, right = "P18-a", True
        answer(d, q, i, total, out, feedback)
    if wrong:
        answer(d, wrong, total, total, out)
    receipt = account.practice(kind, "settlement_result")
    assert receipt["valid"] and receipt["xp"] > 0, receipt
    return receipt


def start(d, account, out, release):
    result = d.run("shell", "am", "start", "-S", "-W", "-n", f"{PACKAGE}/cn.xueba.client.MainActivity").decode()
    assert "Status: ok" in result and "LaunchState: COLD" in result, result
    cold = int(re.search(r"TotalTime: (\d+)", result)[1])
    view(d, "登录")
    sign_in(d, str(account.uid), "full")
    time.sleep(.55)
    shot(d, out, "P01-a")
    release.set()
    tap(d, "f09_role_student")
    tap(d, "f09_grade_4")
    tap(d, "f09_identity_confirm")
    tap(d, "f09_book_confirm")
    tap(d, "f09_trainer_confirm")
    tap(d, "f09_starter_130")
    tap(d, "f09_starter_confirm")
    tap(d, "f09_celebration_start")
    round_ui(d, account, "onboarding", out)
    tap(d, "f09_practice_continue")
    tap(d, "f09_fun_prompt_start")
    view(d, "×2")
    back(d)
    view(d, "去学习 PK")
    shot(d, out, "onboarding-home")
    assert account.get("/api/profile")["profile"]["onboardingStep"] == 6
    assert len(account.get("/api/sprites")["sprites"]) == 1
    return cold


def study(d, account, out):
    tap(d, "去学习 PK")
    receipt = round_ui(d, account, "dailyPk", out)
    assert receipt["levelAfter"] > receipt["levelBefore"] and receipt["checkedIn"], receipt
    view(d, "返回")
    shot(d, out, "pk-level-up")
    tap(d, "返回")
    view(d, "太棒了")
    shot(d, out, "check-in")
    tap(d, "太棒了")
    view(d, "再来一局 PK")
    tap(d, "学习总览")
    tap(d, "f05_hub_vocab")
    tap(d, "f05_level_1")
    view(d, "翻卡学词")
    shot(d, out, "vocabulary-guide")
    for _ in range(10):
        tap(d, "f05_guide_next")
    vocab = round_ui(d, account, "vocab", out)
    assert vocab["xp"] == 60, vocab
    view(d, "返回关卡")
    shot(d, out, "vocabulary-result")
    tap(d, "返回关卡")
    tap(d, "f05_vocab_back")
    tap(d, "返回主页")


def forest(d, account, serial, out):
    clear_command(d)
    tap(d, "趣味练")
    start_button = element(d, "开始")
    shot(d, out, "forest-preparation")
    start = time.monotonic()
    d.tap(start_button)
    game = ForestDevice(serial)
    pid = first_frame(game, PACKAGE + ":game")
    duration = round((time.monotonic() - start) * 1000)
    forest_ui = Forest(serial, out)
    forest_ui.panel("FunTutorial")
    forest_ui.tap("Continue")
    forest_ui.command("cage0")
    # The regular game and Go server each enforce 30 seconds since this run started.
    time.sleep(max(0, 33 - (time.monotonic()-start) + duration/1000))
    forest_ui.open_site("cage", "FunChoice")
    forest_ui.tap("Ball-advanced")
    forest_ui.shot("FunHit", "capture")
    caught = next(s for s in account.get("/api/sprites")["sprites"] if s["sourceType"] == "capture")
    forest_ui.tap("Continue")
    forest_ui.panel(None)
    game.shell("input", "keyevent", "KEYCODE_BACK")
    forest_ui.panel("Pause")
    forest_ui.tap("ExitForest")
    forest_ui.panel("FunExit")
    check_game_errors(game, pid)
    forest_ui.tap("Return")
    view(d, "今日学习计划")
    return duration, caught["spriteId"]


def album(d, account, out, caught):
    materials, target = account.prepare_exchange()
    tap(d, "精灵卡册")
    element(d, "album_sprite_" + caught)
    shot(d, out, "captured-album")
    tap(d, "album_tab_dex")
    element(d, "album_capture_rules")
    tap(d, "album_tab_exchange")
    tap(d, "album_rarity_R")
    # The album reserves one individual of each species. Select the enabled test grants.
    for sid in sorted(materials):
        tap(d, "album_material_" + sid)
    tap(d, "album_target_" + str(target["no"]))
    tap(d, "album_exchange")
    view(d, "兑换后不能撤销")
    shot(d, out, "exchange-confirm")
    dialog_action(d, "确认兑换")
    view(d, "已获得 " + target["name"])
    shot(d, out, "exchange-result")
    tap(d, "知道了")
    owned = account.get("/api/sprites")["sprites"]
    assert not materials.intersection(s["spriteId"] for s in owned)
    reward = next(s["spriteId"] for s in owned if s["sourceType"] == "exchange" and s["speciesNo"] == target["no"])
    tap(d, "album_tab_mine")
    element(d, "album_sprite_" + reward)
    tap(d, "album_back")


def family(d, account, out):
    tap(d, "家长中心")
    parent(d)
    now = datetime.now(ZoneInfo("Asia/Shanghai"))
    if now.weekday() < 5:
        tap(d, "f09_mode_weekdayStudy")
    else:
        # The custom window is initially 18:00–20:00. Choose a short window
        # elsewhere if the test currently runs in either of those two hours.
        tap(d, "去设置")
        d.tap(scroll_to(d, "f09_window"))
        if now.hour in (18,19):
            for field, hour in (("开始时间", "01"), ("结束时间", "02")):
                tap(d, field)
                tap(d, "toggle_mode")
                edit = element(d, "input_hour")
                d.tap(edit)
                d.run("shell", "input", "keycombination", "KEYCODE_CTRL_LEFT", "KEYCODE_A")
                d.run("shell", "input", "text", hour)
                tap(d, "button1")
        tap(d, "f09_parent_save")
    eventually(lambda: account.get("/api/fun/permission")["allowed"] is False, "real Go restriction")
    tap(d, "f09_parent_back")
    view(d, "再来一局 PK")
    view(d, "🔒")
    shot(d, out, "P07-c")
    tap(d, "趣味练")
    view(d, "现在还不能玩哦")
    shot(d, out, "forest-denied")
    tap(d, "修改学习模式")
    parent(d)
    tap(d, "f09_nav_report")
    tap(d, "今天")
    report = account.get("/api/parent/report?range=7d")["today"]
    assert report["questionCount"] == 54 and report["completedPlanDays"] == 1 and report["funMs"] > 0, report
    view(d, str(report["questionCount"]) + " 道")
    shot(d, out, "parent-report")
    return report


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("serial", type=str)
    p.add_argument("role", choices=("phone", "tablet"))
    p.add_argument("output", type=Path)
    p.add_argument("--port", type=int, default=18091)
    p.add_argument("--database", default="f10-xueba-pg")
    args = p.parse_args()
    if not re.fullmatch(r"emulator-\d+",args.serial) or not re.fullmatch(r"f10-xueba-pg(?:-\d+)?",args.database):
        p.error("Use a dedicated local emulator and F10 temporary database")
    account = LocalAccount(args.port, args.database)
    assert account.get("/readyz")["ok"] and account.get("/api/profile")["newUser"]
    out = args.output
    out.mkdir(parents=True, exist_ok=True)
    d = Device(args.serial)
    d.dump = "/data/local/tmp/f10-" + uuid4().hex + ".xml"
    d.run("shell", "input", "keyevent", "KEYCODE_WAKEUP")
    d.run("shell", "wm", "dismiss-keyguard")
    print(f"F10 {args.role} fresh user {account.uid}", flush=True)
    try:
        with measured_startup(args.port) as (port, release), temporary_source(d, port), journey_events(d):
            cold = start(d, account, out, release)
            with (out / "P01-a.png").open("rb") as png:
                width, height = struct.unpack(">II", png.read(24)[16:24])
            assert (width, height) == {"phone": (2340, 1080), "tablet": (1600, 1200)}[args.role]
            study(d, account, out)
            fun, caught = forest(d, account, args.serial, out)
            album(d, account, out, caught)
            report = family(d, account, out)
            metrics = dict(role=args.role, coldStartActivityMs=cold, preparationTapToForestFrameMs=fun,
                todayQuestions=report["questionCount"], completedPlanDays=report["completedPlanDays"],
                studyMs=report["studyMs"], funMs=report["funMs"])
        (out / "metrics.json").write_text(json.dumps(metrics, indent=2) + "\n")
        print("F10 OK", metrics, flush=True)
    finally:
        clear_command(d)
        d.run("shell", "rm", "-f", d.dump)


if __name__ == "__main__":
    main()
