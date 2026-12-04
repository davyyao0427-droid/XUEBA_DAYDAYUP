#!/usr/bin/env python3
"""Exercise the F02 debug gallery on a landscape AVD and save its actual framebuffer."""
import argparse
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import tempfile
import time
import xml.etree.ElementTree as ET

PROJECT = Path(__file__).resolve().parents[1]
PACKAGE = next(line.split('=', 1)[1] for line in (PROJECT / 'gradle.properties').read_text().splitlines()
               if line.startswith('xuebaPackage='))
DIGITS = '一二三四五六七八九'


class Gallery:
    def __init__(self, serial):
        sdk = Path(os.environ.get('ANDROID_HOME', Path.home() / 'Library/Android/sdk'))
        self.adb = [shutil.which('adb') or str(sdk / 'platform-tools/adb'), '-s', serial]
        self.dump = '/data/local/tmp/xueba-f02-gallery.xml'

    def run(self, *args):
        return subprocess.check_output([*self.adb, *args], timeout=45)

    def nodes(self):
        self.run('shell', 'uiautomator', 'dump', self.dump)
        return list(ET.fromstring(self.run('exec-out', 'cat', self.dump)).iter('node'))

    def find(self, label, nodes=None):
        for node in nodes if nodes is not None else self.nodes():
            if label in (node.get('text'), node.get('content-desc')):
                return node
        raise LookupError(f'F02 expected on screen: {label}')

    def tap(self, label, nodes=None):
        node = self.find(label, nodes)
        left, top, right, bottom = map(int, re.findall(r'\d+', node.get('bounds')))
        self.run('shell', 'input', 'tap', str((left + right) // 2), str((top + bottom) // 2))
        time.sleep(.2)

    def config(self):
        self.tap('应用并读取配置')
        for _ in range(6):
            if any(re.fullmatch(r'配置版本 [1-9]\d*', n.get('text', '')) for n in self.nodes()):
                return
        raise RuntimeError('F02 config request did not yield a positive version')

    def verify_sprites(self, screenshot, nodes):
        assets = PROJECT / 'core-assets/build/generated/f02/assets/actors/sprites'
        java_home = os.environ.get('JAVA_HOME')
        local_jdks = sorted(Path.home().glob('Library/Android/tools-downloads/jdk-17*/Contents/Home/bin/java'))
        java = Path(java_home) / 'bin/java' if java_home else next(iter(local_jdks), 'java')
        with tempfile.NamedTemporaryFile(suffix='.png') as image:
            image.write(screenshot)
            image.flush()
            args = [java, '-Djava.awt.headless=true', PROJECT / 'tools/F02RenderedActors.java', image.name, assets]
            for name, card, motion in [('金角甲', '129', 'Idle'), ('齿轮蛙', '130', 'Happy'), ('铁甲熊', '132', 'Encourage')]:
                actor = next(n for n in nodes if n.get('content-desc') == name)
                args.extend([card, motion, *re.findall(r'\d+', actor.get('bounds'))])
            subprocess.run(args, check=True, timeout=30)

    def check(self, screenshot, live):
        self.run('install', '-r', str(PROJECT / 'app/build/outputs/apk/debug/app-debug.apk'))
        self.run('shell', 'input', 'keyevent', 'KEYCODE_WAKEUP')
        self.run('shell', 'wm', 'dismiss-keyguard')
        self.run('shell', 'am', 'start', '-S', '-W', '-n', f'{PACKAGE}/cn.xueba.client.MainActivity')
        # Cold AVDs can rotate after am start -W. Re-read bounds until navigation settles.
        for _ in range(5):
            display = self.nodes()
            if any(n.get('text') == '组件展示' for n in display):
                break
            if any(n.get('text') == '学霸天天练' for n in display):
                self.tap('学霸天天练', display)
        for label in ('组件展示', '通用状态', '家长验证', '加载中', '网络不太好', '这里还什么都没有',
                      '已保存', '金角甲', '齿轮蛙', '铁甲熊'):
            self.find(label, display)
        image = self.run('exec-out', 'screencap', '-p')
        if image[:8] != b'\x89PNG\r\n\x1a\n':
            raise RuntimeError('F02 expected Android PNG framebuffer')
        width, height = struct.unpack('>II', image[16:24])
        if width <= height:
            raise RuntimeError('F02 gallery is not in landscape')

        self.verify_sprites(image, display)
        self.tap('交互组件', display)
        self.tap('选项二')
        self.find('进度 66%')
        self.tap('弹窗')
        self.tap('确定')
        self.tap('家长验证')
        gate = self.nodes()
        instruction = next(n.get('text') for n in gate if n.get('text', '').startswith('请依次点击'))
        digits = [str(DIGITS.index(c) + 1) for c in instruction if c in DIGITS]
        if len(set(digits)) != 3:
            raise ValueError(f'F02 invalid parent instruction {instruction}')
        # The keypad remains fixed while the progress dots change.
        for digit in digits:
            self.tap(digit, gate)
        if any(n.get('text') == '请家长操作' for n in self.nodes()):
            raise RuntimeError('F02 correct parent verification did not close the keypad')

        self.tap('家长验证')
        gate = self.nodes()
        for digit in range(1, 10):
            self.find(str(digit), gate)
        instruction = next(n.get('text') for n in gate if n.get('text', '').startswith('请依次点击'))
        first = next(DIGITS.index(c) + 1 for c in instruction if c in DIGITS)
        wrong = str(first % 9 + 1)
        self.tap(wrong, gate)
        # The error line can shift the keypad after the first failed attempt.
        gate = self.nodes()
        self.find('顺序有误，请重新点击', gate)
        self.tap(wrong, gate)
        self.tap(wrong, gate)
        locked = self.nodes()
        if not any('秒后再试' in n.get('text', '') for n in locked):
            raise RuntimeError('F02 three incorrect taps did not lock the keypad')
        self.run('shell', 'input', 'keyevent', 'KEYCODE_BACK')
        self.tap('家长验证')
        if not any('秒后再试' in n.get('text', '') for n in self.nodes()):
            raise RuntimeError('F02 reopening the keypad lost the lockout')
        self.run('shell', 'input', 'keyevent', 'KEYCODE_BACK')
        self.tap('网络调试')
        self.tap('假数据')
        self.tap('家长限制')
        self.config()
        if live:
            self.tap('本机服务')
            self.config()
        self.tap('组件展示')
        self.find('金角甲')
        screenshot.parent.mkdir(parents=True, exist_ok=True)
        screenshot.write_bytes(image)
        print(f'F02 {width}×{height} · gallery, controls, three sprites, parent challenge, config · {screenshot}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('serial')
    parser.add_argument('screenshot', type=Path)
    parser.add_argument('--live', action='store_true', help='also fetch config from the configured local service')
    args = parser.parse_args()
    gallery = Gallery(args.serial)
    try:
        gallery.check(args.screenshot, args.live)
    finally:
        gallery.run('shell', 'rm', '-f', gallery.dump)
