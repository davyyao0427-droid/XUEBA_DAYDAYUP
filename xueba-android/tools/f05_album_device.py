#!/usr/bin/env python3
"""Exercise P23–26 through the F05 debug app on a local Android emulator."""
import argparse
from pathlib import Path
import struct
import time
from uuid import uuid4

from f03_practice_check import Device, bounds, label
from f03_startup_check import sign_in, temporary_source
from f04_device import launch
from f05_service import fixture


def node_id(node):
    return node.get("resource-id", "").split("/")[-1]


def element(device, key):
    return device.wait(lambda n: node_id(n) == key, key)[0]


def description(node):
    return " ".join(n.get("content-desc", "") for n in node.iter())


def tap(device, key):
    node = element(device, key)
    assert node.get("enabled") == "true", key
    device.tap(node)


def dialog_action(device, text):
    for _ in range(4):
        nodes = device.screen()
        action = next((n for n in nodes if n.get("clickable") == "true" and
                       any(label(child, text) for child in n.iter())), None)
        if action is not None:
            device.tap(action)
            return
        pane = next((n for n in nodes if n.get("scrollable") == "true"), None)
        if pane is None:
            continue
        l, t, r, b = bounds(pane)
        x = str((l + r) // 2)
        device.run("shell", "input", "swipe", x, str(b - (b - t) // 5), x, str(t + (b - t) // 5), "360")
    raise AssertionError(f"Missing dialog action {text}")


def shot(device, directory, name):
    # The hierarchy may appear before a sprite's packaged bitmap finishes loading.
    time.sleep(.45)
    png = device.run("exec-out", "screencap", "-p")
    width, height = struct.unpack(">II", png[16:24])
    assert png.startswith(b"\x89PNG") and width > height
    (directory / (name + ".png")).write_bytes(png)
    print(f"F05 album {width}×{height} {name}", flush=True)


def exercise(device, directory, api, role):
    launch(device)
    sign_in(device, "50513" if role == "phone" else "50514", "full")
    device.click("精灵卡册")
    first = api.sprites[0]
    chosen = api.details
    primary = "album_sprite_" + first["spriteId"]
    secondary = "album_sprite_" + chosen["spriteId"]
    initial = element(device, primary)
    assert "出战中" in description(initial), initial.attrib
    tap(device, primary)
    element(device, "album_detail")
    assert not any(node_id(n) == "album_stats" for n in device.screen())
    tap(device, "album_back")
    tap(device, "album_sort")
    device.click("等级")
    tap(device, "album_filter")
    device.click("SSR")
    dialog_action(device, "完成")
    _, nodes = device.wait(lambda n: node_id(n).startswith("album_sprite_"), "SSR results")
    assert all("SSR" in description(n) for n in nodes if node_id(n).startswith("album_sprite_"))
    tap(device, "album_filter")
    # First '全部' in this dialog corresponds to rarity, the second to attribute.
    device.click("全部")
    dialog_action(device, "完成")
    element(device, secondary)
    shot(device, directory, "P23")
    tap(device, secondary)
    element(device, "album_stats")
    shot(device, directory, "P24")
    tap(device, "album_activate")
    device.wait(lambda n: node_id(n) == "album_activate" and n.get("enabled") == "false", "active confirmed")
    tap(device, "album_back")
    assert "出战中" in description(element(device, secondary))
    assert "出战中" not in description(element(device, primary))
    tap(device, "album_tab_dex")
    _, nodes = device.wait(lambda n: node_id(n) == "album_dex_130", "dex tiles")
    states = [description(n) for n in nodes if node_id(n).startswith("album_dex_")]
    for state in ("，已拥有", "，见过未拥有", "未见过"):
        assert any(state in s for s in states), (state, states)
    shot(device, directory, "P25")
    tap(device, "album_capture_rules")
    device.wait(lambda n: label(n, "基础成功率"), "capture rules")
    shot(device, directory, "P25-rules")
    device.click("关闭")
    tap(device, "album_tab_exchange")
    tap(device, "album_rarity_SR")
    element(device, "album_go_fun")
    shot(device, directory, "P26-empty")
    tap(device, "album_rarity_R")
    for sprite in (first, chosen):
        assert element(device, "album_material_" + sprite["spriteId"]).get("enabled") == "false"
    for material in api.materials:
        tap(device, "album_material_" + material)
    tap(device, "album_target_130")
    if role == "phone":
        cells = [bounds(n) for n in device.screen() if node_id(n).startswith("album_material_")]
        tops = sorted({top for _, top, _, _ in cells})
        assert len(tops) >= 2, "expected two visible rows of materials"
        heights = [bottom - top for _, top, _, bottom in cells if top in tops[:2]]
        assert max(heights) - min(heights) <= 2, ("material row is clipped", heights)
    shot(device, directory, "P26")
    tap(device, "album_exchange")
    device.wait(lambda n: label(n, "兑换后不能撤销"), "irreversible confirmation")
    assert not api.orders
    shot(device, directory, "P26-confirm")
    dialog_action(device, "确认兑换")
    device.click("重试兑换")
    device.wait(lambda n: label(n, "已获得 齿轮蛙"), "awarded target")
    assert len(api.orders) == 2 and api.orders[0] == api.orders[1]
    assert len(api.sprites) == 10
    device.click("知道了")
    tap(device, "album_tab_mine")
    element(device, "album_sprite_" + api.award["spriteId"])
    tap(device, "album_back")
    device.wait(lambda n: label(n, "出战精灵：铁甲熊"), "updated home actor")
    device.click("出战精灵：铁甲熊")
    device.click("查看详情")
    element(device, "album_detail")
    assert not api.errors, api.errors
    print(f"F05 album OK {role} | owned 12 → 10 | two matching requests, one redemption", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("serial")
    parser.add_argument("role", choices=["phone", "tablet"])
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if not args.serial.startswith("emulator-"):
        parser.error("use a dedicated local emulator")
    args.output.mkdir(parents=True, exist_ok=True)
    device = Device(args.serial)
    device.dump = f"/data/local/tmp/f05-album-{uuid4().hex}.xml"
    try:
        device.run("shell", "input", "keyevent", "KEYCODE_WAKEUP")
        device.run("shell", "wm", "dismiss-keyguard")
        with fixture() as (api, port), temporary_source(device, port):
            try:
                exercise(device, args.output, api, args.role)
            except Exception:
                print([(node_id(n), n.get("text"), n.get("content-desc"), n.get("clickable"))
                       for n in device.screen() if n.get("package") == "com.example.xuebattl"], flush=True)
                raise
    finally:
        device.run("shell", "rm", "-f", device.dump)
