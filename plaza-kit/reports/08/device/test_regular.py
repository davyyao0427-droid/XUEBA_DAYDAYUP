"""Run Plaza08's denied match on the installed, uninstrumented debug APK and a private loopback service."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import sys
import time
from uuid import uuid4
from zipfile import ZipFile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("android", type=Path)
parser.add_argument("serial")
parser.add_argument("apk", type=Path, help="same regular debug APK as installed on the selected emulator")
parser.add_argument("output", type=Path)
args = parser.parse_args()
if not re.fullmatch(r"emulator-\d+", args.serial):
    parser.error("use a local Android emulator")
sys.path.insert(0, str(args.android.resolve() / "tools"))
from f03_practice_check import Device, PACKAGE
from f03_startup_check import sign_in, temporary_source
from f04_device import launch, view
from f05_service import Rejected, fixture
from f06_device_check import Device as NativeDevice, check_game_errors, first_frame, wait_for
from f08_offline_device import labels
from f08_service import ForestService


class DeniedMatch(ForestService):
    def __init__(self):
        super().__init__()
        self.calls = []

    def get(self, path):
        value = super().get(path)
        if path == "/api/config":
            return dict(value, plaza=dict(capacity=20, idleKickSeconds=600, showNicknames=True, backgroundLeaveSeconds=30))
        return value

    def write(self, path, body, key):
        if path == "/api/plaza/join":
            assert body == {}, "match denial must lead to a fresh admission"
            self.calls.append("join")
            return {"offline": True}
        if path == "/api/fun/runs":
            assert body == {}
            self.calls.append("run:403:STUDY_FIRST")
            raise Rejected(403, "STUDY_FIRST")
        if path == "/api/heartbeat":
            assert body == {}
            return {"needsRest": False}
        return super().write(path, body, key)


def apk_digest(path):
    with ZipFile(path) as apk:
        assert not any("observe" in name.lower() for name in apk.namelist() if name.startswith("assets/") and name.endswith(".js"))
        assert b"plaza08-observe" not in apk.read("assets/main.js")
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def events(pid):
    lines = native.run("logcat", "-d", "--pid=" + pid, "-v", "raw", "-s", "XuebaEvents:I").decode().splitlines()
    return [line.strip() for line in lines if line.startswith(("plaza_", "fun_start_"))]


def image_text(name, fragments, timeout=70):
    path = args.output / (name + ".png")
    until = time.monotonic() + timeout
    while True:
        w, h = native.screenshot(path)
        found = [(re.sub(r"\s", "", s), x, y) for s, x, y in labels(path)]
        combined = "".join(s for s, _, _ in found)
        if all(fragment in combined for fragment in fragments):
            return w, h, found
        if time.monotonic() > until:
            raise AssertionError(f"missing {fragments} on {name}: {found}")
        time.sleep(.25)


def tap_in_tablet(x, y):
    native.shell("input", "tap", str(x), str(y))


def run(api):
    digest = apk_digest(args.apk)
    installed = native.shell("pm", "path", PACKAGE).removeprefix("package:")
    assert native.shell("sha256sum", installed).split()[0] == digest, "installed APK differs from the regular APK"
    launch(device)
    sign_in(device, str(808000000 + uuid4().int % 100000000), "full")
    view(device, "今日学习计划")
    device.click("趣味练")
    view(device, "我的球")
    view(device, "进入广场")
    main = native.pid(PACKAGE)
    assert main
    assert native.screenshot(args.output / "regular-preparation.png") == (1600, 1200), "use 1600×1200 at 240 dpi"
    device.click("进入广场")
    game = first_frame(native, PACKAGE + ":game")
    assert main != game
    welcome = "plaza_join_result result=success reason=NONE count=9"
    wait_for("initial offline welcome", lambda: welcome in events(main))
    assert api.calls == ["join"]
    image_text("regular-plaza", ["9/20"])
    tap_in_tablet(1437, 1069)
    wait_for("matched forest open receives STUDY_FIRST", lambda: "run:403:STUDY_FIRST" in api.calls)
    w, h, found = image_text("regular-denied", ["请先完成今日学习计划", "知道了"])
    assert api.calls == ["join", "run:403:STUDY_FIRST"], "rejoined before the reason was acknowledged"
    _, x, y = next(row for row in found if "知道了" in row[0])
    tap_in_tablet(round(x*w), round(y*h))
    wait_for("fresh plaza welcome", lambda: events(main).count(welcome) == 2)
    image_text("regular-rejoined", ["9/20"])
    assert native.pid(PACKAGE + ":game") == game
    tap_in_tablet(121, 110)
    view(device, "今日学习计划")
    wait_for("game process exits", lambda: not native.pid(PACKAGE + ":game"))
    assert native.pid(PACKAGE) == main
    actual = events(main)
    expected = [
        r"plaza_join_request",
        re.escape(welcome),
        r"plaza_match elapsedMs=\d+ count=9",
        r"plaza_leave elapsedMs=\d+ method=match",
        r"fun_start_request",
        r"fun_start_denied reason=STUDY_FIRST",
        re.escape(welcome),
        r"plaza_leave elapsedMs=\d+ method=return",
    ]
    assert len(expected) == len(actual) and all(re.fullmatch(p, line) for p, line in zip(expected, actual)), actual
    assert api.calls == ["join", "run:403:STUDY_FIRST", "join"] and not api.errors, (api.calls, api.errors)
    check_game_errors(native, game)
    result = dict(apk_sha256=digest, regular_host=True, same_game_process_on_reentry=True,
                  http_calls=api.calls, events=actual, denied_text="请先完成今日学习计划", returned_home=True)
    (args.output / "regular.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
    print("Plaza08 regular APK: denied match, acknowledgement, fresh admission, home and native events verified.")


device = Device(args.serial)
native = NativeDevice(args.serial)
device.dump = "/data/local/tmp/plaza08-regular-" + uuid4().hex + ".xml"
args.output.mkdir(exist_ok=True, parents=True)
try:
    with fixture(DeniedMatch()) as (api, port), temporary_source(device, port):
        run(api)
finally:
    native.shell("rm", "-f", device.dump)
