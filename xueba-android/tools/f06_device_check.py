#!/usr/bin/env python3
"""Exercise the F06 debug APK on a selected emulator and capture the actual GL surface."""
import argparse
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import struct
import subprocess
import time
from xml.etree import ElementTree
from zipfile import ZipFile


class Device:
    def __init__(self, serial):
        sdk = Path(os.getenv('ANDROID_HOME', Path.home() / 'Library/Android/sdk'))
        self.adb = [shutil.which('adb') or str(sdk / 'platform-tools/adb'), '-s', serial]

    def run(self, *args, check=True):
        return subprocess.run([*self.adb, *args], check=check, stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE, timeout=120).stdout

    def shell(self, *args, check=True):
        return self.run('shell', shlex.join(args), check=check).decode().strip()

    def pid(self, name):
        return self.shell('pidof', '-s', name, check=False)

    def button(self, package, label):
        path = '/data/local/tmp/f06-window.xml'
        try:
            self.shell('uiautomator', 'dump', path)
            tree = ElementTree.fromstring(self.run('exec-out', 'cat', path))
            for node in tree.iter('node'):
                if node.get('package') == package and label in (node.get('text'), node.get('content-desc')):
                    left, top, right, bottom = map(int, re.findall(r'\d+', node.get('bounds')))
                    return str((left + right) // 2), str((top + bottom) // 2)
        except (subprocess.CalledProcessError, ElementTree.ParseError):
            return None
        finally:
            self.shell('rm', '-f', path, check=False)

    def screenshot(self, path):
        png = self.run('exec-out', 'screencap', '-p')
        if png[:8] != b'\x89PNG\r\n\x1a\n':
            raise RuntimeError('Unexpected screencap format')
        width, height = struct.unpack('>II', png[16:24])
        if width <= height:
            raise RuntimeError(f'Expected landscape, got {width}x{height}')
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(png)
        return width, height


def wait_for(label, predicate, timeout=60):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        result = predicate()
        if result:
            return result
        time.sleep(.25)
    raise RuntimeError(f'F06 timed out waiting for {label}')


def first_frame(device, process):
    pid = wait_for('game PID', lambda: device.pid(process))
    wait_for('Explore first frame', lambda: b'F06_FOREST_FIRST_FRAME' in
             device.run('logcat', '-d', '--pid=' + pid, '-e', 'F06_FOREST_FIRST_FRAME'), 120)
    return pid


def check_game_errors(device, pid):
    errors = r'(JS: |Uncaught )(TypeError|ReferenceError|Error):|compileShader.*failed|FATAL EXCEPTION|森林启动失败'
    lines = device.run('logcat', '-d', '--pid=' + pid, '-e', errors).decode(errors='replace')
    if re.search(errors, lines):
        raise RuntimeError('F06 game process reported a script, shader or Android runtime error')


def frame_rate(device, package):
    # API 35 reports per-layer presentation intervals from SurfaceFlinger. Sample after
    # startup so the loading overlay and launch animation do not enter the measurement.
    command = ('dumpsys', 'SurfaceFlinger', '--timestats')
    device.shell(*command, '-clear', '-enable')
    try:
        time.sleep(12)
        stats = device.shell(*command, '-dump')
    finally:
        device.shell(*command, '-disable')
    for layer in stats.split('layerName = ')[1:]:
        name = layer.splitlines()[0]
        if package not in name or 'SurfaceView' not in name:
            continue
        count = re.search(r'^totalFrames = (\d+)$', layer, re.M)
        fps = re.search(r'^averageFPS = ([.\d]+)$', layer, re.M)
        if count and fps and int(count[1]) >= 3 and float(fps[1]) > 0:
            return {'sample_seconds': 12, 'presented_frames': int(count[1]), 'average_fps': float(fps[1])}
    raise RuntimeError('No presentation statistics for the forest SurfaceView')


def start_launcher(device, package):
    component = device.shell('cmd', 'package', 'resolve-activity', '--brief', '-a',
                             'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', package)
    name = next(line for line in component.splitlines() if line.startswith(package + '/'))
    device.shell('am', 'start', '-W', '-n', name)


def uses_pause_menu(apk):
    # Debug exports keep their module names in the main Cocos script bundle.
    return b'NativeTouchControls' in apk.read('assets/assets/main/index.js')


def density(device):
    result = device.shell('wm', 'density')
    matches = re.findall(r'(?:Physical|Override) density:\s*(\d+)', result)
    if not matches:
        raise RuntimeError('Cannot determine the Android display density: ' + result)
    return int(matches[-1]) / 160


def quit_forest(device, width, height, pause_menu, pause_at, quit_x, quit_y):
    def tap(x, y):
        device.shell('input', 'tap', str(round(width * x)), str(round(height * y)))

    if pause_menu:
        if pause_at:
            tap(*pause_at)
        else:
            device.shell('input', 'keyevent', 'KEYCODE_ESCAPE')
        # The Cocos event listener for ExitForest is mounted on the next rendered pause frame.
        time.sleep(1)
        if quit_x is None:
            quit_x = .5
        if quit_y is None:
            # ExitForest is centred 64 dp below the middle of the pause panel.
            quit_y = .5 + 64 * density(device) / height
    tap(.95 if quit_x is None else quit_x, .5 if quit_y is None else quit_y)


def screen_fraction(text):
    value = float(text)
    if not 0 < value < 1:
        raise argparse.ArgumentTypeError('expected a screen fraction between 0 and 1')
    return value


def verify(args):
    with ZipFile(args.apk) as apk:
        settings = json.loads(apk.read('assets/src/settings.json'))
        if (settings.get('CocosEngine') != '3.8.8' or
                settings.get('launch', {}).get('launchScene') != 'db://assets/scenes/Explore.scene'):
            raise RuntimeError('APK does not launch the expected Creator forest scene')
        with apk.open('lib/arm64-v8a/libcocos.so') as engine:
            header = engine.read(20)
        if header[:4] != b'\x7fELF' or int.from_bytes(header[18:20], 'little') != 183:
            raise RuntimeError('Missing arm64 Cocos engine')
        pause_menu = uses_pause_menu(apk)
        embedded = 'assets/xueba-forest-host' in apk.namelist()
        if embedded == args.standalone:
            raise RuntimeError('Wrong APK type for the requested device test')
    device = Device(args.serial)
    package = args.package
    device.run('install', '-r', str(args.apk))
    device.shell('input', 'keyevent', 'KEYCODE_WAKEUP')
    device.shell('wm', 'dismiss-keyguard')
    device.shell('am', 'force-stop', package)
    started = time.monotonic()
    start_launcher(device, package)
    process = package
    if not args.standalone:
        main_pid = wait_for('main PID', lambda: device.pid(package))
        process += ':game'
        button = wait_for('debug launch button', lambda: device.button(package, '启动森林关卡'))
        started = time.monotonic()
        device.shell('input', 'tap', *button)
    game_pid = first_frame(device, process)
    seconds = time.monotonic() - started
    time.sleep(1)  # Allow the native first-frame fade to finish before reading pixels.
    width, height = device.screenshot(args.screenshot)
    print(json.dumps({'apk_bytes': args.apk.stat().st_size, 'screen': [width, height],
                      'first_frame_observed_seconds': round(seconds, 3)}, ensure_ascii=False), flush=True)
    if args.standalone:
        print(json.dumps(frame_rate(device, package)), flush=True)
        check_game_errors(device, game_pid)
        return
    check_game_errors(device, game_pid)
    if main_pid == game_pid:
        raise RuntimeError('Game and launcher have the same PID')
    # run-as must succeed: a permission failure is not proof of deletion.
    device.shell('run-as', package, 'test', '-d', 'files')
    device.shell('run-as', package, 'test', '!', '-e', 'files/fun_launch.json')
    # Use the actual Cocos quit control in the scene, exercising JS -> native dispatch.
    quit_forest(device, width, height, pause_menu, args.pause_at, args.quit_x, args.quit_y)
    wait_for('game exit', lambda: not device.pid(process))
    button = wait_for('home after quitGame', lambda: device.button(package, '启动森林关卡'))
    device.shell('input', 'tap', *button)
    if args.loading_screenshot:
        # UIAutomator waits for an idle hierarchy. A fast second launch can remove
        # the loading view during that wait, so inspect the live native view instead.
        wait_for('native P28 overlay', lambda: ':id/loading_woods' in
                 device.shell('dumpsys', 'activity', 'top'))
        time.sleep(.3)  # The activity transition briefly shows the previous window.
        device.screenshot(args.loading_screenshot)
    game_pid = first_frame(device, process)
    device.shell('run-as', package, 'kill', '-9', game_pid)
    wait_for('abnormal exit dialog', lambda: device.button(package, '森林关卡已中断'))
    confirm = wait_for('return to home action', lambda: device.button(package, '返回主页'))
    device.shell('input', 'tap', *confirm)
    wait_for('home after game crash', lambda: device.button(package, '启动森林关卡'))
    if device.pid(package) != main_pid or device.pid(process):
        raise RuntimeError('The original main process must survive both visits and the game must exit')
    print('F06 OK · 私有参数已消费、游戏内退出、强杀提示、返回原主页进程', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('serial')
    parser.add_argument('apk', type=Path)
    parser.add_argument('screenshot', type=Path)
    parser.add_argument('--package', required=True)
    parser.add_argument('--loading-screenshot', type=Path)
    parser.add_argument('--standalone', action='store_true')
    parser.add_argument('--pause-at', nargs=2, type=screen_fraction, metavar=('X', 'Y'),
                        help='F07 tap location for Pause, as screen fractions (default: Escape key)')
    parser.add_argument('--quit-x', type=screen_fraction, help='override Quit button x as a screen fraction')
    parser.add_argument('--quit-y', type=screen_fraction, help='override Quit button y as a screen fraction')
    verify(parser.parse_args())
