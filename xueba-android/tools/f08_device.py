#!/usr/bin/env python3
"""Operate native and Cocos F08 screens on an emulator with the observation export."""
import argparse
import json
from pathlib import Path
import time
from uuid import uuid4

from f03_practice_check import Device, PACKAGE, label
from f03_startup_check import sign_in, temporary_source
from f04_device import eventually, launch, shot, view
from f05_album_device import element
from f05_service import fixture
from f06_device_check import Device as ForestDevice, first_frame, check_game_errors, wait_for
from f08_service import ForestService


class Forest:
    def __init__(self, serial, output):
        self.device = ForestDevice(serial)
        self.out = output
        self.pid = first_frame(self.device, PACKAGE + ":game")
        time.sleep(.5)

    def wait(self, description, predicate, timeout=55):
        end = time.monotonic() + timeout
        state = None
        while time.monotonic() < end:
            log = self.device.run("logcat", "-d", "-t", "220", "--pid=" + self.pid, "-v", "raw", "-e", "F08_STATE")
            for line in reversed(log.decode(errors="replace").splitlines()):
                if "F08_STATE " not in line:
                    continue
                try:
                    state, _ = json.JSONDecoder().raw_decode(line.split("F08_STATE ", 1)[1])
                except ValueError:
                    continue
                if state["panel"] == "LevelUp":
                    # Selecting the first ordinary upgrade resumes the scripted walk.
                    self.device.shell("input", "keyevent", "KEYCODE_1")
                    time.sleep(.4)
                    break
                if predicate(state):
                    return state
                break
            time.sleep(.14)
        raise AssertionError(f"F08 missing {description}, latest observation {state}")

    def panel(self, name):
        return self.wait(name, lambda s: s["panel"] == name)

    def tap(self, name):
        s = self.wait(name, lambda s: name in s["points"])
        x, y = s["points"][name]
        self.device.shell("input", "tap", str(x), str(y))

    def interact(self, kind):
        state = self.wait(kind + " in reach", lambda s: s["panel"] is None and s.get("nearest") == kind)
        x, y = state["points"]["Touch-interact"]
        self.device.shell("input", "tap", str(x), str(y))

    def open_site(self, kind, panel):
        # An experience pickup can raise the upgrade dialog between observation and tap.
        for _ in range(8):
            s = self.wait("interactive site or " + panel, lambda s: s["panel"] == panel or
                          (s["panel"] is None and s.get("nearest") == kind))
            if s["panel"] == panel:
                return
            x, y = s["points"]["Touch-interact"]
            self.device.shell("input", "tap", str(x), str(y))
            time.sleep(.6)
        self.panel(panel)

    def command(self, name):
        self.device.run("shell", f"run-as {PACKAGE} sh -c 'echo {name} > files/f08-command.txt'")
        self.wait(name, lambda s: s["command"] == name)

    def shot(self, panel, filename):
        self.panel(panel)
        time.sleep(1.0)  # Allow the native GL surface to present the new panel.
        print(f"F08 {filename} {self.device.screenshot(self.out / (filename + '.png'))}", flush=True)


def clear_command(d):
    d.run("shell", "run-as", PACKAGE, "rm", "-f", "files/f08-command.txt")


def enter(d, out, api, serial, first=False):
    clear_command(d)
    d.click("趣味练")
    view(d, "开始")
    if first:
        shot(d, out, "P27")
    d.click("开始")
    if first:
        window = ForestDevice(serial)
        wait_for("P28 overlay", lambda: ":id/loading_woods" in window.shell("dumpsys", "activity", "top"))
        time.sleep(.6)
        shot(d, out, "P28")
    return Forest(serial, out)


def exercise(serial, d, out, api, role):
    launch(d)
    sign_in(d, "80801" if role == "phone" else "80802", "full")
    view(d, "今日学习计划")
    api.restriction = "STRICT_DAY"
    d.click("趣味练")
    view(d, "修改学习模式")
    shot(d, out, "P09")
    d.click("我知道了")
    api.restriction = None
    game = enter(d, out, api, serial, first=True)
    game.shot("FunTutorial", "tutorial")
    game.tap("Continue")
    game.command("cage0")
    assert [c["cardNo"] for c in game.panel(None)["cages"]] == [132, 130]
    # Never rewind the service or game clocks. Use the same real touch on either side of the gate.
    game.interact("cage")
    while time.monotonic() - api.started < 29.5:
        s = game.wait("waiting for capture gate", lambda s: True)
        assert not any(key.startswith("Ball-") for key in s["points"]) and not api.attempts
        time.sleep(.35)
    time.sleep(max(0, 31 - (time.monotonic() - api.started)))
    game.open_site("cage", "FunChoice")
    game.shot("FunChoice", "P30-a")
    game.tap("Ball-advanced")
    game.shot("FunWaiting", "P30-b")
    game.shot("FunCaptureRetry", "P30-retry")
    game.tap("Retry")
    game.shot("FunHit", "P31-hit")
    assert api.attempts == [(0, "advanced"), (0, "advanced")] and api.ball_balance["advanced"] == 1
    caught = api.accepted[0]["spriteId"]
    game.tap("Continue")
    game.command("cage1")
    game.open_site("cage", "FunChoice")
    game.panel("FunChoice")
    game.tap("Ball-normal")
    game.shot("FunMiss", "P31-miss")
    game.tap("Continue")
    game.command("boss")
    for _ in range(6):
        if game.wait("guardian altar", lambda s: s["panel"] is None)["boss"] != "exploring":
            break
        game.tap("Touch-interact")
        time.sleep(.7)
    game.command("guardian-hit")
    assert game.panel("FunChoice")["guardian"] in (None, 205)
    game.tap("Ball-master")
    game.shot("FunPity", "P31-pity")
    game.tap("Continue")
    game.command("portal")
    game.open_site("portal", "FunVictory")
    game.shot("FunVictory", "P32-win")
    check_game_errors(game.device, game.pid)
    refresh_paths = ["/api/balls", "/api/sprites", "/api/sprites/dex", "/api/fun/permission"]
    before = api.reads.copy()
    game.tap("Return")
    view(d, "今日学习计划")
    eventually(lambda: all(api.reads[k] > before[k] for k in refresh_paths), "home did not reload all four routes")
    d.click("精灵卡册")
    element(d, "album_sprite_" + caught)
    shot(d, out, "P23-captured")
    d.tap(element(d, "album_back"))
    view(d, "今日学习计划")
    game = enter(d, out, api, serial)
    game.panel(None)
    game.command("trainer-hit")
    game.shot("FunDefeat", "P32-loss")
    check_game_errors(game.device, game.pid)
    game.tap("Study")
    element(d, "fun-study-highlight")
    shot(d, out, "P07-study")
    assert api.endings == [True, False], api.endings
    game = enter(d, out, api, serial)
    game.panel(None)
    game.device.shell("input", "keyevent", "KEYCODE_BACK")
    game.panel("Pause")
    game.tap("ExitForest")
    game.panel("FunExit")
    game.tap("Return")
    view(d, "今日学习计划")
    assert api.endings == [True, False, None] and not api.errors, (api.endings, api.errors)
    print(f"F08 OK {role} | same-slot receipt replay | hit/miss/pity | album & study | won=true,false,null", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("serial")
    parser.add_argument("role", choices=["phone", "tablet"])
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if not args.serial.startswith("emulator-"):
        parser.error("use a local emulator")
    args.output.mkdir(parents=True, exist_ok=True)
    device = Device(args.serial)
    device.dump = "/data/local/tmp/f08-" + uuid4().hex + ".xml"
    device.run("shell", "input", "keyevent", "KEYCODE_WAKEUP")
    device.run("shell", "wm", "dismiss-keyguard")
    try:
        with fixture(ForestService()) as (api, port), temporary_source(device, port):
            exercise(args.serial, device, args.output, api, args.role)
    finally:
        clear_command(device)
        device.run("shell", "rm", "-f", device.dump)
