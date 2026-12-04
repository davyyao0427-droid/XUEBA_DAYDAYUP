#!/usr/bin/env python3
"""Run F09 through the installed Android UI on a disposable landscape emulator."""
import argparse
from pathlib import Path
import re
import time
from uuid import uuid4

from f02_gallery_check import DIGITS
from f03_practice_check import Device, PACKAGE, bounds, label
from f03_startup_check import sign_in, temporary_source
from f04_device import eventually, launch, shot, view
from f05_service import fixture
from f09_service import FamilyService


def matches(node, name):
    return label(node, name) or node.get("resource-id", "").split("/")[-1] == name


def element(d, name):
    return d.wait(lambda n: matches(n, name), name)[0]


def tap(d, name):
    d.tap(element(d, name))


def back(d):
    d.run("shell", "input", "keyevent", "KEYCODE_BACK")


def scroll_to(d, name, direction="down"):
    for _ in range(9):
        _, nodes = d.wait(lambda n: n.get("package") == PACKAGE, "app hierarchy before scrolling")
        found = next((n for n in nodes if matches(n, name) and bounds(n)[3] - bounds(n)[1] > 12), None)
        if found is not None:
            return found
        scrollable = [n for n in nodes if n.get("scrollable") == "true"]
        if not scrollable:
            time.sleep(.25)
            continue
        left, top, right, bottom = bounds(max(scrollable, key=lambda n: bounds(n)[3] - bounds(n)[1]))
        x = (left + right) // 2
        lo, hi = top + (bottom-top)//4, bottom - (bottom-top)//5
        start, end = (hi, lo) if direction == "down" else (lo, hi)
        d.run("shell", "input", "swipe", str(x), str(start), str(x), str(end), "350")
    raise AssertionError(f"F09 could not scroll to {name}")


def parent(d, out=None, lock=False):
    prompt, nodes = d.wait(lambda n: n.get("text", "").startswith("请依次点击"), "parent instruction")
    digits = [str(DIGITS.index(c) + 1) for c in prompt.get("text") if c in DIGITS]
    assert len(set(digits)) == 3
    if out:
        shot(d, out, "P33-a")
    if lock:
        wrong = "1" if digits[0] != "1" else "2"
        for _ in range(3):
            if any("秒后再试" in n.get("text", "") for n in nodes):
                break
            d.tap(next(n for n in nodes if label(n, wrong)))
            # Showing the error moves the number pad in the compact layout.
            _, nodes = d.wait(lambda n: label(n, "顺序有误，请重新点击") or "秒后再试" in n.get("text", ""),
                              "incorrect parent challenge")
        d.wait(lambda n: "秒" in n.get("text", "") and "请" in n.get("text", ""), "30-second lockout")
        shot(d, out, "P33-b")
        return
    for num in digits:
        d.tap(next(n for n in nodes if label(n, num)))


def login(d, user):
    launch(d)
    sign_in(d, user, "full")


def checked_parent_option(d, name, activate=False):
    for _ in range(3):
        option = scroll_to(d, name)
        if option.get("checked") == "true" or option.get("selected") == "true":
            return
        if not activate:
            break
        d.tap(option)
        nodes = d.screen()
        actual = next((n for n in nodes if matches(n, name)), None)
        if actual is not None and ("true" in (actual.get("checked"), actual.get("selected"))):
            return
        # An expanded weekend row can clip a switch at the lower edge of the compact form.
        scroll = max((n for n in nodes if n.get("scrollable") == "true"),
                     key=lambda n: bounds(n)[3] - bounds(n)[1], default=None)
        if scroll is not None:
            left, top, right, bottom = bounds(scroll)
            _, _, _, option_bottom = bounds(option)
            if option_bottom >= bottom - (bottom-top)//6:
                x = (left+right)//2
                d.run("shell", "input", "swipe", str(x), str(bottom-(bottom-top)//5),
                      str(x), str(top+(bottom-top)//3), "320")
    raise AssertionError((name, option.attrib))


def parent_flow(d, out, api, user):
    login(d, user)
    view(d, "今日学习计划")
    tap(d, "家长中心")
    parent(d, out, lock=True)
    back(d)
    view(d, "今日学习计划")
    assert api.reads["/api/parent/control"] == 0 and not api.saved_controls
    tap(d, "家长中心")
    parent(d)
    element(d, "f09_mode_free")
    shot(d, out, "P34")
    tap(d, "f09_mode_weekdayStudy")
    eventually(lambda: api.control["learningMode"] == "weekdayStudy", "weekday mode")
    tap(d, "去设置")
    element(d, "f09_fun_45")
    shot(d, out, "P35")
    for option in ("f09_fun_45", "f09_window", "f09_separate_weekend", "f09_weekend_fun_30",
                   "f09_weekend_study", "f09_study_first", "f09_app_90"):
        checked_parent_option(d, option, activate=True)
    tap(d, "f09_parent_save")
    eventually(lambda: api.control["appDailyMinutes"] == 90, "saved custom controls")
    expected = dict(learningMode="custom", funDailyMinutes=45, allowedWindow=api.control["allowedWindow"],
                    studyBeforePlay=True, separateWeekend=True, weekend=dict(funDailyMinutes=30, studyBeforePlay=True),
                    appDailyMinutes=90)
    assert expected["allowedWindow"] and api.control == expected, api.control
    tap(d, "f09_parent_back")
    view(d, "今日学习计划")
    tap(d, "家长中心")
    parent(d)
    tap(d, "去设置")
    for option in ("f09_fun_45", "f09_weekend_fun_30", "f09_app_90"):
        checked_parent_option(d, option)
    checked_parent_option(d, "f09_app_120", activate=True)
    tap(d, "f09_parent_save")
    eventually(lambda: api.control == dict(expected, appDailyMinutes=120), "single-field edit preserved entire object")
    tap(d, "f09_nav_report")
    element(d, "暂无学习记录")
    shot(d, out, "P36-empty")
    tap(d, "f09_parent_back")
    tap(d, "f09_nav_product")
    view(d, "学习让精灵变强")
    shot(d, out, "product")
    tap(d, "f09_nav_contact")
    element(d, "客服联系方式暂未配置")
    shot(d, out, "contact")
    api.empty_report = False
    tap(d, "f09_nav_report")
    view(d, "3 道")
    tap(d, "今天")
    shot(d, out, "P36-today")
    tap(d, "近 7 天")
    shot(d, out, "P36-week")
    d.tap(scroll_to(d, "bench"))
    shot(d, out, "P36-mistakes")
    tap(d, "f09_parent_back")
    tap(d, "f09_parent_back")
    view(d, "今日学习计划")
    parent_rest(d, out, api)
    print("F09 OK verification, all seven control fields, report periods, guarded single extension", flush=True)


def parent_rest(d, out, api):
    api.rest = True
    d.run("shell", "input", "keyevent", "KEYCODE_HOME")
    d.run("shell", "am", "start", "-n", f"{PACKAGE}/cn.xueba.client.MainActivity")
    view(d, "家长延长时间")
    back(d)
    view(d, "家长延长时间")
    shot(d, out, "P37-a")
    width, height = rest_frame(out / "P37-a.png")
    full = bounds(element(d, "f09_rest"))
    assert full == (0, 0, width, height), ("rest route does not fill the display", full, width, height)
    tap(d, "家长延长时间")
    parent(d)
    choice = element(d, "延长 15 分钟")
    shot(d, out, "P37-b")
    rest_frame(out / "P37-b.png")
    left, top, right, bottom = bounds(choice)
    x, y = (left + right)//2, (top + bottom)//2
    d.run("shell", f"input tap {x} {y} && input tap {x} {y}")
    view(d, "今日学习计划")
    assert api.extensions == [15] and not api.errors, (api.extensions, api.errors)


def rest_frame(path):
    from PIL import Image

    with Image.open(path) as frame:
        width, height = frame.size
        # Sample the outer edges beyond the foreground art and modal. A padded dialog used
        # to expose the home illustration behind the phone cutout and the status bar.
        edges = ((.015, .32), (.015, .70), (.985, .33), (.985, .66),
                 (.26, .018), (.64, .018), (.19, .978), (.82, .978))
        for x, y in edges:
            red, green, blue = frame.getpixel((int(width*x), int(height*y)))[:3]
            assert blue > green >= red and blue-red > 12, (path.name, x, y, (red, green, blue))
        return width, height


def rest_flow(d, out, api, user):
    login(d, user)
    view(d, "今日学习计划")
    parent_rest(d, out, api)
    print("F09 OK full-display rest, blocked back, parent gate and single extension", flush=True)


def settings_flow(d, out, api, user):
    alternate = api.books.pop()
    api.completed = True
    login(d, user)
    view(d, "今日学习计划")
    tap(d, "切换教材")
    confirm = element(d, "f09_book_confirm")
    assert confirm.get("enabled") == "false" and not api.profile_writes
    shot(d, out, "P38")
    back(d)
    view(d, "今日学习计划")
    api.books.append(alternate)
    tap(d, "切换教材")
    d.tap(scroll_to(d, "f09_book_card_fixture-second"))
    tap(d, "确认切换")
    view(d, "请家长操作")
    back(d)
    assert not api.profile_writes
    tap(d, "确认切换")
    parent(d)
    d.wait(lambda n: "验收教材" in n.get("text", "") and "Unit" in n.get("text", ""), "changed home plan")
    assert api.profile_writes == [{"bookId": "fixture-second"}], api.profile_writes
    view(d, "再来一局 PK")
    shot(d, out, "P07-changed-book")
    tap(d, "学习总览")
    tap(d, "切换教材")
    assert element(d, "f09_book_confirm").get("enabled") == "false"
    back(d)
    tap(d, "返回主页")
    view(d, "更多")
    from f03_practice_check import open_preview
    open_preview(d)
    tap(d, "f03_exit")
    view(d, "更多")
    tap(d, "更多")
    _, menu_nodes = d.wait(lambda n: label(n, "设置"), "more menu")
    expected_menu = ["学习 即将上线", "设置"]
    menu = [" ".join(n.get("text").split()) for n in menu_nodes if n.get("text")]
    assert menu == expected_menu, menu
    assert not any(label(n, "题型预览") for n in menu_nodes)
    shot(d, out, "P39-a")
    tap(d, "设置")
    view(d, "账号与安全")
    shot(d, out, "P39-b")
    d.tap(scroll_to(d, "账号与安全"))
    view(d, "账号与安全服务暂未接入")
    shot(d, out, "account-security")
    tap(d, "我知道了")
    d.tap(scroll_to(d, "意见反馈"))
    edit, _ = d.wait(lambda n: n.get("class") == "android.widget.EditText", "feedback editor")
    d.tap(edit)
    d.run("shell", "input", "text", "F09-feedback")
    back(d)
    view(d, "提交")
    shot(d, out, "P40-a")
    tap(d, "提交")
    view(d, "谢谢你的建议")
    shot(d, out, "P40-b")
    back(d)
    view(d, "设置")
    d.tap(scroll_to(d, "f09_settings_trainer", direction="up"))
    tap(d, "f09_trainer_orange")
    tap(d, "f09_skin_knight")
    tap(d, "随机")
    shot(d, out, "trainer-settings")
    tap(d, "保存")
    eventually(lambda: api.profile["trainerId"] == "orange" and api.profile["skinId"] == "knight",
               "saved trainer and outfit")
    assert api.profile["nickname"] != "小禾"
    d.tap(scroll_to(d, "f09_settings_trainer", direction="up"))
    for option in ("f09_trainer_orange", "f09_skin_knight"):
        node = element(d, option)
        assert node.get("checked") == "true" or node.get("selected") == "true", (option, node.attrib)
    d.wait(lambda n: n.get("class") == "android.widget.EditText" and n.get("text") == api.profile["nickname"],
           "saved nickname when reopening settings")
    back(d)

    def durable_files():
        return d.run("shell", f"run-as {PACKAGE} sh -c 'sha256sum databases/study-pk.db shared_prefs/debug_sources.xml files/config-*.json'")

    before_clear = durable_files()
    assert b"databases/study-pk.db" in before_clear and b"files/config-" in before_clear
    d.run("shell", "run-as", PACKAGE, "touch", "cache/f09-clear-me")
    d.tap(scroll_to(d, "f09_settings_cache"))
    tap(d, "取消")
    d.run("shell", f"run-as {PACKAGE} test -f cache/f09-clear-me")
    d.tap(scroll_to(d, "f09_settings_cache"))
    tap(d, "确定")
    eventually(lambda: b"missing" in d.run("shell", f"run-as {PACKAGE} sh -c 'test -f cache/f09-clear-me || echo missing'"),
               "cache file removed")
    assert durable_files() == before_clear, "clearing cache changed practice, connection settings or cached configuration"
    for index, name in enumerate(("隐私政策摘要", "个人信息收集清单", "应用权限", "第三方信息共享清单", "个人信息授权管理")):
        d.tap(scroll_to(d, name))
        view(d, "本页内容待法务提供。")
        shot(d, out, f"privacy-{index+1}")
        back(d)
    d.tap(scroll_to(d, "f09_settings_version"))
    view(d, "版本号 0.1")
    shot(d, out, "version")
    back(d)
    d.tap(scroll_to(d, "退出登录"))
    tap(d, "确定")
    d.wait(lambda n: n.get("class") == "android.widget.EditText", "returned to login")
    assert api.feedback == ["F09-feedback"] and not api.errors, (api.feedback, api.errors)
    print("F09 OK book switch, refreshed plan, profile, cache, five privacy pages, 204 feedback, logout", flush=True)


def onboarding_flow(d, out, api, user):
    def restart(expected):
        login(d, user)  # launch() force-stops the app before every start
        element(d, expected)

    restart("f09_onboarding_identity")
    restart("f09_onboarding_identity")
    tap(d, "f09_identity_confirm")
    view(d, "请选择你的年级哦~")
    shot(d, out, "P02-b")
    tap(d, "f09_role_parent")
    tap(d, "f09_grade_4")
    shot(d, out, "P02-a")
    tap(d, "f09_identity_confirm")
    element(d, "f09_onboarding_book")
    restart("f09_onboarding_book")
    d.wait(lambda n: "已选" in (n.get("text", "") + n.get("content-desc", "")), "selected textbook badge")
    shot(d, out, "P03")
    tap(d, "f09_book_confirm")
    element(d, "f09_onboarding_trainer")
    restart("f09_onboarding_trainer")
    shot(d, out, "P04")
    tap(d, "f09_trainer_confirm")
    element(d, "f09_onboarding_starter")
    restart("f09_onboarding_starter")
    tap(d, "f09_starter_back")
    tap(d, "骑士装")
    tap(d, "f09_trainer_confirm")
    element(d, "f09_onboarding_starter")
    assert api.profile["onboardingStep"] == 3 and api.profile["skinId"] == "knight"
    tap(d, "f09_starter_130")
    shot(d, out, "P05-a")
    tap(d, "f09_starter_confirm")
    element(d, "f09_celebration_start")
    shot(d, out, "P05-b")
    tap(d, "f09_celebration_start")
    element(d, "f03_option_0")
    shot(d, out, "first-practice")
    for index in range(3):
        if index == 1:
            restart("f03_option_0")
            view(d, "1 / 3")
        question = api.round["questions"][index]
        d.tap(element(d, "f03_option_" + str(question["options"].index(question["answer"][0]))))
        eventually(lambda: len(api.steps) == index + 1, "acknowledged question " + str(index + 1))
        if index < 2:
            view(d, f"{index + 1} / 3")
    element(d, "f09_practice_continue")
    restart("f09_practice_continue")
    shot(d, out, "first-settlement")
    api.hold_balls = True
    tap(d, "f09_practice_continue")
    eventually(lambda: api.profile["onboardingStep"] == 5 and api.ball_attempts > 0, "waiting to claim the ball grant")
    d.run("shell", "am", "force-stop", PACKAGE)
    api.hold_balls = False
    restart("f09_fun_prompt_start")
    assert api.profile["role"] == "parent" and api.profile["onboardingStep"] == 6
    assert len(api.sprites) == 1 and api.profile["activeSprite"]["spriteId"] == api.sprites[0]["spriteId"]
    assert api.ball_balance == {"advanced": 2, "master": 0} and api.settlements == 1
    restart("f09_fun_prompt_start")
    shot(d, out, "P06")
    tap(d, "f09_fun_prompt_start")
    view(d, "我的球")
    view(d, "×2")
    shot(d, out, "first-preparation")
    tap(d, "开始")
    leave_forest(d, out, api)
    view(d, "在这里进入家长中心，查看报告和设置学习模式")
    shot(d, out, "P07-parent")
    tap(d, "我知道了")
    view(d, "👇 点这里开始学习 PK")
    element(d, "active-sprite-" + api.profile["activeSprite"]["spriteId"])
    assert len(api.sprites) == 1 and api.ball_balance == {"advanced": 2, "master": 0} and not api.attempts
    shot(d, out, "P07-plan")
    tap(d, "更多")
    back(d)
    restart("今日学习计划")
    nodes = d.screen()
    assert all(not matches(n, "f09_fun_prompt_start") and not matches(n, "👇 点这里开始学习 PK") for n in nodes)
    assert api.endings in ([None], [False]) and not api.errors, (api.endings, api.errors)
    print("F09 OK force-stop at six steps, restore second answer and settled receipt, one sprite/two balls, real forest return", flush=True)


def leave_forest(d, out, api):
    from f06_device_check import Device as ForestDevice, first_frame, check_game_errors
    from f08_offline_device import labels
    from tempfile import TemporaryDirectory

    game = ForestDevice(d.adb[-1])
    pid = first_frame(game, PACKAGE + ":game")
    eventually(lambda: api.run_id is not None, "Cocos started the tutorial encounter")
    with TemporaryDirectory(prefix="f09-forest-") as tmp:
        frame = Path(tmp) / "frame.png"
        deadline = time.monotonic() + 110
        saw_tutorial = False
        last_pause = 0
        visible = []
        while time.monotonic() < deadline:
            w, h = game.screenshot(frame)
            visible = [(name.replace(" ", ""), x, y) for name, x, y in labels(frame)]

            def button(title):
                return next(((str(round(w*x)), str(round(h*y))) for name, x, y in visible if name == title), None)

            if not saw_tutorial:
                if any("第一次森林探索" in name or "第一只笼中精灵" in name for name, _, _ in visible) and button("继续"):
                    (out / "first-forest-tutorial.png").write_bytes(frame.read_bytes())
                    game.shell("input", "tap", *button("继续"))
                    saw_tutorial = True
                continue
            if api.endings:
                assert api.endings in ([None], [False]), api.endings
                title = "探索结束" if api.endings == [None] else "再接再厉"
                if any(title in name for name, _, _ in visible) and button("返回"):
                    (out / "first-forest-result.png").write_bytes(frame.read_bytes())
                    game.shell("input", "tap", *button("返回"))
                    break
            elif button("退出森林"):
                game.shell("input", "tap", *button("退出森林"))
            elif button("互动") and time.monotonic() - last_pause > 3:
                # Let the GL thread dismiss the tutorial before tapping the visible HUD pause button.
                # In both landscape layouts it sits just inside the top right of the safe area.
                game.shell("input", "tap", str(round(w - h*.038)), str(round(h*.066)))
                last_pause = time.monotonic()
        else:
            raise AssertionError(("forest tutorial, pause and confirmed return", api.endings, visible))
    check_game_errors(game, pid)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("serial")
    parser.add_argument("role", choices=("phone", "tablet"))
    parser.add_argument("output", type=Path)
    parser.add_argument("--flow", choices=("parent", "rest", "settings", "onboarding", "all"), default="all")
    args = parser.parse_args()
    if not re.fullmatch(r"emulator-\d+", args.serial):
        parser.error("use a local Android emulator")
    d = Device(args.serial)
    d.dump = "/data/local/tmp/f09-" + uuid4().hex + ".xml"
    args.output.mkdir(parents=True, exist_ok=True)
    d.run("shell", "input", "keyevent", "KEYCODE_WAKEUP")
    d.run("shell", "wm", "dismiss-keyguard")
    try:
        flows = (("parent", parent_flow), ("settings", settings_flow), ("onboarding", onboarding_flow))
        if args.flow == "rest":
            flows = (("rest", rest_flow),)
        for name, check in flows:
            if args.flow not in (name, "all"):
                continue
            with fixture(FamilyService(new=name == "onboarding")) as (api, port), temporary_source(d, port):
                check(d, args.output, api, str(900_000 + uuid4().int % 1_000_000_000))
    finally:
        d.run("shell", "rm", "-f", d.dump)
