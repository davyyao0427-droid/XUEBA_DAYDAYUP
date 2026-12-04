#!/usr/bin/env python3
"""Check P09, P27 and P28 on a landscape emulator with the regular F08 debug APK installed."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import time
from uuid import uuid4

from f02_gallery_check import DIGITS
from f03_practice_check import Device, PACKAGE, label
from f03_startup_check import sign_in, temporary_source, use_debug_endpoint
from f04_device import launch, shot, view
from f05_service import Rejected, fixture
from f06_device_check import Device as ForestDevice, check_game_errors, first_frame, wait_for
from f08_service import ForestService


class PreparationService(ForestService):
    permission_unavailable = False

    def get(self, path):
        if path == "/api/fun/permission" and self.permission_unavailable:
            raise Rejected(503, "DEPENDENCY_UNAVAILABLE")
        return super().get(path)


def verify_parent(device, output):
    device.click("修改学习模式")
    prompt, nodes = device.wait(lambda n: n.get("text", "").startswith("请依次点击"), "parent instruction")
    shot(device, output, "P09-parent")
    digits = [str(DIGITS.index(c) + 1) for c in prompt.get("text") if c in DIGITS]
    assert len(digits) == len(set(digits)) == 3
    for digit in digits:
        device.tap(next(n for n in nodes if label(n, digit)))
    view(device, "家长中心")
    device.run("shell", "input", "keyevent", "KEYCODE_BACK")


def check_preparation(device, output):
    with fixture(PreparationService()) as (api, port), temporary_source(device, port):
        launch(device)
        sign_in(device, "81802", "full")
        view(device, "今日学习计划")
        reasons = {
            "STRICT_DAY": "今天是学习日，周末再来玩吧",
            "OUT_OF_WINDOW": "当前不在允许的趣味练时段",
            "FUN_TIME_USED_UP": "今天的趣味练时间已用完",
            "STUDY_FIRST": "先完成今天的学习计划吧",
        }
        for code, message in reasons.items():
            api.restriction = code
            device.click("趣味练")
            view(device, message)
            view(device, "修改学习模式")
            shot(device, output, "P09-" + code)
            if code == "OUT_OF_WINDOW":
                verify_parent(device, output)
            else:
                device.click("我知道了")
            view(device, "今日学习计划")

        api.restriction = None
        device.click("趣味练")
        view(device, "我的球")
        view(device, "×2")
        view(device, "×1")
        shot(device, output, "P27")
        device.click("更换")
        view(device, "更换出战")
        selected = api.sprites[1]
        device.click("选择出战：" + selected["spriteId"])
        view(device, selected["name"])
        assert api.get("/api/profile")["profile"]["activeSprite"]["spriteId"] == selected["spriteId"]
        shot(device, output, "P27-switched")

        api.permission_unavailable = True
        device.click("开始")
        view(device, "网络不太好，这一局不能捕获精灵")
        assert api.run_id is None and not api.errors, api.errors
        shot(device, output, "P27-offline")
        print("F08 OK four restrictions, parent verification, active sprite and offline warning", flush=True)


def check_fake(device, serial, output):
    # Back up and restore the debug preferences even when this test selects another source.
    with use_debug_endpoint(device, "http://127.0.0.1:18808"):
        launch(device)
        for name in ["学霸天天练", "网络调试", "假数据", "老用户", "应用并读取配置"]:
            device.click(name)
        device.wait(lambda n: re.fullmatch(r"配置版本 [1-9]\d*", n.get("text", "")), "fake configuration")
        device.click("返回")
        user = str(818_000_000 + uuid4().int % 1_000_000_000_000)
        sign_in(device, user, "full")
        view(device, "今日学习计划")
        device.click("趣味练")
        view(device, "我的球")
        view(device, "×2")
        view(device, "×0")
        device.click("更换")
        selected = "bb" + str(2).zfill(30)
        device.click("选择出战：" + selected)
        view(device, "铁甲熊")
        shot(device, output, "P27-fake")

        # Read the same user/data-source scoped snapshot as ClientServices. Selecting above
        # has already persisted this account, but it must not have a run before starting.
        scope = hashlib.sha256(("fake-RETURNING\0local/" + user + "/full").encode()).hexdigest()
        snapshot = "files/fake-study-" + scope + ".json"

        def read_account():
            return json.loads(device.run("exec-out", "run-as", PACKAGE, "cat", snapshot))

        assert read_account().get("run") is None
        device.click("开始")
        window = ForestDevice(serial)
        wait_for("P28 overlay", lambda: ":id/loading_woods" in window.shell("dumpsys", "activity", "top"))
        time.sleep(.6)
        shot(device, output, "P28-fake")
        pid = first_frame(window, PACKAGE + ":game")
        check_game_errors(window, pid)
        account = read_account()
        active = account["account"]["profile"]["activeSprite"]
        assert (active["spriteId"], active["speciesNo"]) == (selected, 132)
        encounters = {e["slot"]: e for e in account["run"]["encounters"]}
        assert encounters[0]["guaranteed"]
        assert [(slot, e["cardNo"]) for slot, e in sorted(encounters.items())] == [(0, 132), (1, 130), (2, 205)]
        time.sleep(1)
        shot(device, output, "fake-forest-first-frame")
        print("F08 OK regular forest opened the selected fake account's run with three encounters", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("serial", help="selected Android emulator serial")
    parser.add_argument("output", type=Path, help="directory for landscape screenshots")
    parser.add_argument("--mode", choices=["native", "fake", "both"], default="both")
    args = parser.parse_args()
    if not re.fullmatch(r"emulator-\d+", args.serial):
        parser.error("use a local Android emulator")
    device = Device(args.serial)
    device.dump = "/data/local/tmp/f08-preparation-" + uuid4().hex + ".xml"
    args.output.mkdir(parents=True, exist_ok=True)
    device.run("shell", "input", "keyevent", "KEYCODE_WAKEUP")
    device.run("shell", "wm", "dismiss-keyguard")
    try:
        if args.mode in ("native", "both"):
            check_preparation(device, args.output)
        if args.mode in ("fake", "both"):
            check_fake(device, args.serial, args.output)
    finally:
        device.run("shell", "rm", "-f", device.dump)
