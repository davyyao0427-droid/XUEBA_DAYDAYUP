#!/usr/bin/env python3
"""Exercise P10, P22 and vocabulary settlement through the installed landscape Android app."""
import argparse
from pathlib import Path
import struct
from uuid import uuid4

from f03_practice_check import Device, label, tag
from f03_startup_check import sign_in, temporary_source
from f04_device import eventually, launch, sever_transport, view
from f05_service import fixture


def named(node, name):
    return node.get("resource-id", "").split("/")[-1] == name


def shot(device, out, name):
    png = device.run("exec-out", "screencap", "-p")
    w, h = struct.unpack(">II", png[16:24])
    assert png.startswith(b"\x89PNG") and w > h
    (out / f"{name}.png").write_bytes(png)
    print(f"F05 {name} {w}×{h}", flush=True)


def tap_id(device, name):
    node, _ = device.wait(lambda n: named(n, name) and n.get("enabled") == "true", name)
    device.tap(node)


def assert_levels(device, current):
    _, nodes = device.wait(lambda n: label(n, f"第 {current} 关 开始"), f"level {current} current")
    for number in range(1, 6):
        assert any(named(n, f"f05_level_{number}") for n in nodes), number
        state = "已完成" if number < current else "开始" if number == current else "未解锁"
        desc = f"第 {number} 关 {state}"
        assert any(label(n, desc) for n in nodes), (desc, [n.get("content-desc") for n in nodes])
    return nodes


def answer(device, question, index, total):
    # Each answer taps real choice/pair controls. The fixture verifies every posted item and step.
    kind = question["type"]
    indices = [question["options"].index(value) for value in question["answer"]]
    if kind == "PK-T5":
        actions = [key for i, right in enumerate(indices) for key in (f"left_{i}", f"right_{right}")]
    else:
        assert kind in ("PK-T2", "PK-T4")
        actions = [f"option_{indices[0]}"]
    _, nodes = device.wait(lambda n: label(n, f"{index} / {total}"), f"question {index+1}")
    for name in actions:
        target = next((n for n in nodes if tag(n, name) and n.get("enabled") == "true"), None)
        if target is None:
            target, nodes = device.wait(lambda n: tag(n, name) and n.get("enabled") == "true", name)
        device.tap(target)
    print(f"F05 answer {index+1}/{total} {kind}", flush=True)


def study(device, api, out, role, port, overview_only=False):
    launch(device)
    sign_in(device, str(500000 + uuid4().int % 499999), "full")
    view(device, "去学习 PK")
    device.click("学习总览")
    _, nodes = device.wait(lambda n: label(n, "今天的计划还没开始，加油！"), "P10 teacher")
    for text in ("背单词", "单词复习", "单词讲解课", "读课文", "限时免费体验"):
        assert any(label(n, text) for n in nodes), text
    shot(device, out, "P10-a")
    tap_id(device, "f05_hub_tab_1")
    device.wait(lambda n: "精准练错题" in n.get("text", ""), "school practice preview")
    tap_id(device, "f05_hub_tab_2")
    device.wait(lambda n: "句型点拨" in n.get("text", ""), "advanced practice preview")
    tap_id(device, "f05_hub_tab_0")
    tap_id(device, "f05_hub_vocab")
    view(device, "完成今日学习计划才能开启哦")
    shot(device, out, "P10-b")
    assert not api.session_inputs

    api.completed = True
    tap_id(device, "f05_hub_vocab")
    nodes = assert_levels(device, 1)
    assert any(label(n, "今日首关 +60 经验") for n in nodes)
    assert any(label(n, "boat") for n in nodes)
    shot(device, out, "P22")
    device.tap(next(n for n in nodes if named(n, "f05_level_5")))
    assert_levels(device, 1)
    assert not api.session_inputs, "locked level should not open a session"
    api.reject_start = True
    tap_id(device, "f05_level_1")
    view(device, "完成今日学习计划才能开启哦")
    assert not api.session_inputs
    shot(device, out, "P10-server-409")
    if overview_only:
        return
    api.reject_start = False
    tap_id(device, "f05_hub_vocab")
    tap_id(device, "f05_level_1")
    view(device, "翻卡学词")
    shot(device, out, "P22-guide")
    questions = api.round["questions"]
    words = {w["english"]: w for w in api.get("/api/vocab/park")["words"]}
    seen = set()
    assert len(words) == 10
    while len(seen) < len(words):
        word, nodes = device.wait(lambda n: n.get("text") in words and n.get("text") not in seen, "unseen guide word")
        english = word.get("text")
        assert any(label(n, words[english]["chinese"]) for n in nodes)
        seen.add(english)
        device.tap(next(n for n in nodes if named(n, "f05_guide_next")))
    view(device, "0 / 30")
    assert not api.steps, "local guide must not report practice steps"
    if role == "tablet":
        session_id = api.round["sessionId"]
        routes = [line.split() for line in device.run("reverse", "--list").decode().splitlines()]
        remote = next(route[-2] for route in routes if route[-1] == f"tcp:{port}")
        with sever_transport(device, remote, port):
            answer(device, questions[0], 0, len(questions))
            view(device, "1 / 30")
            tap_id(device, "f03_exit")
            view(device, "进度会保留，下次可以接着做")
            device.click("退出")
            assert_levels(device, 1)
            tap_id(device, "f05_vocab_back")
            view(device, "计划未刷新 · 重试")
            shot(device, out, "P10-offline")
            tap_id(device, "f05_hub_vocab")
            assert_levels(device, 1)
            tap_id(device, "f05_level_1")
            _, resumed = device.wait(lambda n: label(n, "1 / 30"), "resumed second vocabulary question offline")
            assert not any(named(n, "f05_vocab_guide") for n in resumed)
            assert not api.steps
            assert [s["levelNo"] for s in api.session_inputs] == [1]
            shot(device, out, "P22-resumed")
        eventually(lambda: len(api.steps) == 1, "offline vocabulary answer delivered after reconnect")
        assert api.round["sessionId"] == session_id and api.steps[0]["questionId"] == questions[0]["questionId"]
        print("F05 offline resume via P22 and P10 · same session · 1 queued answer delivered", flush=True)
        return

    for index, question in enumerate(questions):
        answer(device, question, index, len(questions))
    _, nodes = device.wait(lambda n: label(n, "返回关卡"), "first reward")
    shot(device, out, "P22-first-reward")
    labels = [n.get("text", "") for n in nodes]
    assert any("+60 经验" in text for text in labels), labels
    assert "高级球 ×1" in labels, labels
    assert len(api.steps) == 30 and api.settlements == 1
    device.click("返回关卡")
    assert_levels(device, 2)
    tap_id(device, "f05_level_2")
    view(device, "29 / 30")
    assert len(api.steps) == 29
    answer(device, api.round["questions"][-1], 29, 30)
    _, nodes = device.wait(lambda n: label(n, "返回关卡"), "second settlement")
    shot(device, out, "P22-second-no-reward")
    assert not any(named(n, "f05_reward_panel") or label(n, "获得奖励") or
                   "经验" in n.get("text", "") or "高级球" in n.get("text", "") for n in nodes)
    assert api.result["xp"] == api.result["advancedBalls"] == 0
    assert api.settlements == 2 and [s["levelNo"] for s in api.session_inputs] == [1, 2]
    device.click("返回关卡")
    assert_levels(device, 3)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("serial")
    parser.add_argument("role", choices=("phone", "tablet"))
    parser.add_argument("output", type=Path)
    parser.add_argument("--overview-only", action="store_true", help="recheck the overview, plan gate and level map")
    args = parser.parse_args()
    if not args.serial.startswith("emulator-"):
        parser.error("Use a dedicated emulator")
    device = Device(args.serial)
    device.dump = f"/data/local/tmp/xueba-f05-study-{uuid4().hex}.xml"
    args.output.mkdir(parents=True, exist_ok=True)
    try:
        with fixture() as (api, port), temporary_source(device, port):
            device.run("shell", "input", "keyevent", "KEYCODE_WAKEUP")
            device.run("shell", "wm", "dismiss-keyguard")
            study(device, api, args.output, args.role, port, args.overview_only)
            assert not api.errors, api.errors
            print(f"F05 study {args.role} OK · vocab sessions {api.session_inputs} · settlements {api.settlements}", flush=True)
    finally:
        device.run("shell", "rm", "-f", device.dump)


if __name__ == "__main__":
    main()
