#!/usr/bin/env python3
"""F10 foreground timing on the regular APK, with a short heartbeat in the local fixture."""
import argparse
import json
import re
from pathlib import Path
from tempfile import TemporaryDirectory
import time
from uuid import uuid4

from f03_practice_check import Device, PACKAGE
from f03_startup_check import sign_in, temporary_source
from f04_device import eventually, shot, view
from f05_service import fixture
from f06_device_check import Device as GameDevice, first_frame
from f09_service import FamilyService


class UsageService(FamilyService):
    def __init__(self):
        super().__init__()
        self.beats = []

    def get(self, path):
        data = super().get(path)
        return dict(data, heartbeatSeconds=2) if path == "/api/config" else data

    def write(self, path, body, key):
        if path == "/api/heartbeat":
            self.beats.append(time.monotonic())
        return super().write(path, body, key)


def background(d, service, activity, process):
    # Home key delivery precedes Activity.onStop, especially during a tablet launcher animation.
    # Observe the actual lifecycle boundary for this particular activity and process.
    pid = d.run("shell", "pidof", "-s", process).decode().strip()
    def stop_event():
        lines = d.run("logcat", "-b", "events", "-d", "--pid=" + pid, "-v", "epoch",
                      "wm_on_stop_called:I", "*:S").decode().splitlines()
        return next((line for line in reversed(lines) if activity + "," in line), None)
    old_stop = stop_event()
    d.run("shell", "input", "keyevent", "KEYCODE_HOME")
    eventually(lambda: stop_event() != old_stop, activity + " stopped", 15)
    before = len(service.beats)
    time.sleep(4.5)
    assert len(service.beats) == before, "heartbeat continued in background"
    start = time.monotonic()
    d.run("shell", "am", "start", "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER",
          "-f", "0x10200000", "-n", PACKAGE + "/cn.xueba.client.MainActivity")
    eventually(lambda: len(service.beats) > before, "heartbeat on return", 6)
    return service.beats[before] - start


def finish_round(game, api):
    from PIL import Image
    # GL panels are not in the accessibility tree. Find their painted button rows:
    # FunPanels has one centered yellow Continue; Modals.pause has three blue buttons.
    deadline = time.monotonic() + 85
    last_back = 0
    with TemporaryDirectory() as tmp:
        frame = Path(tmp) / "game.png"
        while time.monotonic() < deadline and not api.endings:
            width, height = game.screenshot(frame)
            with Image.open(frame) as source:
                preview = source.convert("RGB").resize((360, 240))
            def matches(x, y, color):
                return max(abs(a-b) for a,b in zip(preview.getpixel((x,y)), color)) <= 12
            tapped = False
            for y in range(125, 186):
                # Checking points across fills and gaps also excludes forest scenery / HUD.
                if (all(matches(x, y, (66, 89, 106)) for x in (142, 175, 214))
                        and matches(180, y-6, (255, 253, 248))):
                    game.shell("input", "tap", str(width//2), str(round((y+5)*height/240)))
                    tapped = True
                    break
                if all(matches(x, y, (254, 220, 54)) for x in (168, 176, 188, 192)):
                    game.shell("input", "tap", str(width//2), str(round((y+4)*height/240)))
                    tapped = True
                    break
            if not tapped and time.monotonic() - last_back > 4:
                game.shell("input", "keyevent", "KEYCODE_BACK")
                last_back = time.monotonic()
            time.sleep(.5)
        assert len(api.endings) == 1, "game must finish before returning to rest"


def check(serial, out, interrupt):
    d = Device(serial)
    d.dump = "/data/local/tmp/f10-usage-" + uuid4().hex + ".xml"
    out.mkdir(parents=True, exist_ok=True)
    try:
        with fixture(UsageService()) as (api, port), temporary_source(d, port):
            cold = d.run("shell", "am", "start", "-S", "-W", "-a", "android.intent.action.MAIN",
                         "-c", "android.intent.category.LAUNCHER", "-f", "0x10200000",
                         "-n", PACKAGE + "/cn.xueba.client.MainActivity").decode()
            assert "LaunchState: COLD" in cold and "Status: ok" in cold, cold
            launch_ms = int(re.search(r"TotalTime: (\d+)", cold)[1])
            sign_in(d, str(10000 + uuid4().int % 1000000000), "full")
            view(d, "今日学习计划")
            eventually(lambda: len(api.beats) >= 3, "configured periodic heartbeat", 10)
            intervals = [b-a for a, b in zip(api.beats, api.beats[1:])]
            assert all(1.3 < gap < 3.5 for gap in intervals), intervals
            native_resume = background(d, api, "cn.xueba.client.MainActivity", PACKAGE)
            view(d, "今日学习计划")
            d.click("趣味练")
            start_button = view(d, "开始")
            tapped_at = time.monotonic()
            d.tap(start_button)
            game = GameDevice(serial)
            pid = first_frame(game, PACKAGE + ":game")
            forest_ms = round((time.monotonic() - tapped_at) * 1000)
            count = len(api.beats)
            eventually(lambda: len(api.beats) >= count + 2, "main process heartbeats during forest", 8)
            game_resume = background(d, api, "cn.xueba.client.game.ForestActivity", PACKAGE + ":game")
            assert game.pid(PACKAGE + ":game") == pid
            api.rest = True
            count = len(api.beats)
            eventually(lambda: len(api.beats) > count, "rest receipt during forest")
            assert "ForestActivity" in game.shell("dumpsys", "activity", "activities").split("topResumedActivity=")[-1].splitlines()[0]
            if interrupt:
                game.shell("run-as", PACKAGE, "kill", "-9", pid)
            else:
                finish_round(game, api)
            view(d, "家长延长时间")
            shot(d, out, "heartbeat-rest")
            assert not api.errors, api.errors
            result = dict(coldActivityMs=launch_ms, tapToDetectedFirstForestFrameMs=forest_ms,
                          heartbeatIntervalsSeconds=intervals, nativeResumeSeconds=native_resume,
                          forestResumeSeconds=game_resume, gameExit="interrupted" if interrupt else "settled")
            (out / "regular-apk-metrics.json").write_text(json.dumps(result, indent=2) + "\n")
            print(f"F10 heartbeat {intervals} s, native resume {native_resume:.3f} s, game resume {game_resume:.3f} s; "
                  "four foreground phases, two background gaps, deferred rest OK")
    finally:
        d.run("shell", "rm", "-f", d.dump)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("serial")
    parser.add_argument("output", type=Path)
    parser.add_argument("--interrupt", action="store_true", help="exercise abnormal game-process death")
    args = parser.parse_args()
    check(args.serial, args.output, args.interrupt)
