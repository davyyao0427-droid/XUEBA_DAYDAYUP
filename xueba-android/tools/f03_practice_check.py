#!/usr/bin/env python3
"""Run the F03 seven-question preview twice on a landscape Android emulator."""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import time
import xml.etree.ElementTree as ET
import zlib

PROJECT = Path(__file__).resolve().parents[1]
PACKAGE = next(line.split("=", 1)[1] for line in (PROJECT / "gradle.properties").read_text().splitlines()
               if line.startswith("xuebaPackage="))
SAMPLE = PROJECT / "core-network/src/main/resources/xueba-samples/practice_dailyPk.json"


def open_preview(device):
    more, _ = device.wait(lambda n: label(n, "更多"), "debug preview entry")
    left, top, right, bottom = bounds(more)
    x, y = str((left + right)//2), str((top + bottom)//2)
    device.run("shell", "input", "swipe", x, y, x, y, "750")


def bounds(node):
    return tuple(map(int, re.fullmatch(r"\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]", node.get("bounds")).groups()))


def label(node, value):
    return value in (node.get("text"), node.get("content-desc"))


def tag(node, value):
    return node.get("resource-id", "").split("/")[-1] == "f03_" + value


class Device:
    def __init__(self, serial):
        sdk = Path(os.environ.get("ANDROID_HOME", Path.home() / "Library/Android/sdk"))
        self.adb = [shutil.which("adb") or str(sdk / "platform-tools/adb"), "-s", serial]
        self.dump = "/data/local/tmp/xueba-f03.xml"

    def run(self, *args):
        return subprocess.check_output([*self.adb, *args], timeout=60)

    def screen(self):
        status = self.run("shell", "uiautomator", "dump", self.dump)
        if self.dump.encode() not in status:
            raise ValueError("UIAutomator did not produce a fresh hierarchy")
        return list(ET.fromstring(self.run("exec-out", "cat", self.dump)).iter("node"))

    def wait(self, match, expected, timeout=35):
        end = time.monotonic() + timeout
        nodes = []
        while time.monotonic() < end:
            try:
                nodes = self.screen()
            except (ValueError, ET.ParseError, subprocess.CalledProcessError):
                continue
            found = next((n for n in nodes if match(n)), None)
            if found is not None:
                return found, nodes
        visible = [(n.get("resource-id"), n.get("text"), n.get("content-desc"))
                   for n in nodes if n.get("package") == PACKAGE]
        foreground = self.run("shell", "dumpsys", "activity", "activities").decode(errors="replace")
        resumed = next((line.strip() for line in foreground.splitlines() if "topResumedActivity=" in line), "unknown")
        raise AssertionError(f"F03 missing {expected}; foreground {resumed}; app nodes: {visible}")

    def tap(self, node):
        l, t, r, b = bounds(node)
        self.run("shell", "input", "tap", str((l + r) // 2), str((t + b) // 2))

    def click(self, name):
        node, _ = self.wait(lambda n: label(n, name), name)
        self.tap(node)

    def start(self, apk):
        installed = self.run("install", "-r", str(apk))
        assert b"Success" in installed, installed.decode(errors="replace")
        self.run("shell", "input", "keyevent", "KEYCODE_WAKEUP")
        self.run("shell", "wm", "dismiss-keyguard")
        started = self.run("shell", "am", "start", "-S", "-W", "-n", f"{PACKAGE}/cn.xueba.client.MainActivity")
        assert b"Status: ok" in started, started.decode(errors="replace")
        self.click("学霸天天练")
        self.click("网络调试")
        self.click("假数据")
        self.click("老用户")
        self.click("应用并读取配置")
        self.wait(lambda n: re.fullmatch(r"配置版本 [1-9]\d*", n.get("text", "")), "saved fake configuration")
        self.click("返回")
        edit, _ = self.wait(lambda n: n.get("class") == "android.widget.EditText", "user number")
        self.tap(edit)
        self.run("shell", "input", "text", "123")
        # The IME may cover the full/control buttons in landscape.
        self.run("shell", "input", "keyevent", "KEYCODE_BACK")
        self.click("full")
        self.click("登录")
        self.wait(lambda n: label(n, "主页"), "returning account home")

    def submit_and_check_feedback(self, node, expected_color):
        # Start sampling before the final tap. UIAutomator waits for idle and
        # a full-resolution uncompressed transfer can outlast the 1 s banner.
        left, top, right, bottom = bounds(node)
        x, y = (left + right) // 2, (top + bottom) // 2
        frames = self.run("exec-out", f"(sleep .15; input tap {x} {y} >/dev/null) & "
                          "for n in 1 2 3 4 5 6 7 8 9 10; do screencap | gzip -1; done; wait")
        while frames:
            decoder = zlib.decompressobj(16 + zlib.MAX_WBITS)
            raw = decoder.decompress(frames)
            frames = decoder.unused_data
            width, height, fmt = struct.unpack_from("<III", raw)
            header = len(raw) - width * height * 4
            assert fmt in (1, 2) and header in (12, 16), f"Unsupported Android framebuffer {fmt}/{header}"
            stride = width * 4
            ink = bytes.fromhex(expected_color) + b"\xff"
            for y in range(height * 2 // 3, height - 3, 3):
                start = header + y * stride + width
                row = raw[start:header + (y + 1) * stride]
                if ink * int(width * .40) in row:
                    return
        raise AssertionError(f"F03 missing rendered #{expected_color} answer feedback")


def tiles(q):
    kind = int(q["type"][-1])
    if kind == 1:
        return ["flip_" + str(i) for i in range(len(q["cards"]))]
    if kind in (3, 5):
        return [f"left_{i}" for i in range(len(q["left"]))] + [f"right_{i}" for i in range(len(q["options"]))]
    stem = "token" if kind == 7 else "option"
    return [f"{stem}_{i}" for i in range(len(q["options"]))]


def verify_tiles(nodes, q, width, height, density):
    assert not any(n.get("package") == PACKAGE and n.get("scrollable") == "true" for n in nodes), "Scrollable practice page"
    expected = tiles(q)
    tile_pattern = re.compile(r"f03_(?:flip|option|left|right|token)_\d+")
    rendered = [key[4:] for n in nodes if tile_pattern.fullmatch(key := n.get("resource-id", "").split("/")[-1])]
    assert sorted(rendered) == sorted(expected), f"{q['type']}: expected {expected}, rendered {rendered}"
    controls = {}
    for key in expected:
        node = next((n for n in nodes if tag(n, key)), None)
        assert node is not None, f"{q['type']}: missing {key}"
        l, t, r, b = bounds(node)
        minimum = round(44 * density / 160)
        assert 0 <= l < r <= width and 0 <= t < b <= height, f"{key} outside viewport"
        assert min(r-l, b-t) >= minimum - 1, f"{key} clipped or smaller than 44dp: {bounds(node)} density={density}"
        for other in controls.values():
            ol, ot, ore, ob = bounds(other)
            assert min(r, ore) <= max(l, ol) or min(b, ob) <= max(t, ot), f"{key}: overlapping options"
        controls[key] = node
    return controls


def answer(device, q, controls, nodes, correct, screenshot, feedback_color):
    kind = int(q["type"][-1])
    if kind == 1:
        # The first face is already visible and can replay its pronunciation.
        assert controls["flip_1"].get("enabled") == "true", "second card should be ready to flip"
        assert controls["flip_2"].get("enabled") == "false", "last card enabled out of order"
        device.tap(controls["flip_0"])
        device.tap(controls["flip_1"])
        device.wait(lambda n: label(n, q["cards"][1]["chinese"]), "second card revealed")
        actions = ["flip_2"]
    else:
        indices = [q["options"].index(a) for a in q["answer"]]
        if not correct:
            if len(indices) == 1 or kind in (3, 5):
                indices = [(indices[0] + 1) % len(q["options"])]
            else:
                indices.reverse()
        if kind in (3, 5):
            actions = [key for l, r in enumerate(indices) for key in (f"left_{l}", f"right_{r}")]
        elif kind == 7:
            # The undo must restore the token so it can be used in the final order.
            first = f"token_{indices[0]}"
            device.tap(controls[first])
            device.wait(lambda n: tag(n, first) and n.get("enabled") == "false", "chosen token disabled")
            device.tap(next(n for n in nodes if tag(n, "undo")))
            device.wait(lambda n: tag(n, first) and n.get("enabled") == "true", "undo restored token")
            actions = [f"token_{i}" for i in indices]
        else:
            if kind == 2:
                device.tap(next(n for n in nodes if tag(n, "audio")))
            actions = [f"option_{indices[0]}"]
    for index, key in enumerate(actions):
        if feedback_color and index == len(actions) - 1:
            device.submit_and_check_feedback(controls[key], feedback_color)
        else:
            device.tap(controls[key])
        # P13/P15 show a matched pair; P17 shows a partly assembled sentence.
        if screenshot and ((kind == 3 and index == 2) or (kind == 5 and index == 1)
                           or (kind == 7 and index == len(actions) - 2)):
            used = actions[0]
            device.wait(lambda n: tag(n, used) and n.get("enabled") == "false", "partial answer rendered")
            screenshot.write_bytes(device.run("exec-out", "screencap", "-p"))


def check(device, out, apk, design):
    snapshot = json.loads(SAMPLE.read_text())
    questions = [next(q for q in snapshot["questions"] if q["type"] == f"PK-T{i}") for i in range(1, 8)]
    tokens = json.loads((design / "tokens.json").read_text())["colors"]
    device.start(apk)
    out.mkdir(parents=True, exist_ok=True)
    density = int(re.findall(r"density: (\d+)", device.run("shell", "wm", "density").decode())[-1])
    open_preview(device)
    exit_button, _ = device.wait(lambda n: tag(n, "exit"), "practice exit")
    device.tap(exit_button)
    device.wait(lambda n: label(n, "主页"), "home after leaving practice")
    for wrong_round in (False, True):
        open_preview(device)
        attempts = [(q, not wrong_round) for q in questions]
        if wrong_round:
            attempts += [(q, True) for q in questions[1:]]
        for q, correct in attempts:
            kind = int(q["type"][-1])
            _, nodes = device.wait(lambda n: tag(n, f"question_T{kind}"), q["type"])
            png = device.run("exec-out", "screencap", "-p")
            assert png[:8] == b"\x89PNG\r\n\x1a\n"
            w, h = struct.unpack(">II", png[16:24])
            assert w > h, f"Unexpected orientation {w}x{h}"
            controls = verify_tiles(nodes, q, w, h, density)
            screenshot = None if wrong_round else out / f"P{kind + 10}.png"
            if screenshot and kind not in (3, 5, 7):
                screenshot.write_bytes(png)
            feedback_color = tokens["success" if correct else "accent"].lstrip("#") if kind != 1 else None
            answer(device, q, controls, nodes, correct, screenshot, feedback_color)
            print(f"F03 {w}×{h} {q['type']} {'flip' if kind == 1 else ('correct' if correct else 'wrong')}", flush=True)
        device.wait(lambda n: label(n, "主页"), "preview finished")
    print(f"F03 seven layouts, six correct and incorrect verdicts, six repeats · {out}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("serial")
    parser.add_argument("output", type=Path)
    parser.add_argument("--apk", type=Path, default=PROJECT / "app/build/outputs/apk/debug/app-debug.apk")
    parser.add_argument("--design", type=Path, default=PROJECT.parent / "cocos-explore-map/design")
    args = parser.parse_args()
    device = Device(args.serial)
    try:
        check(device, args.output, args.apk, args.design)
    finally:
        device.run("shell", "rm", "-f", device.dump)
