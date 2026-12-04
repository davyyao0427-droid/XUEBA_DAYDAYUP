#!/usr/bin/env python3
"""Generate Android resource names and values from the shared design files."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import tempfile
from xml.etree import ElementTree as ET


def identifier(name):
    value = re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", name)
    value = ''.join(char if char.isascii() else f'_u{ord(char):x}_' for char in value)
    value = re.sub('[^a-z0-9]+', '_', value.lower()).strip('_')
    if not value:
        raise ValueError(f'Invalid resource name: {name}')
    return value


def theme(source, output):
    tokens = json.loads((source / 'tokens.json').read_text())
    root = ET.Element('resources')

    def add(kind, key, value):
        ET.SubElement(root, kind, name=identifier(key)).text = str(value)

    for key, color in tokens['colors'].items():
        if not re.fullmatch('#[a-fA-F0-9]{6}', color):
            raise ValueError(f'Invalid RGB color: {key} = {color}')
        add('color', 'design_' + key, color)
    for group, unit in [('typography', 'sp'), ('radii', 'dp'), ('spacing', 'dp')]:
        for key, value in tokens[group].items():
            add('dimen', f'{group}_{key}', f'{value}{unit}')
    for key, shadow in tokens['shadows'].items():
        alpha = round(shadow['opacity'] * 255)
        add('color', f'shadow_{key}_color', f"#{alpha:02X}{shadow['color'][1:]}")
        for dim in ('offsetYDp', 'blurDp'):
            add('dimen', f'shadow_{key}_{dim}', f'{shadow[dim]}dp')
    for key, value in tokens['layout'].items():
        if isinstance(value, dict):
            for dim, size in value.items():
                unit = 'sp' if dim.endswith('Sp') else 'dp'
                add('dimen', f'layout_{key}_{dim}', f'{size}{unit}')
        else:
            add('dimen', f'layout_{key}', f'{value}dp')
    dest = output / 'values' / 'design_tokens.xml'
    dest.parent.mkdir()
    ET.indent(root)
    ET.ElementTree(root).write(dest, encoding='utf-8', xml_declaration=True)


def assets(source, output):
    path = source / 'assets'
    if not path.is_dir():
        raise FileNotFoundError(path)
    index = {}
    used = set()
    for asset in sorted(path.rglob('*')):
        extension = asset.suffix.lower()
        if not asset.is_file() or any(part.startswith('.') for part in asset.relative_to(path).parts):
            continue
        if extension not in {'.png', '.webp', '.jpg', '.jpeg', '.wav', '.ogg', '.mp3', '.svg'}:
            continue
        original = asset.relative_to(path).as_posix()
        name = 'art_' + identifier(str(asset.relative_to(path).with_suffix('')))
        group = 'drawable-nodpi' if extension in ('.png', '.webp', '.jpg', '.jpeg') else 'raw'
        kind = group.split('-')[0]
        resource = f'{kind}/{name}'
        if resource in used:
            raise ValueError(f'Duplicate Android resource: {resource} ({original})')
        used.add(resource)
        dest = output / group / (name + extension)
        dest.parent.mkdir(exist_ok=True)
        shutil.copyfile(asset, dest)
        index[original] = resource
    target = output / 'raw' / 'design_asset_index.json'
    target.parent.mkdir(exist_ok=True)
    target.write_text(json.dumps(index, ensure_ascii=False, indent=2) + '\n')


def generate(mode, source, dest):
    source, dest = source.resolve(), dest.resolve()
    if source == dest or source in dest.parents or dest in source.parents:
        raise ValueError('The output must be separate from the shared design sources')
    dest.parent.mkdir(parents=True, exist_ok=True)
    # Validate and stage every file before changing the generated directory.
    with tempfile.TemporaryDirectory(dir=dest.parent) as staging:
        stage = Path(staging)
        {'theme': theme, 'assets': assets}[mode](source, stage)
        files = {f.relative_to(stage) for f in stage.rglob('*') if f.is_file()}
        for rel in sorted(files):
            new, old = stage / rel, dest / rel
            old.parent.mkdir(parents=True, exist_ok=True)
            if not old.exists() or hashlib.sha256(new.read_bytes()).digest() != hashlib.sha256(old.read_bytes()).digest():
                new.replace(old)
        for old in dest.rglob('*'):
            owned = old.name.startswith('art_') or old.name in {'design_asset_index.json', 'design_tokens.xml'}
            if owned and old.is_file() and old.relative_to(dest) not in files:
                old.unlink()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode', choices=('theme', 'assets'))
    parser.add_argument('source', type=Path)
    parser.add_argument('dest', type=Path)
    args = parser.parse_args()
    generate(args.mode, args.source, args.dest)
