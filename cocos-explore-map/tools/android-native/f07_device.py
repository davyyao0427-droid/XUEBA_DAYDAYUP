#!/usr/bin/env python3
"""Exercise the F07 observation APK on one Android emulator with real adb touch events."""
import argparse
import importlib.util
import json
import runpy
from pathlib import Path
import time


def load_device_tools(directory):
    path = directory / 'f06_device_check.py'
    spec = importlib.util.spec_from_file_location('forest_device', path)
    if not path.is_file() or spec is None or spec.loader is None:
        raise ValueError(f'F06 device tools unavailable at {path}. Set --android-tools.')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class Observation:
    def __init__(self, device, pid):
        self.device = device
        self.pid = pid
        self.state = None

    def wait(self, label, predicate, timeout=35):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            log = self.device.run('logcat', '-d', '--pid=' + self.pid, '-v', 'raw', '-e', 'F07_STATE')
            for line in reversed(log.decode(errors='replace').splitlines()):
                pos = line.find('F07_STATE ')
                if pos < 0:
                    continue
                try:
                    self.state, _ = json.JSONDecoder().raw_decode(line[pos + len('F07_STATE '):])
                except json.JSONDecodeError:
                    continue
                if predicate(self.state):
                    return self.state
                break
            time.sleep(.2)
        raise RuntimeError(f'F07 timed out waiting for {label}. Latest observation: '
                           + json.dumps(self.state, ensure_ascii=False))

    def panel(self, name):
        return self.wait(f'panel {name}', lambda s: s['panel'] == name)

    def tap(self, key, group='controls'):
        pos = self.state[group].get(key)
        if not pos or len(pos) != 2:
            raise ValueError(f'{key} absent from {group} on {self.state["panel"]}: {self.state[group]}')
        self.device.shell('input', 'tap', *(str(round(v)) for v in pos))


def verify_action_graphic(path, controls):
    # Assert that JSB rendered the disk after resume, even when its Label and
    # touch target still exist. NativeTouchControls draws the disk in #FEDC36.
    atlas_tools = Path(__file__).resolve().parents[1] / 'asset-import/forest_art.py'
    width, height, rgba = runpy.run_path(str(atlas_tools))['decode_rgba'](path.read_bytes())
    cx, cy = controls['interact']
    half = abs(controls['inventory'][1] - controls['pause'][1]) // 2
    samples = []
    for y in range(cy - half, cy + half, 3):
        for x in range(cx - half, cx + half, 3):
            if not (0 <= x < width and 0 <= y < height):
                raise AssertionError('F07 interaction button extends beyond the screen')
            i = 4 * (y * width + x)
            red, green, blue = rgba[i:i + 3]
            samples.append(red >= 238 and 195 <= green <= 238 and blue < 87)
    if not samples or sum(samples) < len(samples) * .2:
        raise AssertionError('F07 interaction button lost its yellow disk after resume')


def verify(args):
    tools = load_device_tools(args.android_tools)
    device = tools.Device(args.serial)
    package = args.package
    device.run('install', '-r', str(args.apk))
    device.shell('input', 'keyevent', 'KEYCODE_WAKEUP')
    device.shell('wm', 'dismiss-keyguard')
    device.shell('am', 'force-stop', package)
    tools.start_launcher(device, package)
    button = tools.wait_for('debug forest launch', lambda: device.button(package, '启动森林关卡'))
    device.shell('input', 'tap', *button)
    pid = tools.first_frame(device, package + ':game')
    probe = Observation(device, pid)
    s = probe.wait('chest and controls ready', lambda s: s['panel'] is None and
                   s['chest'] is not None and 'move' in s['controls'])
    chest = s['chest']
    if s['used'] or s['collected'] is not None or s['jumped'] or s['moved'] > .05:
        raise AssertionError(f'F07 expected a fresh, stationary trainer and unopened chest {chest}: {s}')
    time.sleep(1)  # F06 loading overlay finishes fading after the GL first frame.
    x, y = (round(v) for v in s['controls']['move'])
    travel = max(20, round(x * .47))
    # Hold through a rendered frame even on a busy software-GPU emulator.
    device.shell('input', 'motionevent', 'DOWN', str(x), str(y))
    try:
        device.shell('input', 'motionevent', 'MOVE', str(x + travel), str(y))
        probe.wait('joystick moved trainer', lambda s: s['moved'] >= .15)
    finally:
        device.shell('input', 'motionevent', 'UP', str(x + travel), str(y))
    probe.tap('jump')
    probe.wait('trainer jumped and landed beside chest', lambda s: s['jumped'] and s['placed'])
    probe.tap('interact')
    probe.panel('Quiz')
    questions = []
    for _ in range(2):
        question = probe.state['q']
        if not question or not question['answer'] or question['id'] in questions:
            raise AssertionError(f'F07 expected two different chest questions: {questions}, {question}')
        questions.append(question['id'])
        for index in question['answer']:
            probe.tap(f'Option-{index}', 'buttons')
            # Match and order panels redraw after each selection.
            time.sleep(.35)
        probe.wait(f'completed question {question["id"]}', lambda s:
                   s['q'] is None or s['q']['id'] != question['id'])
    reward = probe.panel('Reward')['offer']
    if not reward:
        raise AssertionError('F07 reward panel has no first offer')
    probe.tap('Reward-0', 'buttons')
    probe.wait('chosen reward entered inventory', lambda s: s['panel'] is None and
               s['chest'] == chest and s['used'] and s['collected'] == reward)
    probe.tap('inventory')
    probe.panel('Inventory')
    probe.tap('CloseBag', 'buttons')
    probe.panel(None)
    probe.tap('pause')
    probe.panel('Pause')
    probe.tap('Resume', 'buttons')
    probe.panel(None)
    device.shell('input', 'keyevent', 'KEYCODE_HOME')
    def forest_stopped():
        dump = device.shell('dumpsys', 'activity', 'activities')
        for entry in dump.split('* Hist ')[1:]:
            if 'cn.xueba.client.game.ForestActivity' in entry.splitlines()[0]:
                return any(line.strip().startswith('state=STOPPED ') for line in entry.splitlines())
        return False
    tools.wait_for('forest activity stopped in background', forest_stopped)
    # Bring forward the same launcher task that originally opened ForestActivity.
    tools.start_launcher(device, package)
    tools.wait_for('forest window focused', lambda: any(
        'mCurrentFocus=' in line and 'cn.xueba.client.game.ForestActivity' in line
        for line in device.shell('dumpsys', 'window').splitlines()))
    probe.panel('Pause')
    if device.pid(package + ':game') != pid:
        raise AssertionError('F07 background/foreground replaced the game process')
    # Android can briefly keep its transition surface on top of the game.
    for attempt in range(3):
        probe.tap('Resume', 'buttons')
        try:
            final = probe.wait('resumed forest', lambda state: state['panel'] is None, timeout=4)
            break
        except RuntimeError:
            if attempt == 2 or probe.state['panel'] != 'Pause':
                raise
    time.sleep(.35)
    screen = device.screenshot(args.screenshot)
    verify_action_graphic(args.screenshot, final['controls'])
    tools.check_game_errors(device, pid)
    print(json.dumps({'serial': args.serial, 'screen': screen, 'chest': chest, 'questions': questions,
                      'moved': final['moved'], 'jumped': final['jumped'], 'acquired': reward,
                      'inventory': True, 'pause': True, 'background_pause': True}, ensure_ascii=False), flush=True)
    device.shell('am', 'force-stop', package)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('serial')
    parser.add_argument('apk', type=Path)
    parser.add_argument('screenshot', type=Path)
    parser.add_argument('--android-tools', type=Path,
                        default=Path(__file__).resolve().parents[3] / 'xueba-android/tools')
    parser.add_argument('--package', default='com.example.xuebattl')
    verify(parser.parse_args())
