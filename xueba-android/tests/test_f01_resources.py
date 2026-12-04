import json
from pathlib import Path
from tempfile import TemporaryDirectory
import sys
import unittest
from xml.etree import ElementTree as ET

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from design_resources import generate


class F01DesignResources(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.source = self.root / 'design'
        self.source.mkdir()
        self.dest = self.root / 'res'

    def test_f01_theme_uses_input_values_and_unit(self):
        sample = {'colors': {'primary': '#334455'}, 'typography': {'title': 26}, 'radii': {},
                  'spacing': {}, 'layout': {'roomy': {'titleSp': 30}}, 'shadows': {}}
        (self.source / 'tokens.json').write_text(json.dumps(sample))
        generate('theme', self.source, self.dest)
        xml = ET.parse(self.dest / 'values' / 'design_tokens.xml')
        self.assertEqual(xml.find("./color[@name='design_primary']").text, '#334455')
        self.assertEqual(xml.find("./dimen[@name='typography_title']").text, '26sp')
        self.assertEqual(xml.find("./dimen[@name='layout_roomy_title_sp']").text, '30sp')

    def test_f01_asset_export_is_repeatable_and_removes_stale_files(self):
        icons = self.source / 'assets' / 'icon'
        icons.mkdir(parents=True)
        (icons / 'first.png').write_bytes(b'first')
        generate('assets', self.source, self.dest)
        data = self.dest / 'drawable-nodpi' / 'art_icon_first.png'
        stamp = data.stat().st_mtime_ns
        generate('assets', self.source, self.dest)
        self.assertEqual(data.stat().st_mtime_ns, stamp)
        (icons / 'first.png').rename(icons / 'next.png')
        generate('assets', self.source, self.dest)
        self.assertFalse(data.exists())
        self.assertEqual(json.loads((self.dest / 'raw' / 'design_asset_index.json').read_text()),
                         {'icon/next.png': 'drawable/art_icon_next'})

    def test_f01_resource_name_collision_preserves_previous_export(self):
        assets = self.source / 'assets'
        assets.mkdir()
        (assets / 'test-one.wav').write_bytes(b'first')
        generate('assets', self.source, self.dest)
        (assets / 'test_one.wav').write_bytes(b'second')
        with self.assertRaisesRegex(ValueError, 'Duplicate Android resource'):
            generate('assets', self.source, self.dest)
        self.assertEqual((self.dest / 'raw' / 'art_test_one.wav').read_bytes(), b'first')
