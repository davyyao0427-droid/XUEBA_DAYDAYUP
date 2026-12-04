#!/usr/bin/env python3
"""Copy the assets the Cocos project needs out of the source archives.

Read-only on the sources. Run with:  python3 -I tools/asset-import/import_assets.py
Paths are passed in as arguments so nothing executes from inside the archives.
"""
import argparse
import csv
import io
import json
import os
from pathlib import Path, PurePosixPath
import sys
import tempfile
import zipfile

# -I omits the script directory. Load only the helper beside this script.
sys.dont_write_bytecode = True
sys.path.append(str(Path(__file__).resolve().parent))
from forest_art import sanitize_altar, sanitize_atlas


def decoded_name(info):
    n = info.filename
    if not (info.flag_bits & 0x800):
        try:
            n = n.encode('cp437').decode('utf-8')
        except Exception:
            try:
                n = n.encode('cp437').decode('gbk')
            except Exception:
                pass
    return n


def entry_map(z):
    return {decoded_name(i): i for i in z.infolist()}


def write_bytes(path, data):
    path = Path(path)
    if path.is_file() and path.read_bytes() == data:
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, 'wb') as f:
            f.write(data)
        os.replace(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)
    return path


def import_trainers(zip_path, out_dir):
    outputs = {}
    with zipfile.ZipFile(zip_path) as archive:
        files = entry_map(archive)
        for skin in ('classic', 'knight'):
            prefix = f'四位训练家角色素材/{skin}/'
            manifest = archive.read(files[prefix + 'manifest.json'])
            outputs[Path(skin, 'manifest.json')] = manifest
            characters = json.loads(manifest)['characters']
            if len(characters) != 4:
                raise ValueError(f'{skin}: expected four trainers')
            for trainer in characters:
                for field, folder in [('atlas', 'atlases'), ('portrait', 'portraits')]:
                    rel = PurePosixPath(trainer[field])
                    if rel.parent != PurePosixPath(folder) or rel.suffix != '.png':
                        raise ValueError(f'{skin}: unexpected {field} path {rel}')
                    dest = Path(skin, rel)
                    key = prefix + str(rel)
                    if key not in files or dest in outputs:
                        raise ValueError(f'missing or duplicate trainer {field}: {key}')
                    outputs[dest] = archive.read(files[key])
    for dest, data in outputs.items():
        write_bytes(out_dir / dest, data)
    return len(outputs)


def import_companions(zip_path, out_dir, catalog_path):
    z = zipfile.ZipFile(zip_path)
    files = entry_map(z)
    rows = {}
    csv_key = '129-252交付总清单.csv'
    if csv_key in files:
        text = z.read(files[csv_key]).decode('utf-8-sig')
        for row in csv.DictReader(io.StringIO(text)):
            rows[row['包名'].strip().removesuffix('.zip')] = row

    catalog = []
    for key, info in sorted(files.items()):
        if not (key.endswith('.zip') and '_' in key):
            continue
        base = os.path.basename(key)[:-4]
        parts = base.split('_')
        if len(parts) < 2 or not parts[0].isdigit():
            continue
        number = int(parts[0])
        code = parts[1]
        row = rows.get(base)
        if row is None:
            continue
        inner = zipfile.ZipFile(io.BytesIO(z.read(info)))
        ifiles = entry_map(inner)
        atlas = next((k for k in ifiles if k.endswith('/atlas/all_128.png')), None)
        anims = next((k for k in ifiles if k.endswith('/animations.json')), None)
        if not atlas or not anims:
            print(f'skip {base}: atlas or animations missing')
            continue
        dst = os.path.join(out_dir, f'{number:03d}')
        write_bytes(os.path.join(dst, 'all_128.png'), inner.read(ifiles[atlas]))
        anim_data = json.loads(inner.read(ifiles[anims]))
        write_bytes(os.path.join(dst, 'animations.json'),
                    json.dumps(anim_data, ensure_ascii=False, indent=1).encode('utf-8'))
        catalog.append({
            'no': number,
            'code': code,
            'name': row['精灵名称'],
            'attribute': row['属性'],
            'skillName': row['技能名称'],
            'skillDescription': row['技能描述'],
            'frameSize': anim_data.get('frame_size', [64, 64]),
            'pivot': anim_data.get('pivot_suggestion_normalized', [0.5, 0.0625]),
            'directionOrder': anim_data.get('direction_order', []),
        })
    catalog.sort(key=lambda c: c['no'])
    write_bytes(catalog_path, json.dumps({'version': 1, 'companions': catalog},
                                         ensure_ascii=False, indent=1).encode('utf-8'))
    return len(catalog)


def import_app_assets(app_public, project, policy):
    icons = sorted(f.name for f in (app_public / 'assets/ui/icons').iterdir()
                   if f.is_file() and f.suffix == '.png')
    for name in policy['retainedUiIcons']['files']:
        if name not in icons:
            raise ValueError(f'missing approved original UI icon: {name}')
    music = ['menu.ogg', 'ingame1.ogg', 'ingame2.ogg', 'ingame3.ogg', 'ingame4.ogg', 'boss.ogg']
    references = ['items.json', 'types.json', 'moves.json', 'learnsets.json']
    groups = [
        ('assets/env/forest', 'assets/resources/textures/forest',
         ['ground.png', 'cliff.png', 'path.png', 'atlas.png', 'atlas.json']),
        ('assets/env/common', 'assets/resources/textures/common', ['atlas.png', 'atlas.json', 'hazards.png']),
        ('assets/models', 'assets/resources/models', policy['forestModelWhitelist']),
        ('assets/ui/icons', 'assets/resources/ui/icons', icons),
        ('assets/ui/types', 'assets/resources/ui/types', policy['typeIconWhitelist']),
        ('assets/music', 'assets/resources/audio/music', music),
        ('data', 'tools/data', references),
    ]
    forbidden = set(policy['forbiddenAssetFiles'])
    outputs = {f'{dst}/{name}': (app_public / src / name).read_bytes()
               for src, dst, names in groups for name in names if f'{dst}/{name}' not in forbidden}
    for meta, names in policy['forbiddenAtlasSprites'].items():
        png = str(PurePosixPath(meta).with_suffix('.png'))
        outputs[png], outputs[meta] = sanitize_atlas(outputs[png], outputs[meta], names)
    for model in policy['needsRework']:
        if model != 'assets/resources/models/altar.glb':
            raise ValueError(f'unknown model rework: {model}')
        outputs[model] = sanitize_altar(outputs[model])
    for dest, data in outputs.items():
        write_bytes(project / dest, data)

    # Previous imports may have copied whole directories. Prune only policy-owned files.
    obsolete = {project / name for name in forbidden}
    for folder, glob, allowed in [('models', '*.glb', policy['forestModelWhitelist']),
                                  ('ui/types', '*.png', policy['typeIconWhitelist'])]:
        obsolete.update(p for p in (project / 'assets/resources' / folder).glob(glob)
                        if p.name not in allowed)
    for path in obsolete:
        path.unlink(missing_ok=True)
    legacy = project / 'tools/data/data'
    for name in references:
        (legacy / name).unlink(missing_ok=True)
    if legacy.is_dir() and not any(legacy.iterdir()):
        legacy.rmdir()
    return len(outputs)


def main():
    project = Path(__file__).resolve().parents[2]
    parser = argparse.ArgumentParser()
    parser.add_argument('--only', choices=['trainers', 'companions', 'app'])
    parser.add_argument('--trainers-zip', type=Path)
    parser.add_argument('--companions-zip', type=Path)
    parser.add_argument('--app-public', type=Path)
    args = parser.parse_args()
    groups = [args.only] if args.only else ['trainers', 'companions', 'app']
    for group, flag in [('trainers', 'trainers-zip'), ('companions', 'companions-zip'), ('app', 'app-public')]:
        if group in groups and getattr(args, flag.replace('-', '_')) is None:
            parser.error(f'--{flag} is required to import {group}')
    bundles = project / 'assets/bundles'
    if 'trainers' in groups:
        print('trainer files:', import_trainers(args.trainers_zip, bundles / 'trainers'))
    if 'companions' in groups:
        folder = bundles / 'companions'
        print('companions:', import_companions(args.companions_zip, folder, folder / 'catalog.json'))
    if 'app' in groups:
        policy = json.loads((project / 'tools/codex/ip-policy.json').read_bytes())
        print('app asset files:', import_app_assets(args.app_public, project, policy))


if __name__ == '__main__':
    main()
