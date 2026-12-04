"""End-to-end repeatability and APK asset contract of the native media exporter."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
FOREST = ROOT.parent / 'cocos-explore-map'

def snapshot(directory):
    return {p.relative_to(directory).as_posix(): hashlib.sha256(p.read_bytes()).digest()
            for p in directory.rglob('*') if p.is_file()}

class F02AssetTests(unittest.TestCase):
    def test_f02_repeat_export_and_textbook_coverage(self):
        java = 'java'
        if os.environ.get('JAVA_HOME'):
            java = Path(os.environ['JAVA_HOME']) / 'bin/java'
        else:
            java = next(iter(sorted(Path.home().glob('Library/Android/tools-downloads/jdk-17*/Contents/Home/bin/java'))), java)
        with tempfile.TemporaryDirectory() as temp:
            out = Path(temp) / 'assets'
            cmd = [sys.executable, '-I', ROOT / 'tools/f02_export_assets.py', FOREST / 'assets/bundles',
                   FOREST / 'design', out, '--java', java]
            subprocess.run(cmd, check=True)
            first = snapshot(out)
            (out / 'example/stale.mp3').write_bytes(b'old textbook')
            subprocess.run(cmd, check=True)
            self.assertEqual(snapshot(out), first)
            manifest = json.loads((ROOT / 'core-assets/pipeline/example-paths.json').read_text())
            self.assertEqual({k for k in first if k.startswith('example/')}, set(manifest))
            self.assertEqual(sum(path.endswith('.mp3') for path in manifest), 30)
            words = [path for path in manifest if '/words/' in path and path.endswith('.png')]
            self.assertEqual(len(words), 20)
            self.assertEqual(len({first[path] for path in words}), 20)
            for path in manifest:
                if path.endswith('.mp3'):
                    self.assertEqual(first[path], first['fallback/silence.mp3'])
            self.assertEqual(len(list((out / 'actors/sprites').glob('*/thumbnail.png'))), 96)
            self.assertEqual(len(list((out / 'actors/trainers').glob('*/*/thumbnail.png'))), 8)
