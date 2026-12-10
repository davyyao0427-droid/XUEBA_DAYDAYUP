"""Exercise Plaza08 on a disposable Android emulator using its real preparation screen and fake account."""
import argparse
import json
from pathlib import Path
import re
import sys
import time
from uuid import uuid4

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("android", type=Path)
parser.add_argument("serial")
parser.add_argument("role", choices=["phone", "tablet"])
parser.add_argument("output", type=Path)
args = parser.parse_args()
assert re.fullmatch(r"emulator-\d+", args.serial)
sys.path.insert(0, str(args.android.resolve() / "tools"))
from f03_practice_check import Device, PACKAGE, label
from f03_startup_check import sign_in, use_debug_endpoint
from f04_device import launch, view
from f05_album_device import element
from f06_device_check import Device as NativeDevice, check_game_errors, first_frame, wait_for

device = Device(args.serial)
device.dump = "/data/local/tmp/plaza08-" + uuid4().hex + ".xml"
native = NativeDevice(args.serial)
output = args.output
output.mkdir(exist_ok=True, parents=True)
screen_size, density = ((1688, 780), 320) if args.role == "phone" else ((1600, 1200), 240)
role = args.role
service = PACKAGE + "/cn.xueba.client.game.GameHostService"
command_file = "files/plaza08-test.txt"
suffix = 0

def screenshot(name):
    assert native.screenshot(output / f"{role}-{name}.png") == screen_size

def state(pid):
    raw = native.run("logcat", "-d", "--pid=" + pid, "-e", "PLAZA08_STATE", "-v", "raw", "-t", "40")
    for line in reversed(raw.decode(errors="replace").splitlines()):
        if "PLAZA08_STATE {" in line:
            return json.loads(line.split("PLAZA08_STATE ", 1)[1])
    return {}

def until(pid, desc, predicate, timeout=65):
    end = time.monotonic() + timeout
    last = {}
    while time.monotonic() < end:
        last = state(pid)
        if last and predicate(last):
            return last
        if last.get("panel") == "LevelUp":
            native.shell("input", "keyevent", "KEYCODE_1")
        time.sleep(.12)
    raise AssertionError(f"{desc}: {last}")

def tap(pid, name):
    s = until(pid, name, lambda r: name in r["points"])
    x, y = s["points"][name]
    native.shell("input", "tap", str(x), str(y))

def command(pid, name):
    global suffix
    suffix += 1
    value = name + "-" + str(suffix)
    device.run("shell", f"run-as {PACKAGE} sh -c 'echo {value} > {command_file}'")
    return until(pid, value, lambda r: r["lastCommand"] == value)

def bound():
    info = native.shell("dumpsys", "activity", "services", service)
    return "ConnectionRecord" in info and PACKAGE + ":game" in info

def ready(pid, join):
    return until(pid, "nine visible players", lambda r:
        r["joinCount"] == join and r["actors"] == 9 and r["count"].replace(" ", "") == "9/20"
        and r["plazaRoots"] == 1 and r["forestRoots"] == 0)

def memory(pid):
    r = command(pid, "gc")
    time.sleep(1.2)
    r = state(pid)
    mem = native.shell("dumpsys", "meminfo", pid)
    pss = re.search(r"TOTAL PSS:\s*([\d,]+)", mem)
    heap = re.search(r"^\s*Native Heap\s+([\d,]+)\s+(?:[\d,]+\s+){5}([\d,]+)", mem, re.M)
    assert pss and heap and r["graphics"]["buffers"] > 0 and r["graphics"]["textures"] > 0
    return dict(nodes=r["nodes"], graphics_bytes=r["graphics"],
                total_pss_kib=int(pss[1].replace(",", "")), native_heap_pss_kib=int(heap[1].replace(",", "")),
                native_heap_alloc_kib=int(heap[2].replace(",", "")))

def forest_ready(pid, number):
    r = until(pid, "forest opened", lambda s: s["forest"] and s["startCount"] == number and s["forestRoots"] == 1 and not s["plazaRoots"])
    if r["panel"] == "FunTutorial":
        tap(pid, "Continue")
    until(pid, "forest controls", lambda s: s["forest"] and s["startCount"] == number and s["panel"] == "")

def finish(pid, number, win):
    if win:
        command(pid, "boss")
        for _ in range(6):
            tap(pid, "Touch-interact")
            time.sleep(.65)
            if state(pid).get("boss") != "exploring":
                break
        command(pid, "guardian")
        until(pid, "guardian capture", lambda s: "Ball-normal" in s["points"], 100)
        tap(pid, "Ball-normal")
        tap(pid, "Continue")
        command(pid, "portal")
        # A level-up panel or the closing capture panel can consume the first touch.
        for _ in range(6):
            if state(pid).get("finishCount") == number:
                break
            tap(pid, "Touch-interact")
            time.sleep(.7)
    else:
        command(pid, "defeat")
    panel = "FunVictory" if win else "FunDefeat"
    r = until(pid, panel, lambda s: s["panel"] == panel and s["finishCount"] == number)
    expected = {"再来一局", "回广场"} | (set() if win else {"带它去学习"})
    assert set(r["points"]) & {"再来一局", "回广场", "带它去学习"} == expected
    return sorted(expected)

def fake_login(group):
    launch(device)
    for item in ["学霸天天练", "网络调试", "假数据", "老用户", "应用并读取配置"]:
        device.click(item)
    device.wait(lambda n: re.fullmatch(r"配置版本 [1-9]\d*", n.get("text", "")), "fake configuration")
    device.click("返回")
    sign_in(device, str(808000000 + uuid4().int % 100000000), group)
    view(device, "今日学习计划")

def exercise():
    native.shell("wm", "size", "x".join(map(str, screen_size)))
    native.shell("wm", "density", str(density))
    native.shell("input", "keyevent", "KEYCODE_WAKEUP")
    native.shell("wm", "dismiss-keyguard")
    fake_login("full")
    device.click("趣味练")
    view(device, "我的球")
    view(device, "进入广场")
    screenshot("preparation")
    main_pid = native.pid(PACKAGE)
    device.click("进入广场")
    pid = first_frame(native, PACKAGE + ":game")
    assert pid != main_pid
    ready(pid, 1)
    wait_for("bound host service", bound)
    time.sleep(.7)
    screenshot("plaza")
    metrics = [memory(pid)]
    buttons = []
    cycles = 5 if role == "tablet" else 1
    for i in range(1, cycles + 1):
        tap(pid, "匹配")
        until(pid, "match transition", lambda r: "匹配中" in r["points"] and r["startCount"] == i - 1)
        if i == 1:
            screenshot("matching")
        forest_ready(pid, i)
        win = role == "phone"
        buttons = finish(pid, i, win)
        if i == 1:
            screenshot("settlement")
        tap(pid, "回广场")
        ready(pid, i + 1)
        assert native.pid(PACKAGE + ":game") == pid and bound()
        metrics.append(memory(pid))
        print(role, "cycle", i, metrics[-1], flush=True)
    assert len({row["nodes"] for row in metrics}) == 1, metrics
    if cycles == 5:
        # Examine the steady portion after the first forest's engine and asset warm-up.
        steady = metrics[1:]
        for kind in ("buffers", "textures"):
            samples = [row["graphics_bytes"][kind] for row in steady]
            assert any(b <= a for a, b in zip(samples, samples[1:])), (kind, samples)
        for key in ("total_pss_kib", "native_heap_pss_kib"):
            samples = [row[key] for row in metrics[1:]]
            assert any(b <= a for a, b in zip(samples, samples[1:])), (key, samples)
        tap(pid, "匹配")
        forest_ready(pid, cycles + 1)
        finish(pid, cycles + 1, False)
        tap(pid, "再来一局")
        forest_ready(pid, cycles + 2)
        finish(pid, cycles + 2, False)
        tap(pid, "带它去学习")
        element(device, "fun-study-highlight")
    else:
        tap(pid, "返回")
    view(device, "今日学习计划")
    wait_for("game process exited", lambda: not native.pid(PACKAGE + ":game"))
    wait_for("host service unbound", lambda: not bound())
    check_game_errors(native, pid)
    assert main_pid == native.pid(PACKAGE)
    fake_login("control")
    _, nodes = device.wait(lambda n: label(n, "今日学习计划"), "control home")
    for hidden in ("趣味练", "我的球", "进入广场"):
        assert not any(label(node, hidden) for node in nodes)
    assert not native.pid(PACKAGE + ":game")
    result = dict(screen=screen_size, density=density, role=role, cycles=cycles,
                  players=9, initial_bots=8, same_game_process=True, host_bound_during_game=True,
                  host_unbound_after_exit=True, control_home_hides_preparation_and_plaza=True,
                  settlement_buttons=buttons, samples=metrics)
    if cycles == 5:
        result.update(replay_started_new_forest=True, study_highlight_visible=True)
    (output / f"{role}.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")

try:
    with use_debug_endpoint(device, "http://127.0.0.1:18808"):
        exercise()
finally:
    native.shell("am", "force-stop", PACKAGE)
    native.shell("run-as", PACKAGE, "rm", "-f", command_file)
    native.shell("rm", "-f", device.dump)
    native.shell("wm", "size", "reset")
    native.shell("wm", "density", "reset")
