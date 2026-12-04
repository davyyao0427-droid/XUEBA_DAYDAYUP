#!/usr/bin/env python3
"""Exercise a fresh control account on an installed F10 APK against the local Go API."""
import argparse
from pathlib import Path
import re
import time
import tempfile
from PIL import Image
from uuid import uuid4

from f03_practice_check import Device, PACKAGE, label
from f03_startup_check import sign_in, temporary_source
from f04_device import launch, shot, view
from f08_offline_device import labels
from f09_device import back, element, parent, scroll_to, tap
from f10_device import LocalAccount, answer, measured_startup


class ControlDevice(Device):
    checking = False
    wait_before_answer = False

    def tap(self, node):
        if self.wait_before_answer:
            # The service counts answers under 1.5s as rapid. Wait after the first enabled
            # answer tile is visible, when the previous feedback has actually finished.
            time.sleep(1.8)
            self.wait_before_answer = False
        super().tap(node)

    def screen(self):
        nodes = super().screen()
        if self.checking:
            for node in nodes:
                if node.get("package") != PACKAGE:
                    continue
                visible = " ".join(node.get(key, "") for key in ("text", "content-desc", "resource-id"))
                for forbidden in ("精灵", "趣味练", "高级球", "大师球", "经验", "卡册", "捕获", "出战", "先学后玩",
                                  "f05_reward_panel", "active-sprite-", "reward-owner-", "f09_onboarding_starter",
                                  "f09_fun_prompt", "f09_mode_weekdayStudy", "f09_study_first", "f09_fun_"):
                    assert forbidden not in visible, f"F10 control exposed {visible}"
        return nodes


def practice(d, account, kind, out):
    questions = account.practice(kind, "questions")
    expected = {"onboarding": 3, "dailyPk": 20}
    assert len(questions) == expected[kind]
    for i, q in enumerate(questions):
        d.wait_before_answer = q["type"] != "PK-T1"
        answer(d, q, i, len(questions), out)
    receipt = account.practice(kind, "settlement_result")
    assert receipt["valid"] and receipt["xp"] == 0 and receipt["advancedBalls"] == 0, receipt
    assert not receipt.get("spriteId") and not receipt.get("milestoneRewards")
    return receipt


def check(d, account, out, release):
    launch(d)
    tap(d, "control")
    d.checking = True
    tap(d, "学霸天天练")
    view(d, "网络调试")
    tap(d, "返回")
    sign_in(d, str(account.uid), "control")
    # The animated startup screen can disappear before UIAutomator becomes idle.
    # Check the captured pixels while the local relay is holding the first config read.
    time.sleep(.55)
    shot(d, out, "loading")
    try:
        loading_visible = any(label(node, "正在加载…") for node in d.screen())
    except ValueError:
        loading_visible = False
    finally:
        release.set()
    if not loading_visible:
        # Read the message in the bottom half of the saved frame if the live hierarchy
        # advanced to onboarding while Android waited for the animated UI to become idle.
        with tempfile.TemporaryDirectory() as workspace, Image.open(out / "loading.png") as screenshot:
            width, height = screenshot.size
            region = screenshot.crop((width // 4, height // 2, width * 3 // 4, height * 9 // 10))
            crop = Path(workspace) / "message.png"
            region.save(crop)
            loading_text = " ".join(text for text, _, _ in labels(crop))
            assert "正在加载" in loading_text and "精灵" not in loading_text, loading_text
    for i, (page, confirm) in enumerate((
            ("f09_onboarding_identity", "f09_identity_confirm"),
            ("f09_onboarding_book", "f09_book_confirm"),
            ("f09_onboarding_trainer", "f09_trainer_confirm")), start=1):
        element(d, page)
        view(d, f"第 {i} 步，共 4 步")
        if i == 1:
            tap(d, "f09_role_student")
            tap(d, "f09_grade_4")
        tap(d, confirm)
    practice(d, account, "onboarding", out)
    tap(d, "f09_practice_continue")
    view(d, "去学习 PK")
    profile = account.get("/api/profile")["profile"]
    assert profile["experimentGroup"] == "control" and profile["onboardingStep"] == 6 and not profile.get("activeSprite")
    steps = account.sql(f"SELECT step FROM fp.fp_onboarding_receipt WHERE user_id={account.uid} ORDER BY step")
    assert steps.splitlines() == ["1", "2", "3", "5"], steps
    shot(d, out, "home")
    tap(d, "去学习 PK")
    assert practice(d, account, "dailyPk", out)["checkedIn"]
    view(d, "返回")
    shot(d, out, "settlement")
    tap(d, "返回")
    tap(d, "太棒了")
    view(d, "再来一局 PK")
    tap(d, "学习总览")
    tap(d, "f05_hub_vocab")
    element(d, "f05_level_1")
    shot(d, out, "vocabulary")
    tap(d, "f05_vocab_back")
    tap(d, "返回主页")
    tap(d, "家长中心")
    parent(d)
    tap(d, "去设置")
    element(d, "f09_app_90")
    back(d)
    tap(d, "f09_nav_product")
    view(d, "家长可以管控")
    tap(d, "f09_nav_report")
    report = account.get("/api/parent/report?range=7d")
    for title, period in (("今天", "today"), ("近 7 天", "last7Days")):
        tap(d, title)
        view(d, f"{report[period]['questionCount']} 道")
        assert report[period]["completedPlanDays"] == 1
    shot(d, out, "parent-report")
    back(d)
    back(d)
    tap(d, "更多")
    tap(d, "设置")
    d.tap(scroll_to(d, "f09_settings_feedback"))
    view(d, "提交")
    print("F10 control OK: onboarding 1/2/3/5, 23 answered, check-in, vocabulary, parent settings, report and feedback",
          flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("serial")
    parser.add_argument("output", type=Path)
    parser.add_argument("--port", type=int, default=18091)
    parser.add_argument("--database", default="f10-xueba-pg")
    args = parser.parse_args()
    if not re.fullmatch(r"emulator-\d+", args.serial) or not re.fullmatch(r"f10-xueba-pg(?:-\d+)?", args.database):
        parser.error("Use a local emulator and the F10 disposable database")
    d = ControlDevice(args.serial)
    d.dump = "/data/local/tmp/f10-control-" + uuid4().hex + ".xml"
    args.output.mkdir(parents=True, exist_ok=True)
    account = LocalAccount(args.port, args.database)
    try:
        with measured_startup(args.port) as (port, release), temporary_source(d, port):
            check(d, account, args.output, release)
    finally:
        d.run("shell", "rm", "-f", d.dump)
