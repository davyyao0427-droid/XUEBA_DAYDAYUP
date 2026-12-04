#!/usr/bin/env python3
"""Exercise F03 login and recovery on the installed debug APK with a loopback-only fixture."""
import argparse
from contextlib import contextmanager
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import subprocess
from threading import Thread
from uuid import uuid4

from f03_practice_check import Device, PACKAGE, PROJECT, label

FIXTURES = PROJECT / "core-network/src/main/resources/xueba-samples"
REQUEST_ID = "f03-profile-retry"
CONFIG = "/api/config"
PROFILE = "/api/profile"
NEW, OLD, RETRY, EXPIRED = "30301", "30302", "30303", "30304"


@contextmanager
def local_service():
    served = []
    config = json.loads((FIXTURES / "get_config.json").read_text())
    new_profile = json.loads((FIXTURES / "get_profile.json").read_text())

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            user = self.headers.get("X-User-Id")
            group = self.headers.get("X-Experiment-Group")
            status = 200
            if self.path == CONFIG:
                body = config
            elif self.path == PROFILE and user in (NEW, OLD, RETRY, EXPIRED):
                if user == EXPIRED:
                    status, body = 401, {"error": "SESSION_INVALID"}
                elif user == RETRY and (user, group, PROFILE, 503) not in served:
                    status, body = 503, {"error": "UNAVAILABLE", "requestId": REQUEST_ID}
                else:
                    body = {"newUser": user == NEW, "profile": dict(new_profile["profile"],
                            experimentGroup=group, onboardingStep=0 if user == NEW else 6)}
            elif self.path in {"/api/plan/today", "/api/streak", "/api/sprites", "/api/fun/permission"}:
                fixture = self.path.removeprefix("/api/").replace("/", "_")
                if fixture == "fun_permission":
                    body = {"allowed": True}
                else:
                    body = json.loads((FIXTURES / f"get_{fixture}.json").read_text())
            else:
                status, body = 404, {"error": "NOT_FOUND"}
            served.append((user, group, self.path, status))
            payload = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Connection", "close")
            if status == 503:
                self.send_header("X-Request-Id", REQUEST_ID)
            self.end_headers()
            self.wfile.write(payload)

        def do_POST(self):
            assert self.path == "/api/heartbeat"
            assert json.loads(self.rfile.read(int(self.headers["Content-Length"]))) == {}
            served.append((self.headers.get("X-User-Id"), self.headers.get("X-Experiment-Group"), self.path, 200))
            data = b'{"needsRest":false}'
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *_):
            pass

    # Returning home reads the plan, profile, configuration, sprites and heartbeat concurrently.
    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield server.server_port, served
        finally:
            server.shutdown()
            thread.join()


@contextmanager
def temporary_source(device, port):
    device_port = int(device.run("reverse", "tcp:0", f"tcp:{port}"))
    try:
        with use_debug_endpoint(device, f"http://127.0.0.1:{device_port}"):
            yield
    finally:
        device.run("reverse", "--remove", f"tcp:{device_port}")


@contextmanager
def use_debug_endpoint(device, url):
    prefs = "shared_prefs/debug_sources.xml"
    config = "files/config-" + hashlib.sha256(url.encode()).hexdigest() + ".json"
    suffix = ".f03-" + uuid4().hex
    device.run("shell", "am", "force-stop", PACKAGE)
    device.run("shell", "run-as", PACKAGE, "mkdir", "-p", "shared_prefs")
    preserved = []
    try:
        for path in (prefs, prefs + ".bak", config):
            # Back up in-place so existing app settings and file ownership survive exactly.
            device.run("shell", f"run-as {PACKAGE} sh -c 'if [ -f {path} ]; then mv {path} {path}{suffix}; fi'")
            preserved.append(path)
        source_xml = f'<map><boolean name="fake" value="false"/><string name="url">{url}</string></map>'
        subprocess.run([*device.adb, "shell", "-T", f"run-as {PACKAGE} sh -c 'cat > {prefs}'"],
                       input=source_xml.encode(), timeout=20, check=True)
        yield
    finally:
        device.run("shell", "am", "force-stop", PACKAGE)
        for path in preserved:
            device.run("shell", f"run-as {PACKAGE} sh -c 'rm -f {path} && if [ -f {path}{suffix} ]; then mv {path}{suffix} {path}; fi'")


def launch(device):
    result = device.run("shell", "am", "start", "-S", "-W", "-n", f"{PACKAGE}/cn.xueba.client.MainActivity")
    assert b"Status: ok" in result, result.decode()


def sign_in(device, user, group):
    edit, _ = device.wait(lambda n: n.get("class") == "android.widget.EditText", "debug login")
    device.tap(edit)
    device.run("shell", "input", "text", user)
    device.run("shell", "input", "keyevent", "KEYCODE_BACK")
    device.click(group)
    device.click("登录")


def check(device, screenshots):
    with local_service() as (port, served), temporary_source(device, port):
        device.run("shell", "input", "keyevent", "KEYCODE_WAKEUP")
        device.run("shell", "wm", "dismiss-keyguard")
        for user, group, destination in ((NEW, "full", "先告诉我你是谁"), (OLD, "control", "主页"),
                                         (RETRY, "full", "主页"), (EXPIRED, "control", "登录")):
            launch(device)
            sign_in(device, user, group)
            if user == RETRY:
                retry, nodes = device.wait(lambda n: label(n, "重试"), "503 retry page")
                assert any(label(n, "服务暂不可用，请重试") for n in nodes), "missing 503 message"
                assert any(label(n, f"请求编号 {REQUEST_ID}") for n in nodes), "missing 503 request ID"
                assert not any(label(n, "先告诉我你是谁") or label(n, "主页") for n in nodes), "503 routed past startup"
                assert served[-2:] == [(user, group, CONFIG, 200), (user, group, PROFILE, 503)], served
                if screenshots:
                    screenshots.mkdir(parents=True, exist_ok=True)
                    (screenshots / "P01-b.png").write_bytes(device.run("exec-out", "screencap", "-p"))
                device.tap(retry)
            _, nodes = device.wait(lambda n: label(n, destination), destination)
            if user == EXPIRED:
                assert any(n.get("class") == "android.widget.EditText" for n in nodes), "missing login form after 401"
            expected = [(CONFIG, 200), (PROFILE, 401 if user == EXPIRED else 200)]
            if user == RETRY:
                expected = [(CONFIG, 200), (PROFILE, 503), *expected]
            assert served[:len(expected)] == [(user, group, path, status) for path, status in expected], (user, served)
            if destination == "主页":
                try:
                    device.wait(lambda n: label(n, "今日学习计划"), "loaded home plan")
                except AssertionError as failure:
                    raise AssertionError(f"{failure}\nLocal requests: {served}") from failure
                assert any(call[2] == "/api/streak" for call in served)
            assert all(call[:2] == (user, group) and call[3] == 200 for call in served[len(expected):]), served
            served.clear()
            print(f"F03 {user} {group} {expected} → {destination}", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("serial", help="Android Emulator serial with the current debug APK installed")
    parser.add_argument("--screenshots", type=Path, help="optional directory for the P01-b retry screenshot")
    args = parser.parse_args()
    if not args.serial.startswith("emulator-"):
        parser.error("This test runs on the dedicated Android Emulator")
    device = Device(args.serial)
    device.dump = f"/data/local/tmp/xueba-f03-startup-{uuid4().hex}.xml"
    try:
        check(device, args.screenshots)
    finally:
        device.run("shell", "rm", "-f", device.dump)
