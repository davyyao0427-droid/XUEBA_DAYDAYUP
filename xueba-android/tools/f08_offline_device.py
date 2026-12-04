#!/usr/bin/env python3
"""Exercise native P27 and Cocos offline exploration with a local 503 fixture."""
import argparse
from pathlib import Path
import subprocess
import tempfile
import time
from uuid import uuid4
from zipfile import ZipFile
from PIL import Image, ImageChops, ImageStat

from f03_practice_check import Device, PACKAGE
from f03_startup_check import sign_in, temporary_source
from f04_device import launch, shot, view
from f05_service import fixture, Rejected
from f06_device_check import Device as ForestDevice, check_game_errors, first_frame
from f08_device import Forest, clear_command
from f08_service import ForestService


class OfflineService(ForestService):
    def __init__(self):
        super().__init__()
        self.reject_reads = False
        self.failed_opens = 0
        self.captures = []

    def get(self, path):
        if self.reject_reads and path in ("/api/fun/permission", "/api/balls"):
            raise Rejected(503, "DEPENDENCY_UNAVAILABLE")
        return super().get(path)

    def write(self, path, body, key):
        if path == "/api/fun/runs":
            self.failed_opens += 1
            raise Rejected(503, "DEPENDENCY_UNAVAILABLE")
        if path.endswith("/captures"):
            self.captures.append(path)
        return super().write(path, body, key)


# Cocos labels are GL pixels and do not enter Android's accessibility hierarchy.
# macOS Vision reads the captured screen and returns the real coordinates of the action.
RECOGNIZE = """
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


def labels(png):
    text = subprocess.check_output(["swift", "-", str(png)], input=RECOGNIZE, text=True, timeout=90)
    return [(line.split(" ", 2)[2], float(line.split()[0]), float(line.split()[1]))
            for line in text.splitlines() if line.strip()]


def scenery(png):
    with Image.open(png) as image:
        w, h = image.size
        return image.crop((int(w * .25), int(h * .27), int(w * .58), int(h * .56))).resize((200, 100)).convert("RGB")


def delta(a, b):
    return sum(ImageStat.Stat(ImageChops.difference(a, b)).mean) / 3


def regular(serial, out, api):
    game = ForestDevice(serial)
    pid = first_frame(game, PACKAGE + ":game")
    time.sleep(1.2)
    path = out / "forest-offline.png"
    w, h = game.screenshot(path)
    texts = labels(path)
    assert any("本局不能捕获" in t for t, _, _ in texts), texts
    _, x, y = next(item for item in texts if item[0].strip() == "继续")
    game.shell("input", "tap", str(round(w*x)), str(round(h*y)))
    time.sleep(.6)
    with tempfile.TemporaryDirectory() as tmp:
        sample = Path(tmp) / "sample.png"
        game.screenshot(sample)
        before = scenery(sample)
        time.sleep(.5)
        game.screenshot(sample)
        idle = scenery(sample)
        # Hold the left joystick across several software-rendered frames.
        x, y = round(w*.126), round(h*.81)
        endx = x + round(h*.083)
        game.shell("input", "motionevent", "DOWN", str(x), str(y))
        try:
            game.shell("input", "motionevent", "MOVE", str(endx), str(y))
            time.sleep(2)
        finally:
            game.shell("input", "motionevent", "UP", str(endx), str(y))
        game.screenshot(sample)
        changed = delta(idle, scenery(sample))
        baseline = delta(before, idle)
        assert changed > max(5, baseline*1.25), (changed, baseline)
    check_game_errors(game, pid)
    assert api.failed_opens and not api.captures and not api.errors, (api.failed_opens, api.captures, api.errors)
    print(f"F08 OK regular offline modal, continued and walked (scene change {changed:.1f}, idle {baseline:.1f}), zero captures", flush=True)


def observed(serial, out, api):
    game = Forest(serial, out)
    game.panel("FunOffline")
    game.tap("Continue")
    game.command("cage0")
    game.tap("Touch-interact")
    game.wait("offline cage opened", lambda s: s["cages"][0]["used"] and s["panel"] is None)
    game.command("boss")
    for _ in range(6):
        if game.wait("guardian altar", lambda s: s["panel"] is None)["boss"] != "exploring":
            break
        game.tap("Touch-interact")
        time.sleep(.7)
    game.command("guardian-hit")
    result = game.wait("guardian defeated without capture", lambda s: s["boss"] == "portal" and s["panel"] is None)
    assert not any(k.startswith("Ball-") for k in result["points"])
    assert not api.captures and not api.errors, (api.captures, api.errors)
    check_game_errors(game.device, game.pid)
    print("F08 OK observation: cage opened, guardian defeated, zero capture requests", flush=True)


def exercise(serial, out, apk, observation):
    with ZipFile(apk) as bundle:
        has_observer = b"f08_observe" in bundle.read("assets/main.js")
        assert has_observer == observation, "APK variant does not match requested proof"
    d = Device(serial)
    d.dump = "/data/local/tmp/f08-offline-" + uuid4().hex + ".xml"
    assert b"Success" in d.run("install", "-r", str(apk))
    try:
        with fixture(OfflineService()) as (api, port), temporary_source(d, port):
            clear_command(d)
            launch(d)
            sign_in(d, "80819", "full")
            view(d, "今日学习计划")
            d.click("趣味练")
            view(d, "开始")
            view(d, "×2")
            api.reject_reads = True
            d.click("开始")
            view(d, "网络不太好，这一局不能捕获精灵")
            if not observation:
                shot(d, out, "P27-offline")
            d.click("开始")
            (observed if observation else regular)(serial, out, api)
    finally:
        clear_command(d)
        d.run("shell", "rm", "-f", d.dump)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("serial")
    parser.add_argument("apk", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--observed", action="store_true")
    args = parser.parse_args()
    if not args.serial.startswith("emulator-"):
        parser.error("select a local emulator")
    args.output.mkdir(parents=True, exist_ok=True)
    exercise(args.serial, args.output, args.apk, args.observed)
