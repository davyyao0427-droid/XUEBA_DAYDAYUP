#!/usr/bin/env python3
"""Verify Card 09 delivered debug APK, 20-player full room, 1-min parent limit, and 4 fault scenarios."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import select
import signal
import socket
import socketserver
import subprocess
import sys
import threading
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4
from zipfile import ZipFile


def api_call(port, uid, method, path, body=None, token=None):
    data = None if body is None else json.dumps(body).encode()
    headers = {"X-User-Id": str(uid), "X-Experiment-Group": "full"}
    if token:
        headers["X-Internal-Token"] = token
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = Request(f"http://127.0.0.1:{port}{path}", data=data, headers=headers, method=method)
    with urlopen(req, timeout=10) as resp:
        raw = resp.read()
        return json.loads(raw) if raw else {}


def prepare_account(port, uid, nickname, starter_card=130):
    prof = api_call(port, uid, "GET", "/api/profile")
    books = api_call(port, uid, "GET", "/api/textbooks")["textbooks"]
    book = next(b for b in books if b.get("open") and b.get("grade", 0) > 0)
    if not prof["newUser"] and prof.get("profile", {}).get("onboardingStep") == 6:
        return {"uid": uid, "nickname": nickname, "starter": starter_card}
    steps = [
        (1, {"role": "student", "grade": book["grade"]}),
        (2, {"bookId": book["bookId"]}),
        (3, {"trainerId": "blue", "skinId": "classic", "nickname": nickname}),
        (4, {"cardNo": starter_card}),
    ]
    for step, payload in steps:
        res = api_call(port, uid, "POST", f"/api/onboarding/{step}", payload)
        assert res["profile"]["onboardingStep"] == step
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
        assert res["profile"]["onboardingStep"] == step
    return {"uid": uid, "nickname": nickname, "starter": starter_card}


def pg_query(container, sql):
    return subprocess.check_output(
        ["docker", "exec", "-i", container, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-U", "fun", "-d", "fun"],
        input=sql.encode(),
        timeout=15,
    ).decode().strip()


def verify_regular_apk(apk_path, native, package):
    size_bytes = apk_path.stat().st_size
    with ZipFile(apk_path) as zf:
        bad = zf.testzip()
        assert bad is None, f"corrupt zip entry: {bad}"
        names = set(zf.namelist())
        assert "assets/xueba-forest-host" in names, "missing host marker"
        assert not any("observe" in n.lower() for n in names if n.startswith("assets/")), "test observer found in regular APK"
        main_js = zf.read("assets/main.js")
        assert b"observe" not in main_js.lower(), "observer reference found in assets/main.js"
        settings = json.loads(zf.read("assets/src/settings.json"))
        assert settings.get("CocosEngine") == "3.8.8"
        assert settings.get("launch", {}).get("launchScene") == "db://assets/scenes/Explore.scene"
        with zf.open("lib/arm64-v8a/libcocos.so") as so:
            hdr = so.read(20)
            assert hdr[:4] == b"\x7fELF" and int.from_bytes(hdr[18:20], "little") == 183

    digest = hashlib.sha256()
    with apk_path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            digest.update(chunk)
    sha = digest.hexdigest()

    installed = native.shell("pm", "path", package).removeprefix("package:").strip()
    dev_sha = native.shell("sha256sum", installed).split()[0]
    assert dev_sha == sha, f"device APK {dev_sha} != delivered APK {sha}"
    return {"path": str(apk_path), "size_bytes": size_bytes, "size_mib": round(size_bytes / (1024 * 1024), 2), "sha256": sha}


class TcpGate(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(self, target_port):
        self.target_port = target_port
        self.lock = threading.Lock()
        self.blocked = False
        self.up_bytes = 0
        self.down_bytes = 0
        self.connections = 0
        self.active_sockets = set()

        class Handler(socketserver.BaseRequestHandler):
            def handle(inner_self):
                srv = inner_self.server
                client = inner_self.request
                with srv.lock:
                    if srv.blocked:
                        return
                try:
                    upstream = socket.create_connection(("127.0.0.1", srv.target_port), timeout=4)
                except OSError:
                    return
                upstream.settimeout(None)
                client.settimeout(None)
                pair = (client, upstream)
                with srv.lock:
                    if srv.blocked:
                        upstream.close()
                        return
                    srv.connections += 1
                    srv.active_sockets.add(pair)
                try:
                    while True:
                        try:
                            rlist, _, _ = select.select([client, upstream], [], [], 1.0)
                        except OSError:
                            return
                        with srv.lock:
                            if srv.blocked:
                                break
                        for src in rlist:
                            try:
                                chunk = src.recv(65536)
                            except OSError:
                                return
                            if not chunk:
                                return
                            dst = upstream if src is client else client
                            try:
                                dst.sendall(chunk)
                            except OSError:
                                return
                            with srv.lock:
                                if src is client:
                                    srv.up_bytes += len(chunk)
                                else:
                                    srv.down_bytes += len(chunk)
                finally:
                    with srv.lock:
                        srv.active_sockets.discard(pair)
                    for s in pair:
                        try:
                            s.shutdown(socket.SHUT_RDWR)
                        except OSError:
                            pass
                        try:
                            s.close()
                        except OSError:
                            pass

        super().__init__(("127.0.0.1", 0), Handler)
        self._thread = threading.Thread(target=self.serve_forever, daemon=True)
        self._thread.start()

    @property
    def port(self):
        return self.server_address[1]

    def snapshot(self):
        with self.lock:
            return time.monotonic(), self.up_bytes, self.down_bytes, self.connections

    def set_blocked(self, flag: bool):
        with self.lock:
            self.blocked = flag
            pairs = list(self.active_sockets) if flag else []
        for client, upstream in pairs:
            for s in (client, upstream):
                try:
                    s.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass


class PlazaNodeProcess:
    def __init__(self, binary: Path, workdir: Path, token: str, ws_port: int, admin_port: int, api_port: int, redis_addr: str):
        self.binary = binary
        self.workdir = workdir
        self.token = token
        self.ws_port = ws_port
        self.admin_port = admin_port
        self.api_port = api_port
        self.redis_addr = redis_addr
        self.proc = None

    def start(self):
        assert self.proc is None or self.proc.poll() is not None
        env = os.environ.copy()
        env.update(
            {
                "FUN_REDIS_ADDR": self.redis_addr,
                "FUN_REDIS_DB": "0",
                "PLAZA_WS_ADDR": f"127.0.0.1:{self.ws_port}",
                "PLAZA_ADMIN_ADDR": f"127.0.0.1:{self.admin_port}",
                "PLAZA_PUBLIC_WS_URL": f"ws://127.0.0.1:{self.ws_port}/plaza/ws",
                "PLAZA_ADMIN_URL": f"http://127.0.0.1:{self.admin_port}",
                "PLAZA_PROFILE_API_URL": f"http://127.0.0.1:{self.api_port}",
                "PLAZA_INTERNAL_TOKEN": self.token,
            }
        )
        self.proc = subprocess.Popen(
            [str(self.binary)],
            cwd=str(self.workdir),
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline:
            assert self.proc.poll() is None, "plaza-server exited prematurely"
            try:
                res = api_call(self.admin_port, 0, "GET", "/readyz", token=self.token)
                if res.get("ok"):
                    return self.proc.pid
            except Exception:
                pass
            time.sleep(0.2)
        raise RuntimeError("plaza-server readiness timed out")

    def stop_gracefully(self, timeout=15):
        if self.proc is None or self.proc.poll() is not None:
            return
        self.proc.send_signal(signal.SIGTERM)
        self.proc.wait(timeout=timeout)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("android", type=Path)
    parser.add_argument("serial")
    parser.add_argument("apk", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--scenario", choices=["all", "full-room", "parent-limit", "exceptions"], default="all")
    parser.add_argument("--api-port", type=int, default=18081)
    parser.add_argument("--ws-port", type=int, default=18090)
    parser.add_argument("--admin-port", type=int, default=18091)
    parser.add_argument("--redis-addr", default="127.0.0.1:16379")
    parser.add_argument("--db-container", default="plaza09-pg")
    parser.add_argument("--plaza-bin", type=Path, required=True)
    parser.add_argument("--bots-bin", type=Path, required=True)
    parser.add_argument("--server-workdir", type=Path, required=True)
    parser.add_argument("--token-file", type=Path, required=True)
    args = parser.parse_args()

    sys.path.insert(0, str(args.android.resolve() / "tools"))
    from f03_practice_check import Device, PACKAGE
    from f03_startup_check import sign_in, use_debug_endpoint
    from f04_device import eventually, launch, shot as ui_shot, view
    from f06_device_check import Device as NativeDevice, check_game_errors, first_frame, wait_for
    from f09_device import parent as pass_parent_gate, tap as ui_tap

    recognize_swift = """
import Foundation
import Vision
let request = VNRecognizeTextRequest()
request.recognitionLanguages = ["zh-Hans", "en-US"]
try VNImageRequestHandler(url: URL(fileURLWithPath: CommandLine.arguments[1])).perform([request])
for match in request.results ?? [] {
    if let text = match.topCandidates(1).first {
        print("\\(match.boundingBox.midX) \\(1-match.boundingBox.midY) \\(text.string)")
    }
}
"""
    ocr_bin = Path("/tmp/plaza09-stack/bin/vision-ocr")
    if not ocr_bin.is_file():
        ocr_bin.parent.mkdir(parents=True, exist_ok=True)
        swift_src = ocr_bin.with_suffix(".swift")
        swift_src.write_text(recognize_swift)
        subprocess.run(["swiftc", "-O", str(swift_src), "-o", str(ocr_bin)], check=True, timeout=60)

    def labels(png):
        text = subprocess.check_output([str(ocr_bin), str(png)], text=True, timeout=90)
        return [
            (line.split(" ", 2)[2], float(line.split()[0]), float(line.split()[1]))
            for line in text.splitlines()
            if line.strip()
        ]

    device = Device(args.serial)
    native = NativeDevice(args.serial)
    device.dump = f"/data/local/tmp/plaza09-reg-{uuid4().hex}.xml"
    out = args.output
    out.mkdir(parents=True, exist_ok=True)
    token = args.token_file.read_text().strip()

    apk_info = verify_regular_apk(args.apk, native, PACKAGE)
    print("[Plaza09] Verified delivered regular APK:", json.dumps(apk_info, ensure_ascii=False), flush=True)

    def events(main_pid):
        lines = native.run("logcat", "-d", "--pid=" + main_pid, "-v", "raw", "-s", "XuebaEvents:I").decode().splitlines()
        return [l.strip() for l in lines if l.strip().startswith(("plaza_", "fun_"))]

    def ocr_wait(png_name, fragments, timeout=75):
        path = out / f"{png_name}.png"
        deadline = time.monotonic() + timeout
        last_found = []
        while True:
            w, h = native.screenshot(path)
            last_found = [(re.sub(r"\s+", "", s), x, y) for s, x, y in labels(path)]
            combined = "".join(s for s, _, _ in last_found)
            if all(frag in combined for frag in fragments):
                return w, h, last_found
            if time.monotonic() > deadline:
                raise AssertionError(f"OCR missing {fragments} in {png_name}: {last_found}")
            time.sleep(0.8)

    def tap_xy(x, y):
        native.shell("input", "tap", str(round(x)), str(round(y)))

    def tap_ocr(found, w, h, keyword):
        _, nx, ny = next(row for row in found if keyword in row[0])
        tap_xy(nx * w, ny * h)

    node = PlazaNodeProcess(
        args.plaza_bin, args.server_workdir, token, args.ws_port, args.admin_port, args.api_port, args.redis_addr
    )
    http_gate = TcpGate(args.api_port)
    ws_gate = TcpGate(args.ws_port)

    results_path = out / "regular-scenarios.json"
    report = json.loads(results_path.read_text()) if results_path.exists() else {}
    report["delivered_apk"] = apk_info

    try:
        node_pid = node.start()
        print(f"[Plaza09] Managed plaza-server ready (PID {node_pid})", flush=True)
        native.run("reverse", f"tcp:{args.api_port}", f"tcp:{http_gate.port}")
        native.run("reverse", f"tcp:{args.ws_port}", f"tcp:{ws_gate.port}")
        native.shell("input", "keyevent", "KEYCODE_WAKEUP")
        native.shell("wm", "dismiss-keyguard")

        with use_debug_endpoint(device, f"http://127.0.0.1:{args.api_port}"):
            # =========================================================================
            # 1. Delivered APK entry timing + 20-player full room (19 bots + device)
            # =========================================================================
            if args.scenario in ("all", "full-room"):
                uid_full = 90921
                prepare_account(args.api_port, uid_full, "满房测")
                bots = subprocess.Popen(
                    [str(args.bots_bin), "-url", f"http://127.0.0.1:{args.api_port}", "-leave-free", "1", "-duration", "5m"],
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    text=True,
                )
                try:
                    assert select.select([bots.stdout], [], [], 35)[0], "19 plaza-bots timed out"
                    ready_msg = json.loads(bots.stdout.readline())
                    assert ready_msg.get("event") == "ready" and ready_msg.get("bots") == 19, ready_msg

                    native.run("logcat", "-c")
                    launch(device)
                    sign_in(device, str(uid_full), "full")
                    view(device, "今日学习计划")
                    main_pid = native.pid(PACKAGE)
                    device.click("趣味练")
                    view(device, "进入广场")

                    t0 = time.monotonic()
                    device.click("进入广场")
                    game_pid = first_frame(native, PACKAGE + ":game")
                    first_frame_ms = round((time.monotonic() - t0) * 1000)
                    wait_for(
                        "20/20 plaza_join_result event",
                        lambda: "plaza_join_result result=success reason=NONE count=20" in events(main_pid),
                    )
                    welcome_ms = round((time.monotonic() - t0) * 1000)
                    wait_for(
                        "loading overlay dismissed",
                        lambda: "id/loading_woods" not in native.shell("dumpsys", "activity", "top"),
                        20,
                    )
                    overlay_dismissed_ms = round((time.monotonic() - t0) * 1000)

                    # Tilt/zoom slightly & verify 20/20 on screen
                    native.shell("input", "swipe", "800", "400", "800", "700", "400")
                    ocr_wait("full-room-20", ["20/20"])

                    # 60-second steady-state FPS + single-client WebSocket traffic measurement
                    sf_cmd = ("dumpsys", "SurfaceFlinger", "--timestats")
                    native.shell(*sf_cmd, "-clear", "-enable")
                    try:
                        st0, u0, d0, c0 = ws_gate.snapshot()
                        for step in range(6):
                            # Periodically nudge joystick so both uplink moves and downlink 20-player snapshots occur
                            dx = 95 if step % 2 == 0 else -95
                            native.shell("input", "swipe", "210", "960", str(210 + dx), "930", "900")
                            elapsed = time.monotonic() - st0
                            if elapsed < (step + 1) * 10:
                                time.sleep(max(0.05, (step + 1) * 10 - elapsed))
                        st1, u1, d1, c1 = ws_gate.snapshot()
                        sf_dump = native.shell(*sf_cmd, "-dump")
                    finally:
                        native.shell(*sf_cmd, "-disable")

                    layer = next(
                        l for l in sf_dump.split("layerName = ")[1:]
                        if PACKAGE in l.splitlines()[0] and "SurfaceView" in l.splitlines()[0]
                    )
                    total_frames = int(re.search(r"^totalFrames = (\d+)$", layer, re.M)[1])
                    avg_fps = float(re.search(r"^averageFPS = ([.\d]+)$", layer, re.M)[1])
                    sample_sec = round(st1 - st0, 3)
                    up_b = u1 - u0
                    down_b = d1 - d0
                    total_kb_per_min = round((up_b + down_b) * (60.0 / sample_sec) / 1000.0, 2)
                    assert c1 == c0 and up_b > 0 and down_b > 0 and avg_fps > 0

                    # Return to Home cleanly
                    tap_xy(121, 110)
                    view(device, "今日学习计划")
                    wait_for("game exited after full-room", lambda: not native.pid(PACKAGE + ":game"))
                    check_game_errors(native, game_pid)

                    report["full_room_20"] = {
                        "entry_first_frame_ms": first_frame_ms,
                        "entry_welcome_ms": welcome_ms,
                        "entry_overlay_dismissed_ms": overlay_dismissed_ms,
                        "bots_count": 19,
                        "hud_count": "20 / 20",
                        "sample_seconds": sample_sec,
                        "surface_presented_frames": total_frames,
                        "surface_average_fps": avg_fps,
                        "websocket_bytes": {"up": up_b, "down": down_b, "total": up_b + down_b},
                        "traffic_kB_per_min": total_kb_per_min,
                        "down_kB_per_sec": round(down_b / sample_sec / 1000.0, 3),
                        "screenshot": "full-room-20.png",
                    }
                    results_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
                    print("[Plaza09] Full room 20/20 OK:", json.dumps(report["full_room_20"], ensure_ascii=False), flush=True)
                finally:
                    if bots.poll() is None:
                        bots.terminate()
                        try:
                            bots.wait(timeout=10)
                        except subprocess.TimeoutExpired:
                            bots.kill()
                    time.sleep(1.5)

            # =========================================================================
            # 2. Parent Limit (~1 minute remaining -> server kick -> denied -> report)
            # =========================================================================
            if args.scenario in ("all", "parent-limit"):
                uid_limit = 90924
                prepare_account(args.api_port, uid_limit, "限时测")
                # Production parent options allow 15/30/45/60 min. Seed 14 min (840,000 ms) prior play on
                # today's Shanghai day so setting 15 min via PUT /api/parent/control leaves exact 1 min (60,000 ms).
                prior_ms = 840_000
                pg_query(
                    args.db_container,
                    f"""INSERT INTO fp.fp_user_daily(user_id, day, fun_ms, fun_run_count)
                        VALUES ({uid_limit}, (now() AT TIME ZONE 'Asia/Shanghai')::date, {prior_ms}, 0)
                        ON CONFLICT (user_id, day) DO UPDATE SET fun_ms = EXCLUDED.fun_ms, fun_run_count = 0;""",
                )
                saved_ctl = api_call(
                    args.api_port,
                    uid_limit,
                    "PUT",
                    "/api/parent/control",
                    {"learningMode": "custom", "funDailyMinutes": 15},
                )
                assert saved_ctl["funDailyMinutes"] == 15, saved_ctl
                before_rep = api_call(args.api_port, uid_limit, "GET", "/api/parent/report?range=7d")["today"]
                assert before_rep["funMs"] == prior_ms, before_rep

                native.run("logcat", "-c")
                launch(device)
                sign_in(device, str(uid_limit), "full")
                view(device, "今日学习计划")
                main_pid = native.pid(PACKAGE)
                device.click("趣味练")
                view(device, "进入广场")
                enter_at = time.monotonic()
                device.click("进入广场")
                game_pid = first_frame(native, PACKAGE + ":game")
                wait_for(
                    "limited plaza welcome",
                    lambda: any(e.startswith("plaza_join_result result=success") for e in events(main_pid)),
                )
                wait_for(
                    "loading overlay dismissed",
                    lambda: "id/loading_woods" not in native.shell("dumpsys", "activity", "top"),
                    20,
                )
                time.sleep(0.8)
                # Verify 1-minute warning appears right away since remaining <= 60s
                ocr_wait("parent-limit-warning", ["游戏时间快到了"], timeout=25)

                # Wait ~60s for server-enforced FUN_TIME_USED_UP kick
                w, h, found = ocr_wait("parent-limit-kicked", ["今天的游戏时间用完啦", "知道了"], timeout=85)
                kick_elapsed_s = round(time.monotonic() - enter_at, 2)
                wait_for(
                    "plaza_leave method=time_up event",
                    lambda: any("method=time_up" in e for e in events(main_pid) if e.startswith("plaza_leave")),
                )
                tap_ocr(found, w, h, "知道了")
                view(device, "今日学习计划")
                wait_for("game exited after timeUp", lambda: not native.pid(PACKAGE + ":game"))
                check_game_errors(native, game_pid)

                # Wait for final plaza usage report to commit in PostgreSQL
                eventually(
                    lambda: pg_query(
                        args.db_container,
                        f"SELECT count(*) FROM fp.fp_plaza_session WHERE user_id={uid_limit} AND status='ended'",
                    )
                    == "1",
                    "limited session ended in DB",
                )

                # Subsequent entry attempt from Home -> rejected!
                device.click("趣味练")
                view(device, "现在还不能玩哦")
                ui_shot(device, out, "parent-limit-denied")
                ui_tap(device, "我知道了")
                view(device, "今日学习计划")

                # Also confirm direct POST /api/plaza/join returns HTTP 403 FUN_TIME_USED_UP
                join_reject_code = None
                try:
                    api_call(args.api_port, uid_limit, "POST", "/api/plaza/join", {})
                except HTTPError as err:
                    assert err.code == 403
                    join_reject_code = json.loads(err.read().decode()).get("error")
                assert join_reject_code == "FUN_TIME_USED_UP", join_reject_code

                # Check Parent Center -> Parent Report UI & API
                ui_tap(device, "家长中心")
                pass_parent_gate(device)
                ui_tap(device, "f09_nav_report")
                ui_tap(device, "今天")
                after_rep = api_call(args.api_port, uid_limit, "GET", "/api/parent/report?range=7d")["today"]
                plaza_credited_ms = int(
                    pg_query(args.db_container, f"SELECT counted_ms FROM fp.fp_plaza_session WHERE user_id={uid_limit}")
                )
                assert plaza_credited_ms >= 55_000, plaza_credited_ms
                assert after_rep["funMs"] == prior_ms + plaza_credited_ms >= 900_000, (after_rep, plaza_credited_ms)
                view(device, "趣味练时长")
                ui_shot(device, out, "parent-report-fun-time")

                report["parent_limit_1min"] = {
                    "uid": uid_limit,
                    "configured_fun_daily_minutes": 15,
                    "seeded_prior_fun_ms": prior_ms,
                    "remaining_quota_at_entry_ms": 60_000,
                    "observed_kick_elapsed_seconds": kick_elapsed_s,
                    "kicked_dialog_text": "今天的游戏时间用完啦",
                    "reentry_http_403_code": join_reject_code,
                    "plaza_session_credited_ms": plaza_credited_ms,
                    "parent_report_fun_ms_before": before_rep["funMs"],
                    "parent_report_fun_ms_after": after_rep["funMs"],
                    "screenshots": [
                        "parent-limit-warning.png",
                        "parent-limit-kicked.png",
                        "parent-limit-denied.png",
                        "parent-report-fun-time.png",
                    ],
                }
                results_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
                print("[Plaza09] Parent limit 1-min OK:", json.dumps(report["parent_limit_1min"], ensure_ascii=False), flush=True)

            # =========================================================================
            # 3. Four Exception Scenarios
            #    (a) 逛广场时断网再恢复
            #    (b) 逛广场时重启广场服务
            #    (c) 匹配时断网
            #    (d) 切后台 1 分钟再回来
            # =========================================================================
            if args.scenario in ("all", "exceptions"):
                uid_exc = 90928
                prepare_account(args.api_port, uid_exc, "异常测")
                http_gate.set_blocked(False)
                ws_gate.set_blocked(False)

                native.run("logcat", "-c")
                launch(device)
                sign_in(device, str(uid_exc), "full")
                view(device, "今日学习计划")
                main_pid = native.pid(PACKAGE)
                device.click("趣味练")
                view(device, "进入广场")
                device.click("进入广场")
                game_pid = first_frame(native, PACKAGE + ":game")
                wait_for(
                    "initial plaza join",
                    lambda: any(e.startswith("plaza_join_result result=success") for e in events(main_pid)),
                )
                wait_for(
                    "loading overlay dismissed",
                    lambda: "id/loading_woods" not in native.shell("dumpsys", "activity", "top"),
                    20,
                )
                time.sleep(0.8)
                ocr_wait("exception-00-online", ["1/20"])

                # --- (a) 逛广场时断网再恢复 ---
                http_gate.set_blocked(True)
                ws_gate.set_blocked(True)
                ocr_wait("exception-01-reconnecting", ["正在重新连接"], timeout=15)
                # Let 1st reconnect attempt fail (~1.3s), then restore network before 2nd attempt (+2s)
                time.sleep(1.5)
                http_gate.set_blocked(False)
                ws_gate.set_blocked(False)
                wait_for(
                    "plaza_reconnect success=1",
                    lambda: "plaza_reconnect success=1" in events(main_pid),
                    timeout=20,
                )
                time.sleep(0.8)
                _, _, rec_labels = ocr_wait("exception-01-recovered", ["1/20"])
                assert not any("正在重新连接" in s for s, _, _ in rec_labels), rec_labels
                assert native.pid(PACKAGE + ":game") == game_pid

                # --- (b) 逛广场时重启广场服务 ---
                old_pid = node.proc.pid
                active_session_before_restart = pg_query(
                    args.db_container,
                    f"SELECT session_id FROM fp.fp_plaza_session WHERE user_id={uid_exc} AND status='reserved' AND ended_at IS NULL ORDER BY created_at DESC LIMIT 1",
                )
                assert active_session_before_restart
                node.stop_gracefully()
                new_pid = node.start()
                assert new_pid != old_pid
                eventually(
                    lambda: (
                        s := pg_query(
                            args.db_container,
                            f"SELECT session_id FROM fp.fp_plaza_session WHERE user_id={uid_exc} AND status='reserved' AND ended_at IS NULL ORDER BY created_at DESC LIMIT 1",
                        )
                    )
                    != ""
                    and s != active_session_before_restart,
                    "client migrated/reconnected to active session on restarted plaza-server",
                )
                # Poll OCR until banner clears and 1/20 is clean
                deadline_rest = time.monotonic() + 15
                while True:
                    _, _, rest_labels = ocr_wait("exception-02-server-restarted", ["1/20"])
                    if not any("正在重新连接" in s or "正在换一个广场" in s for s, _, _ in rest_labels):
                        break
                    assert time.monotonic() < deadline_rest, rest_labels
                    time.sleep(0.6)
                assert native.pid(PACKAGE + ":game") == game_pid

                # --- (c) 匹配时断网 ---
                # Block HTTP API right before tapping "匹配" so after the 1.5s transition closes the plaza link,
                # POST /api/fun/runs fails with network error and enters offline forest (PLZ-23).
                http_gate.set_blocked(True)
                tap_xy(1437, 1069)
                wait_for(
                    "plaza_leave method=match before forest open",
                    lambda: any("method=match" in e for e in events(main_pid) if e.startswith("plaza_leave")),
                    timeout=15,
                )
                ws_gate.set_blocked(True)
                time.sleep(2.5)
                w, h, off_found = ocr_wait("exception-03-match-offline", ["本局不能捕获", "继续"], timeout=45)
                tap_ocr(off_found, w, h, "继续")
                time.sleep(1.0)
                native.screenshot(out / "exception-03-forest-explorable.png")
                assert native.pid(PACKAGE + ":game") == game_pid
                check_game_errors(native, game_pid)

                # Restore network & restart fresh Plaza entry for (d) 切后台 1 分钟再回来
                http_gate.set_blocked(False)
                ws_gate.set_blocked(False)
                native.shell("am", "force-stop", PACKAGE)
                time.sleep(1.0)

                native.run("logcat", "-c")
                native.shell(
                    "am",
                    "start",
                    "-S",
                    "-W",
                    "-a",
                    "android.intent.action.MAIN",
                    "-c",
                    "android.intent.category.LAUNCHER",
                    "-n",
                    f"{PACKAGE}/cn.xueba.client.MainActivity",
                )
                sign_in(device, str(uid_exc), "full")
                view(device, "今日学习计划")
                main_pid = native.pid(PACKAGE)
                device.click("趣味练")
                view(device, "进入广场")
                device.click("进入广场")
                game_pid = first_frame(native, PACKAGE + ":game")
                wait_for(
                    "plaza join before background test",
                    lambda: any(e.startswith("plaza_join_result result=success") for e in events(main_pid)),
                )
                wait_for(
                    "loading overlay dismissed before background test",
                    lambda: "id/loading_woods" not in native.shell("dumpsys", "activity", "top"),
                    20,
                )
                time.sleep(0.8)
                ocr_wait("exception-04-before-background", ["1/20"])
                bg_session_before = pg_query(
                    args.db_container,
                    f"SELECT session_id FROM fp.fp_plaza_session WHERE user_id={uid_exc} ORDER BY created_at DESC LIMIT 1",
                )
                assert bg_session_before

                # Send app to background for 62 seconds (> 30s backgroundLeaveSeconds)
                native.shell("input", "keyevent", "KEYCODE_HOME")
                time.sleep(62.0)

                # Resume existing ForestActivity task via Launcher MAIN+LAUNCHER intent (matches initial root intent)
                native.shell(
                    "am",
                    "start",
                    "-a",
                    "android.intent.action.MAIN",
                    "-c",
                    "android.intent.category.LAUNCHER",
                    "-f",
                    "0x10200000",
                    "-n",
                    f"{PACKAGE}/cn.xueba.client.MainActivity",
                )
                time.sleep(1.0)
                if "ForestActivity" not in native.shell("dumpsys", "activity", "top"):
                    native.shell("input", "keyevent", "KEYCODE_APP_SWITCH")
                    time.sleep(1.0)
                    tap_xy(800, 600)
                eventually(
                    lambda: (
                        s := pg_query(
                            args.db_container,
                            f"SELECT session_id FROM fp.fp_plaza_session WHERE user_id={uid_exc} AND status='reserved' AND ended_at IS NULL ORDER BY created_at DESC LIMIT 1",
                        )
                    )
                    != ""
                    and s != bg_session_before,
                    "fresh active plaza session after 1-min background return",
                )
                bg_session_after = pg_query(
                    args.db_container,
                    f"SELECT session_id FROM fp.fp_plaza_session WHERE user_id={uid_exc} AND status='reserved' AND ended_at IS NULL ORDER BY created_at DESC LIMIT 1",
                )
                old_bg_status = pg_query(
                    args.db_container,
                    f"SELECT status FROM fp.fp_plaza_session WHERE session_id='{bg_session_before}'",
                )
                assert old_bg_status == "ended", old_bg_status
                ocr_wait("exception-04-foreground-rejoined", ["1/20"])
                assert native.pid(PACKAGE + ":game") == game_pid
                check_game_errors(native, game_pid)

                # Cleanly exit back to Home
                tap_xy(121, 110)
                view(device, "今日学习计划")
                wait_for("game exited cleanly after background test", lambda: not native.pid(PACKAGE + ":game"))

                report["exceptions"] = {
                    "disconnect_and_recover": {
                        "reconnecting_banner_observed": True,
                        "recovered_online": True,
                        "reconnect_event": "plaza_reconnect success=1",
                        "same_game_pid": True,
                        "screenshots": ["exception-01-reconnecting.png", "exception-01-recovered.png"],
                    },
                    "restart_plaza_server": {
                        "old_node_pid": old_pid,
                        "new_node_pid": new_pid,
                        "migrated_to_new_session": True,
                        "same_game_pid": True,
                        "screenshot": "exception-02-server-restarted.png",
                    },
                    "disconnect_during_match": {
                        "offline_forest_prompt": "本局不能捕获",
                        "forest_explorable_offline": True,
                        "same_game_pid": True,
                        "screenshots": ["exception-03-match-offline.png", "exception-03-forest-explorable.png"],
                    },
                    "background_1min_and_resume": {
                        "background_seconds": 62,
                        "previous_session_ended": True,
                        "rejoined_fresh_session": bg_session_after != bg_session_before,
                        "same_game_pid": True,
                        "screenshot": "exception-04-foreground-rejoined.png",
                    },
                }
                results_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
                print("[Plaza09] All 4 exceptions OK!", flush=True)
    finally:
        http_gate.set_blocked(False)
        ws_gate.set_blocked(False)
        http_gate.shutdown()
        ws_gate.shutdown()
        node.stop_gracefully()
        native.shell("am", "force-stop", PACKAGE, check=False)
        native.shell("rm", "-f", device.dump, check=False)


if __name__ == "__main__":
    main()
