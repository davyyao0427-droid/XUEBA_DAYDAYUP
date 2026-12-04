#!/usr/bin/env python3
"""Check card F01 against the shared workspace. Requires host Python 3 and Pillow."""
import argparse
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import unquote
import wave
import zipfile

try:
    from PIL import Image
except ImportError:
    bundled = Path.home() / '.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3'
    if bundled.is_file() and bundled.resolve() != Path(sys.executable).resolve():
        os.execv(str(bundled), [str(bundled), __file__, *sys.argv[1:]])
    sys.exit("F01 需要带 Pillow 的本机 Python 以校验图像和像素取色。")


DOCUMENTS = (
    'AGENTS.frontend.md', 'PROGRESS.md', '使用说明.md', '需求文档.md', '服务端方案.md',
    '接口文档.md', '前端方案.md', '原型图提示词.md', '任务拆解.md',
)
COLORS = 'primary secondary accent background surface text success error rarityR raritySR raritySSR'.split()
TOKEN_SIZES = {
    'typography': 'caption label body button title display',
    'radii': 'small button card dialog',
    'spacing': 'xs sm md lg xl xxl',
}
LAYOUT_SIZES = 'pagePaddingDp panelGapDp cardPaddingDp buttonHeightDp titleSp'.split()
PAGE_ID = r'P\d\d(?:-[a-z])?'


def read_text(path):
    return path.read_text(encoding='utf-8') if path.is_file() else ''


def table_rows(markdown):
    for line in markdown.splitlines():
        if line.startswith('|') and line.endswith('|'):
            yield [cell.strip() for cell in line[1:-1].split('|')]


def check_documents(root, errors):
    for name in DOCUMENTS:
        if not read_text(root / name).strip():
            errors.append(f'缺少或空白的根文档 {name}')


def check_mockups(root, errors):
    design = root / 'design'
    for path in ('phone', 'tablet'):
        if not (design / 'mockups' / path).is_dir():
            errors.append(f'缺少目录 design/mockups/{path}/')
    prompt_rows = [row for row in table_rows(read_text(root / '原型图提示词.md'))
                   if row and re.fullmatch(PAGE_ID, row[0])]
    expected = {row[0] for row in prompt_rows}
    if len(prompt_rows) != 64 or len(expected) != 64 or len({key[:3] for key in expected}) != 41:
        errors.append(f'原型清单应列出 41 页、64 个唯一状态，实际 {len(expected)} 个状态')
    index = read_text(design / 'README.md')
    section = re.search(r'^## 原型、需求与接口的出入$(.*?)(?:^## |\Z)', index, re.M | re.S)
    differences = list(table_rows(section[1])) if section else []
    for page, reference in [('P07', 'C57'), ('P35', 'C71'), ('P36', 'C73'), ('P24', 'C65')]:
        if not any(len(row) == 3 and page in row[0] and reference in row[2] for row in differences):
            errors.append(f'页面出入表缺少已知出入 {page} / {reference}')
    report = read_text(design / 'mockups/归类结果.md')
    for section in ('备选', '缺图', '未归类'):
        if not re.search(r'^## .*' + section, report, re.M):
            errors.append(f'归类结果.md 缺少「{section}」清单')
    rows = [row for row in table_rows(index) if row and len(row) == 6 and re.fullmatch(PAGE_ID, row[0])]
    present = Counter(row[0] for row in rows)
    for key in sorted(expected):
        if present[key] != 1:
            errors.append(f'{key} 索引应有一行，实际 {present[key]}')
    valid = {}
    for key, title, requirement, phone, tablet, state in rows:
        if key not in expected or not all((title, requirement, state)):
            errors.append(f'{key} 索引出现未知编号或缺少名称、需求、状态')
        for device, cell in [('phone', phone), ('tablet', tablet)]:
            for link in re.findall(r'\[[^\]]*\]\(([^)]+)\)', cell):
                rel = Path(unquote(link))
                if (rel.parent != Path('mockups', device) or not rel.name.startswith(key + '_')
                        or rel.suffix != '.png'):
                    errors.append(f'{key} {device} 原稿链接路径错误 {link}')
                    continue
                try:
                    path = design / rel
                    with Image.open(path) as picture:
                        if picture.format != 'PNG' or picture.width <= picture.height:
                            raise ValueError('应为横屏 PNG')
                        picture.verify()
                    valid.setdefault(key, {})[device] = path
                except (OSError, ValueError, SyntaxError) as exc:
                    errors.append(f'{key} {device} 原稿无效 {link} ({exc})')
    for key in sorted(expected - valid.keys()):
        errors.append(f'{key} 手机与平板均缺有效原稿')
    return valid


def positive(value):
    return type(value) in (int, float) and value > 0


def check_tokens(root, pages, errors):
    design = root / 'design'
    tokens = json.loads((design / 'tokens.json').read_text(encoding='utf-8'))
    if not isinstance(tokens, dict):
        raise ValueError('tokens.json 应为对象')
    for group, fields in TOKEN_SIZES.items():
        for name in fields.split():
            if not positive(tokens.get(group, {}).get(name)):
                errors.append(f'tokens.json 缺少有效尺寸 {group}.{name}')
    layout = tokens.get('layout', {})
    if layout.get('compactMaxHeightExclusiveDp') != 480 or not positive(layout.get('minTouchDp')) or layout['minTouchDp'] < 44:
        errors.append('layout 须包含 480 dp 分档阈值及至少 44 dp 的触控区域')
    for mode in ('compact', 'roomy'):
        for name in LAYOUT_SIZES:
            if not positive(layout.get(mode, {}).get(name)):
                errors.append(f'缺少有效尺寸 layout.{mode}.{name}')
    for name in ('card', 'dialog'):
        shadow = tokens.get('shadows', {}).get(name, {})
        if (not re.fullmatch(r'#[a-fA-F0-9]{6}', str(shadow.get('color')))
                or not positive(shadow.get('opacity')) or shadow['opacity'] > 1
                or not positive(shadow.get('blurDp')) or type(shadow.get('offsetYDp')) not in (int, float)):
            errors.append(f'缺少有效投影 shadows.{name}')
    samples = {}
    for row in table_rows(read_text(design / 'README.md')):
        if len(row) == 4 and row[0].split() and row[0].split()[-1] in COLORS:
            key = row[0].split()[-1]
            if key in samples:
                errors.append(f'设计取色表重复登记 {key}')
            samples[key] = row[1:]
    for key in COLORS:
        color = tokens.get('colors', {}).get(key)
        if key not in samples:
            errors.append(f'缺少颜色取样记录 {key}')
            continue
        page, position, documented = samples[key]
        match = re.fullmatch(r'(\d+)\s*,\s*(\d+)', position)
        path = pages.get(page, {}).get('phone')
        if not match or not path:
            errors.append(f'{key} 原型编号或手机图取样坐标无效 {page} {position}')
            continue
        with Image.open(path) as im:
            x, y = map(int, match.groups())
            if x >= im.width or y >= im.height:
                errors.append(f'{key} 取样位置超出 {page} 原图 {position}')
                continue
            rgb = im.convert('RGB').getpixel((x, y))
        actual = '#%02X%02X%02X' % rgb
        if actual != str(color).upper() or actual != documented.upper():
            errors.append(f'{key} {page}({position}) 像素 {actual}，tokens {color}，文档 {documented}')


# Card 01 establishes these slots; the manifest records individual files and dimensions.
ASSET_COUNTS = {
    'bg': 7, 'icon/top': 4, 'icon/ball': 3, 'icon/reward': 4, 'icon/element': 5,
    'frame': 6, 'btn': 3, 'card': 2, 'avatar/opponent': 6, 'character/teacher': 3,
    'character/state': 5, 'cover': 2, 'logo': 1, 'sfx': 8, 'trainer': 8, 'sprite': 5,
}


def check_asset_file(path, entry):
    if path.suffix == '.wav':
        with wave.open(str(path), 'rb') as audio:
            rate, frames = audio.getframerate(), audio.getnframes()
            if rate != entry.get('sampleRate') or audio.getnchannels() != entry.get('channels'):
                raise ValueError('音轨格式与清单不符')
            if frames <= 0 or not positive(entry.get('durationMs')) or abs(frames * 1000 / rate - entry['durationMs']) > 1:
                raise ValueError('音效时长与清单不符')
            pcm = audio.readframes(frames)
            frame_size = audio.getsampwidth() * audio.getnchannels()
            if len(pcm) != frames * frame_size or pcm == pcm[:frame_size] * frames:
                raise ValueError('音效已截断或为恒定采样')
    else:
        with Image.open(path) as im:
            if im.format != 'PNG' or im.size != (entry.get('width'), entry.get('height')):
                raise ValueError(f'要求 PNG，尺寸与清单不符 {im.size}')
            im.load()
            visible = im.convert('RGBA')
            if not visible.getbbox() or all(lo == hi for lo, hi in visible.getextrema()):
                raise ValueError('图像为空白或只有一种颜色')


def check_assets(root, errors):
    base = root / 'design/assets'
    if not (base / 'manifest.json').is_file():
        errors.append('素材清单缺失 design/assets/manifest.json')
        for group, count in ASSET_COUNTS.items():
            suffix = '*.wav' if group == 'sfx' else '*.png'
            actual = len(list((base / group).glob(suffix)))
            if actual < count:
                errors.append(f'{group}/ 需要至少 {count} 个，找到 {actual} 个')
        return
    manifest = json.loads((base / 'manifest.json').read_text(encoding='utf-8'))
    if manifest.get('version') != 1 or not isinstance(manifest.get('assets'), list):
        raise ValueError('素材清单须包含版本和 assets 列表')
    listed = set()
    counts = Counter()
    for entry in manifest['assets']:
        if not isinstance(entry, dict) or not isinstance(entry.get('path'), str):
            errors.append(f'素材清单条目缺少路径 {entry!r}')
            continue
        path = Path(entry['path'])
        category = path.parent.as_posix()
        if path.is_absolute() or '..' in path.parts or category == '.' or path.suffix not in ('.png', '.wav'):
            errors.append(f'素材路径或格式错误 {path}')
            continue
        if category in ASSET_COUNTS and path.suffix != ('.wav' if category == 'sfx' else '.png'):
            errors.append(f'素材分类与格式不匹配 {path}')
            continue
        if path in listed:
            errors.append(f'重复素材 {path}')
            continue
        listed.add(path)
        counts[category] += 1
        if not str(entry.get('source') or '').strip():
            errors.append(f'素材缺少来源 {path}')
        try:
            check_asset_file(base / path, entry)
        except (ValueError, OSError, wave.Error, EOFError, SyntaxError) as exc:
            errors.append(f'{path} 缺失或无效 ({exc})')
    for group, count in ASSET_COUNTS.items():
        if counts[group] < count:
            errors.append(f'{group}/ 至少应有 {count} 个素材，清单登记 {counts[group]} 个')
    actual = {path.relative_to(base) for path in base.rglob('*')
              if path.is_file() and path.suffix.lower() in {'.png', '.wav'}}
    for extra in sorted(actual - listed):
        errors.append(f'素材未列入清单 {extra}')


def check_screenshots(root, errors):
    digests = []
    for device in ('phone', 'tablet'):
        path = root / f'reports/f01/{device}.png'
        try:
            with Image.open(path) as im:
                im.load()
                if im.format != 'PNG' or im.width <= im.height or im.convert('RGB').getcolors(maxcolors=1) is not None:
                    raise ValueError('应为带应用内容的横屏 PNG')
            digests.append(hashlib.sha256(path.read_bytes()).digest())
        except (OSError, ValueError, SyntaxError) as exc:
            errors.append(f'启动截图 reports/f01/{device}.png 缺失或无效 ({exc})')
    if len(digests) == 2 and digests[0] == digests[1]:
        errors.append('手机和平板的启动截图完全相同，需要分别截取')


def check_build(root, android, errors):
    local = android / 'tools/gradle-local'
    launcher = local if local.is_file() else android / 'gradlew'
    command = [str(launcher), '--offline', f'-PdesignDir={root / "design"}', ':app:assembleDebug']
    subprocess.run(command, cwd=android, check=True)
    apk = android / 'app/build/outputs/apk/debug/app-debug.apk'
    with zipfile.ZipFile(apk) as archive:
        bad = archive.testzip()
        if bad:
            errors.append(f'APK 内文件损坏 {bad}')
        asset_index = json.loads(archive.read('res/raw/design_asset_index.json'))
        manifest = json.loads((root / 'design/assets/manifest.json').read_text(encoding='utf-8'))
        packed = set(archive.namelist())
        for entry in manifest['assets']:
            original = entry['path']
            suffix = Path(original).suffix.lower()
            resource = asset_index.get(original, '')
            if not re.fullmatch(r'(?:drawable|raw)/[a-z][a-z0-9_]*', resource):
                errors.append(f'APK 资源索引缺少或引用无效 {original}')
                continue
            kind, key = resource.split('/')
            match = re.compile(r'res/' + kind + r'(?:-[^/]+)?/' + re.escape(key + suffix))
            if not any(match.fullmatch(file) for file in packed):
                errors.append(f'APK 中缺少 {original} 对应的 {resource}{suffix}')
        for name, signature in [('AndroidManifest.xml', b'\x03\x00'), ('resources.arsc', b'\x02\x00'), ('classes.dex', b'dex\n')]:
            with archive.open(name) as stream:
                if stream.read(len(signature)) != signature:
                    errors.append(f'APK 缺少有效内容 {name}')
    print(f'F01 APK · {apk} ({apk.stat().st_size:,} bytes)')


def main():
    android = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--workspace', type=Path, default=android.parent / 'cocos-explore-map',
                        help='存放任务文档、design 和 reports 的目录')
    parser.add_argument('--skip-build', action='store_true', help='只查文件和截图，跳过 Gradle 构建及 APK 检查')
    args = parser.parse_args()
    root = args.workspace.resolve()
    errors = []
    pages = {}

    def run(name, check):
        initial = len(errors)
        try:
            check()
        except (OSError, ValueError, TypeError, KeyError, AttributeError, EOFError, zipfile.BadZipFile, subprocess.CalledProcessError) as exc:
            errors.append(str(exc))
        for error in errors[initial:]:
            print(f'F01 FAIL · {name} · {error}', flush=True)
        if initial == len(errors):
            print(f'F01 OK · {name}', flush=True)

    run('根目录 9 份任务文档', lambda: check_documents(root, errors))
    run('41 页 / 64 状态的原稿与索引', lambda: pages.update(check_mockups(root, errors)))
    run('设计参数与 11 个原型像素取样', lambda: check_tokens(root, pages, errors))
    run('素材清单、16 类文件与媒体内容', lambda: check_assets(root, errors))
    run('手机和平板启动截图', lambda: check_screenshots(root, errors))
    if args.skip_build:
        print('F01 SKIP · 已明确跳过 Gradle 构建和 APK 校验 (--skip-build)', flush=True)
    else:
        run('assembleDebug 与 APK 归档内容', lambda: check_build(root, android, errors))
    print(f'F01 缺失或不符项 · {len(errors)}', flush=True)
    return int(bool(errors))


if __name__ == '__main__':
    sys.exit(main())
