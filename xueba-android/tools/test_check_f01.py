"""Regression cases for the F01 checker. All broken inputs live in a temporary workspace."""
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile


CHECK = Path(__file__).with_name('check-f01.py').resolve()
SOURCE = CHECK.parents[2] / 'cocos-explore-map'


class F01NegativeTests(unittest.TestCase):
    def test_f01_lists_missing_inputs_and_mismatched_color_together(self):
        with tempfile.TemporaryDirectory() as temp:
            workspace = Path(temp)
            for doc in SOURCE.glob('*.md'):
                if doc.name != '使用说明.md':
                    (workspace / doc.name).symlink_to(doc)
            design = workspace / 'design'
            mockups = design / 'mockups'
            (mockups / 'phone').mkdir(parents=True)
            (mockups / 'tablet').mkdir()
            source_mockups = SOURCE / 'design/mockups'
            (mockups / '归类结果.md').symlink_to(source_mockups / '归类结果.md')
            for image in (source_mockups / 'phone').glob('*.png'):
                if not image.name.startswith('P11_'):
                    (mockups / 'phone' / image.name).symlink_to(image)
            original = (SOURCE / 'design/README.md').read_text()
            (design / 'README.md').write_text(re.sub(r'^\| P36 \|.*C73.*\n', '', original, flags=re.M))
            tokens = json.loads((SOURCE / 'design/tokens.json').read_text())
            tokens['colors']['primary'] = '#010101'
            (design / 'tokens.json').write_text(json.dumps(tokens))
            assets = design / 'assets'
            assets.mkdir()
            (assets / 'sfx').mkdir()
            (assets / 'sfx/tap.wav').write_bytes(b'truncated')
            manifest = {'version': 1, 'assets': [{'path': 'sfx/tap.wav', 'source': '测试用的损坏音频'}]}
            (assets / 'manifest.json').write_text(json.dumps(manifest))
            result = subprocess.run([sys.executable, str(CHECK), '--workspace', str(workspace), '--skip-build'],
                                    capture_output=True, text=True)
            self.assertEqual(1, result.returncode, result.stdout + result.stderr)
            for finding in ('使用说明.md', 'P11 手机与平板均缺有效原稿', '页面出入表缺少已知出入 P36',
                            'tokens #010101', 'sfx/tap.wav 缺失或无效', 'reports/f01/tablet.png 缺失',
                            'F01 SKIP'):
                with self.subTest(finding=finding):
                    self.assertIn(finding, result.stdout)


    def test_f01_default_checks_actual_apk_entries(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            tools = root / 'android/tools'
            tools.mkdir(parents=True)
            checker = tools / CHECK.name
            shutil.copyfile(CHECK, checker)
            # A successful build command leaves an intentionally incomplete fixture archive.
            launcher = tools / 'gradle-local'
            launcher.write_text('#!/bin/sh\nexit 0\n')
            launcher.chmod(0o755)
            apk = root / 'android/app/build/outputs/apk/debug/app-debug.apk'
            apk.parent.mkdir(parents=True)
            with zipfile.ZipFile(apk, 'w') as archive:
                archive.writestr('AndroidManifest.xml', b'\x03\x00')
                archive.writestr('resources.arsc', b'\x02\x00')
                archive.writestr('classes.dex', b'dex\n')
                archive.writestr('res/raw/design_asset_index.json', '{"logo/app.png":"drawable/art_logo_app"}')
            assets = root / 'workspace/design/assets'
            assets.mkdir(parents=True)
            slots = [{'path': 'logo/app.png'}, {'path': 'bg/home.png'}]
            (assets / 'manifest.json').write_text(json.dumps({'version': 1, 'assets': slots}))
            result = subprocess.run([sys.executable, str(checker), '--workspace', str(root / 'workspace')],
                                    capture_output=True, text=True)
            self.assertEqual(1, result.returncode, result.stdout + result.stderr)
            self.assertIn('APK 中缺少 logo/app.png 对应的 drawable/art_logo_app.png', result.stdout)
            self.assertIn('APK 资源索引缺少或引用无效 bg/home.png', result.stdout)


if __name__ == '__main__':
    unittest.main()
