#!/usr/bin/env python3
"""Drive F04 via the installed debug app, with only a private ADB loopback endpoint."""
import argparse
from contextlib import contextmanager
from pathlib import Path
import struct
import subprocess
import time
from uuid import uuid4

from f03_practice_check import Device, PACKAGE, PROJECT, label, tag
from f03_startup_check import sign_in, use_debug_endpoint
from f04_service import local_study


def launch(device):
    # The login hierarchy is the readiness signal even when a loaded emulator
    # exceeds ActivityManager's fixed cold-start measurement timeout.
    device.run("shell", "am", "start", "-S", "-n", f"{PACKAGE}/cn.xueba.client.MainActivity")
    device.wait(lambda n: n.get("class") == "android.widget.EditText", "debug login", timeout=90)


def view(device, name):
    return device.wait(lambda n: label(n, name), name)[0]


def shot(device, out, name):
    png = device.run("exec-out", "screencap", "-p")
    w, h = struct.unpack(">II", png[16:24])
    assert w > h and png.startswith(b"\x89PNG")
    (out / (name + ".png")).write_bytes(png)
    print(f"F04 {w}×{h} {name}", flush=True)


def eventually(predicate, expected, seconds=15):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if predicate():
            return
        time.sleep(.15)
    raise AssertionError(expected)


def answer(device, q, index):
    progress = f"{index} / 20"
    device.wait(lambda n: label(n, progress), progress)
    kind = q["type"][-1]
    options = q.get("options", [])
    indices = [options.index(a) for a in q.get("answer", [])]
    if kind == "1":
        actions = ["flip_" + str(i) for i in range(1, len(q["cards"]))]
    elif kind in ("3", "5"):
        actions = [key for i, right in enumerate(indices) for key in (f"left_{i}", f"right_{right}")]
    elif kind == "7":
        actions = [f"token_{i}" for i in indices]
    else:
        actions = [f"option_{indices[0]}"]
    # The header already counts a submitted flip before its feedback delay ends.
    # Consecutive T1 prompts share the same tag. Only the next prompt's button is enabled.
    for key in actions:
        target, _ = device.wait(lambda n: tag(n, key) and n.get("enabled") == "true",
                                f"step {index+1}, available {key}")
        device.tap(target)
    print(f"F04 answered {index+1} {q['type']}", flush=True)


@contextmanager
def sever_transport(device, remote, host_port):
    device.run("reverse", "--remove", remote)
    try:
        yield
    finally:
        device.run("reverse", remote, f"tcp:{host_port}")


def exercise(device, out, role, api, remote, port, home_only=False):
    user = "40401" if role == "phone" else "40402"
    launch(device)
    sign_in(device, user, "full")
    view(device, "去学习 PK")
    if role == "tablet":
        view(device, "👇 点这里开始学习 PK")
    # Selecting a preview day must leave the primary start action unavailable.
    device.click("Day2")
    _, nodes = device.wait(lambda n: label(n, "仅供预览"), "Day2 preview")
    assert not any(label(n, "去学习 PK") and n.get("enabled") == "true" for n in nodes)
    assert not any(label(n, "👇 点这里开始学习 PK") for n in nodes)
    device.click("今日")
    view(device, "去学习 PK")
    view(device, api.get("/api/plan/today")["unit"]["days"][0]["sentences"][0]["english"])
    shot(device, out, "P07-a")
    device.click("出战精灵：金角甲")
    view(device, "更换出战")
    shot(device, out, "P08")
    if home_only:
        if role == "phone":
            # Verify the completed home layout independently. The full run reaches it via settlement.
            device.click("关闭")
            api.completed = True
            device.run("shell", "input", "keyevent", "KEYCODE_HOME")
            device.run("shell", "am", "start", "-n", f"{PACKAGE}/cn.xueba.client.MainActivity")
            view(device, "再来一局 PK")
            view(device, api.get("/api/plan/today")["unit"]["days"][0]["sentences"][0]["english"])
            shot(device, out, "P07-b")
        return
    device.click("更换出战")
    device.click("选择出战：" + api.sprites[1]["spriteId"])
    view(device, "出战精灵：齿轮蛙")
    view(device, "经验归属：齿轮蛙")
    device.click("去学习 PK")
    first, _ = device.wait(lambda n: tag(n, "exit"), "practice exit")
    device.tap(first)
    view(device, "继续学习")
    shot(device, out, "P19")
    device.click("继续学习")
    questions = api.round["questions"]
    if role == "tablet":
        for i in range(6):
            answer(device, questions[i], i)
        view(device, "6 / 20")
        eventually(lambda: len(api.steps) == 6, "six steps accepted")
        session_id = api.round["sessionId"]
        device.run("shell", "am", "force-stop", PACKAGE)
        launch(device)
        sign_in(device, user, "full")
        _, home_nodes = device.wait(lambda n: label(n, "去学习 PK"), "home after process death")
        assert not any(label(n, "👇 点这里开始学习 PK") for n in home_nodes)
        device.click("去学习 PK")
        view(device, "6 / 20")
        assert api.round["sessionId"] == session_id and api.starts == ["dailyPk", "dailyPk"]
        shot(device, out, "step-7-resumed")
        starts = list(api.starts)
        with sever_transport(device, remote, port):
            first, _ = device.wait(lambda n: tag(n, "exit"), "exit")
            device.tap(first)
            device.click("退出")
            view(device, "计划未刷新 · 重试")
            device.click("趣味练")
            view(device, "联网后才能确认是否可以进入趣味练")
            device.click("关闭")
            device.click("去学习 PK")
            view(device, f"{len(api.steps)} / 20")
            assert api.starts == starts, "offline resume contacted server"
        first, _ = device.wait(lambda n: tag(n, "exit"), "exit")
        device.tap(first)
        device.click("退出")
        view(device, "去学习 PK")
        api.book_finished = True
        device.run("shell", "input", "keyevent", "KEYCODE_HOME")
        device.run("shell", "am", "start", "-n", f"{PACKAGE}/cn.xueba.client.MainActivity")
        view(device, "本册已学完")
        shot(device, out, "book-complete")
        return

    assert not api.steps
    with sever_transport(device, remote, port):
        for i, q in enumerate(questions):
            answer(device, q, i)
        view(device, "结果稍后同步")
        shot(device, out, "P20-pending")
        assert not api.steps and not api.settlements
    view(device, "胜利！")
    assert len(api.steps) == 20 and api.batches == [20] and api.settlements == 1
    shot(device, out, "P20-a")
    device.click("返回")
    view(device, "太棒了")
    shot(device, out, "P21-a")
    device.click("太棒了")
    view(device, "收下")
    shot(device, out, "P21-b")
    device.click("收下")
    view(device, "再来一局 PK")
    shot(device, out, "P07-b")

    outcomes = [("invalid", "认真作答才有奖励哦", "P20-b"), ("cap", "今日经验已达上限", "P20-c"),
                ("max", "它已经满级啦，换一只精灵来培养吧", "P20-d"), ("unavailable", "去卡册", "P20-unavailable"),
                ("complete", "完成！", "P20-complete")]
    for pos, (mode, label_text, filename) in enumerate(outcomes):
        api.mode = mode
        if pos == 0:
            device.click("再来一局 PK")
        else:
            device.click("重新来一次" if pos == 1 else "再来一局")
        view(device, "19 / 20")
        answer(device, api.round["questions"][-1], 19)
        view(device, label_text)
        assert api.starts[-1] == "replayPk"
        assert api.settlements == pos + 2
        shot(device, out, filename)
    device.click("返回")
    view(device, "再来一局 PK")
    assert not any(label(n, "太棒了") or label(n, "收下") for n in device.screen())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("serial")
    parser.add_argument("role", choices=["phone", "tablet"])
    parser.add_argument("output", type=Path)
    parser.add_argument("--home-only", action="store_true", help="verify the first gesture, sentence visibility and home layout")
    parser.add_argument("--apk", type=Path, default=PROJECT / "app/build/outputs/apk/debug/app-debug.apk")
    args = parser.parse_args()
    if not args.serial.startswith("emulator-"):
        parser.error("use a dedicated Android emulator")
    device = Device(args.serial)
    device.dump = f"/data/local/tmp/f04-{uuid4().hex}.xml"
    args.output.mkdir(parents=True, exist_ok=True)
    assert b"Success" in subprocess.check_output([*device.adb, "install", "-r", str(args.apk)], timeout=240)
    device.run("shell", "input", "keyevent", "KEYCODE_WAKEUP")
    device.run("shell", "wm", "dismiss-keyguard")
    with local_study() as (api, port):
        remote = "tcp:" + device.run("reverse", "tcp:0", f"tcp:{port}").decode().strip()
        try:
            with use_debug_endpoint(device, "http://127.0.0.1:" + remote.split(":")[1]):
                exercise(device, args.output, args.role, api, remote, port, args.home_only)
                assert not api.errors, api.errors
                print(f"F04 OK {args.role} | starts={api.starts} | batches={api.batches} | settle={api.settlements}")
        finally:
            device.run("reverse", "--remove", remote)
            device.run("shell", "rm", "-f", device.dump)


if __name__ == "__main__":
    main()
