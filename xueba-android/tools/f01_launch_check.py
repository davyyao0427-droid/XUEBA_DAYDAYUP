#!/usr/bin/env python3
"""Verify the installed debug launcher on one AVD and save its real framebuffer."""
import argparse
import os
from pathlib import Path
import shutil
import struct
import subprocess
import time
from xml.etree import ElementTree as ET


def check(serial, screenshot):
    project = Path(__file__).resolve().parents[1]
    package = next(line.split('=', 1)[1] for line in (project / 'gradle.properties').read_text().splitlines()
                   if line.startswith('xuebaPackage='))
    adb = shutil.which('adb')
    if not adb:
        sdk = os.environ.get('ANDROID_HOME') or str(Path.home() / 'Library/Android/sdk')
        adb = str(Path(sdk) / 'platform-tools/adb')
    base = [adb, '-s', serial]
    apk = project / 'app/build/outputs/apk/debug/app-debug.apk'
    subprocess.run(base + ['install', '-r', str(apk)], check=True)
    subprocess.run(base + ['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP'], check=True)
    subprocess.run(base + ['shell', 'wm', 'dismiss-keyguard'], check=True)
    resolved = subprocess.check_output(base + [
        'shell', 'cmd', 'package', 'resolve-activity', '--brief', '-a', 'android.intent.action.MAIN',
        '-c', 'android.intent.category.LAUNCHER', package
    ], text=True)
    component = next((line.strip() for line in resolved.splitlines() if line.startswith(package + '/')), None)
    if not component:
        raise RuntimeError(f'No launcher activity found for {package}')
    subprocess.run(base + ['shell', 'am', 'start', '-S', '-W', '-n', component], check=True)
    dump = '/data/local/tmp/xueba-f01-window.xml'
    try:
        for _ in range(8):
            subprocess.run(base + ['shell', 'uiautomator', 'dump', dump], check=True)
            tree = ET.fromstring(subprocess.check_output(base + ['exec-out', 'cat', dump]))
            labels = [item.get('text') for item in tree.iter('node')
                      if item.get('package') == package and item.get('text')]
            if labels == ['学霸天天练']:
                break
            time.sleep(1)
        else:
            raise RuntimeError(f'{serial} expected only the app title on screen, received {labels}')
        image = subprocess.check_output(base + ['exec-out', 'screencap', '-p'])
        if image[:8] != b'\x89PNG\r\n\x1a\n':
            raise RuntimeError('Unexpected screenshot format')
        width, height = struct.unpack('>II', image[16:24])
        if width <= height:
            raise RuntimeError(f'Expected a landscape screenshot; got {width}x{height}')
        screenshot.parent.mkdir(parents=True, exist_ok=True)
        screenshot.write_bytes(image)
        print(f'F01 {serial} · {labels[0]} · {width}×{height} · {screenshot}')
    finally:
        subprocess.run(base + ['shell', 'rm', '-f', dump], check=False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('serial')
    parser.add_argument('screenshot', type=Path)
    args = parser.parse_args()
    check(args.serial, args.screenshot)
