"""Verify both offline Cocos builds. Pass --write to refresh the content review CSV."""
import argparse
import base64
import csv
import hashlib
import io
import json
import sys
import zipfile
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.dont_write_bytecode = True
sys.path.append(str(ROOT / 'tools/asset-import'))
from import_assets import entry_map

ASSETS = ROOT / 'assets'
RES = ASSETS / 'resources'
REPORT = ROOT / 'docs/reports/M13-素材清单.csv'
POLICY = json.loads((ROOT / 'tools/codex/ip-policy.json').read_bytes())
INPUTS = json.loads((ROOT / 'tools/codex/inputs.json').read_bytes())
GROUPS = {
    'textures/forest': ('森林贴图与图集', 'env/forest'),
    'textures/common': ('公共贴图与图集', 'env/common'),
    'models': ('森林模型', 'models'), 'ui/icons': ('界面图标', 'ui/icons'),
    'ui/types': ('属性图标', 'ui/types'), 'audio/music': ('音乐', 'music')
}
TYPES = {'.png': 'cc.ImageAsset', '.ogg': 'cc.AudioClip', '.json': 'cc.JsonAsset',
         '.glb': 'cc.Prefab', '.effect': 'cc.EffectAsset'}
APP_STATUS = '原游戏素材使用已由项目方确认（PLAN 开头）；对外发行凭据、范围待内容负责人核对'
OWN_STATUS = '用户提供角色素材（PLAN 第九节）；对外发行凭据、范围待内容负责人核对'


def require(test, message):
    if not test:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def uuid_name(value):
    """Expand the 22-character Creator UUID used by release bundle indices."""
    value, sep, suffix = value.partition('@')
    if len(value) == 22:
        digits = value[:2] + base64.b64decode(value[2:]).hex()
        value = '-'.join((digits[:8], digits[8:12], digits[12:16], digits[16:20], digits[20:]))
    return value + sep + suffix


class Bundle:
    def __init__(self, folder):
        self.folder = folder
        config = json.loads((folder / 'config.json').read_bytes())
        self.import_base = config['importBase']
        self.native_base = config['nativeBase']
        self.entries = {}
        self.packs = {key: pack for pack, keys in config['packs'].items() for key in keys}
        for key, (name, kind, *_) in config['paths'].items():
            if isinstance(kind, int):
                kind = config['types'][kind]
                key = int(key)
                uuid = uuid_name(config['uuids'][key])
            else:
                uuid = key
            self.entries[(name, kind)] = (uuid, self.packs.get(key, uuid))

    def check(self, name, path, data):
        kind = TYPES[path.suffix]
        uuid, pack = self.entries[(name, kind)]
        info = json.loads(path.with_name(path.name + '.meta').read_bytes())
        require(uuid.split('@')[0] == info['uuid'], f'{self.folder}: UUID 与工程不一致 {path}')
        relative = Path(self.import_base, pack[:2], pack + '.json')
        imported = (self.folder / relative).read_bytes()
        if kind in ('cc.ImageAsset', 'cc.AudioClip'):
            relative = Path(self.native_base, uuid[:2], uuid + path.suffix)
            require((self.folder / relative).read_bytes() == data, f'{self.folder}: 字节不符 {path}')
        elif kind == 'cc.JsonAsset':
            require(json.loads(imported)[5][0][2] == json.loads(data),
                    f'{self.folder}: JSON 内容不符 {path}')
        return (self.folder.relative_to(self.folder.parents[1]) / relative).as_posix()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--write', action='store_true', help='更新生成的核对表')
    parser.add_argument('--companions-dir', type=Path, help='已解压的原始精灵总包目录')
    args = parser.parse_args()
    roots = [ROOT / 'build' / f'explore-{mode}' / 'assets' for mode in ('mock', 'server')]
    builds = [{d.name: Bundle(d) for d in root.iterdir() if d.is_dir()} for root in roots]
    app = (ROOT / INPUTS['appPublic']['path']).resolve() / 'assets'
    zip_path = Path(INPUTS['trainersZip']['path'])
    require(sha(zip_path.read_bytes()) == INPUTS['trainersZip']['sha256'], '训练家原包 SHA-256 不符')
    pet_dir = args.companions_dir or Path(INPUTS['companionsZip']['path']).with_suffix('')
    manifest = pet_dir / '129-252交付总清单.csv'
    manifest_data = manifest.read_bytes()
    with io.StringIO(manifest_data.decode('utf-8-sig')) as f:
        pet_rows = {r['原始序号']: r for r in csv.DictReader(f)}
    catalog = json.loads((ASSETS / 'bundles/companions/catalog.json').read_bytes())['companions']
    skills = json.loads((ASSETS / 'bundles/companions/vfx-map.json').read_bytes())['companions']
    exceptions = POLICY['retainedCompanionSkillNames']['byCompanion']
    kept_icons = set(POLICY['retainedUiIcons']['files'])
    rows = []
    columns = ['组别', '上游源文件或条目', '上游 SHA-256', '工程文件或名称', '工程 SHA-256',
               'Bundle 逻辑索引', '模拟版文件', '实际版文件', '工程使用记录 / 对外发行待核项']
    touched = set()
    indexed = {name: set() for name in ('resources', 'trainers', 'companions')}

    def record(category, origin, original, path, status, identical=True):
        data = path.read_bytes()
        rel = path.relative_to(ASSETS)
        bundle = 'resources' if rel.parts[0] == 'resources' else rel.parts[1]
        key = '/'.join(rel.with_suffix('').parts[1 if bundle == 'resources' else 2:])
        if path.suffix == '.glb':
            key += '/' + path.stem
        if identical:
            if path.suffix == '.json':
                matches = json.loads(original) == json.loads(data)
            else:
                matches = original == data
            require(matches, f'工程与上游不符 {path}')
        evidence = [build[bundle].check(key, path, data) for build in builds]
        indexed[bundle].add((key, TYPES[path.suffix]))
        if path.suffix == '.png':
            indexed[bundle].add((key + '/texture', 'cc.Texture2D'))
        rows.append([category, origin, sha(original), str(path.relative_to(ROOT)), sha(data),
                     f'{bundle}/{key}', *evidence, status])
        touched.add(path)

    for key, (category, upstream) in GROUPS.items():
        for path in sorted((RES / key).iterdir()):
            if path.suffix not in TYPES:
                continue
            original = app / upstream / path.name
            edited = (key == 'textures/common' and path.stem == 'atlas') or path.name == 'altar.glb'
            kept = key == 'ui/icons' and path.name in kept_icons
            status = APP_STATUS
            if kept:
                status = '2026-11-27 确认暂留原图；对外发行前逐图确认授权或替换'
            if edited:
                status += '；M01 已处理原图集或祭坛符文'
            record('九张暂留原图' if kept else category, 'app/public/assets/' + upstream + '/' + path.name,
                   original.read_bytes(), path, status, not edited)

    require({Path(r[3]).name for r in rows if r[0] == '九张暂留原图'} == kept_icons, '暂留 UI 条目缺失')
    raw = ROOT / 'tools/map-export/out/forest_1234_raw.json'
    map_path = RES / 'maps/forest_1234_third.json'
    record('地图截取', str(raw.relative_to(ROOT)), raw.read_bytes(), map_path,
           APP_STATUS + '；原始预览经截取、封边、补坡生成工程地图，变换及参数见 M02', False)
    word_source = app.parent / 'words.json'
    words = {r['en']: r['zh'] for r in json.loads(word_source.read_bytes())}
    quiz_path = RES / 'quiz/local-bank.json'
    questions = json.loads(quiz_path.read_bytes())['questions']
    require(len(questions) == len(words) == 100, 'M05 词表或题库规模已变更，请复核来源')
    for question in questions:
        options = question['options']
        answers = [options[i] for i in question['answer']]
        if question['type'] == 'order':
            require(all(w in words for w in options), question['id'])
        else:
            require(all(zh in words.values() for zh in options), question['id'])
            terms = question.get('left') or [question['prompt'].split('“')[1].split('”')[0]]
            require([words[term] for term in terms] == answers, question['id'])
    record('英语题库派生', 'app/public/words.json', word_source.read_bytes(), quiz_path,
           'M05 取 App 词表的英文和释义生成选择、配对、排序；词表对外使用范围待内容负责人核对', False)
    with zipfile.ZipFile(zip_path) as archive:
        files = entry_map(archive)
        for path in sorted((ASSETS / 'bundles/trainers').rglob('*')):
            if path.suffix not in TYPES:
                continue
            key = '四位训练家角色素材/' + path.relative_to(ASSETS / 'bundles/trainers').as_posix()
            record('训练家', zip_path.name + ' / ' + key, archive.read(files[key]), path, OWN_STATUS)
    for pet in catalog:
        number = str(pet['no'])
        row = pet_rows[number]
        require(row['技能名称'] == pet['skillName'] == skills[number]['skillName'], f'{number} 技能名不符')
        with zipfile.ZipFile(pet_dir / row['包名']) as archive:
            files = entry_map(archive)
            for fname, suffix in [('animations.json', '/animations.json'), ('all_128.png', '/atlas/all_128.png')]:
                key, = [key for key in files if key.endswith(suffix)]
                path = ASSETS / 'bundles/companions' / number / fname
                record('搭档动画', row['包名'] + ' / ' + key, archive.read(files[key]), path, OWN_STATUS)
    for fname in ['catalog.json', 'vfx-map.json']:
        path = ASSETS / 'bundles/companions' / fname
        record('搭档目录与技能映射', manifest.name, manifest_data, path, OWN_STATUS, False)
    catalog_evidence = rows[-2]
    for number, name in exceptions.items():
        require(name == pet_rows[number]['技能名称'] == skills[number]['skillName'], f'例外编号不符 {number}')
        rows.append(['17 项技能例外', manifest.name + ' / ' + number, sha(manifest_data),
                     number + ' / ' + name, catalog_evidence[4], 'companions/catalog 与 companions/vfx-map',
                     *catalog_evidence[6:8], '2026-11-30 确认仅该编号沿用素材包名称；发行用名待逐项核对'])

    # Catch newly imported source files even when they have never been added to the rights list.
    for base in [RES, ASSETS / 'bundles']:
        for path in sorted(base.rglob('*')):
            if not path.is_file() or path.suffix == '.meta' or path in touched:
                continue
            require(path.parent in (RES / 'config', RES / 'effects'), f'新增素材须明确来源 {path}')
            record('工程配置与效果', '本工程配置或着色器，依据见 M01、M05、M06、M08、M10 报告', path.read_bytes(), path,
                   '工程内实现；数值、效果、通用文案沿用范围待内容负责人核对')
    names = [{name.removeprefix('db:/assets/resources/') for bundle in build.values()
              for name, _ in bundle.entries} for build in builds]
    models = {f'models/{p.stem}' for p in touched if p.suffix == '.glb'}
    for build in builds:
        for bundle, covered in indexed.items():
            for entry in build[bundle].entries.keys() - covered:
                name, _ = entry
                require(bundle == 'resources' and name.rsplit('/', 1)[0] in models,
                        f'构建索引存在未登记内容 {bundle}/{entry}')
    shipped = {sha(f.read_bytes()) for root in roots for f in root.parent.rglob('*') if f.is_file()}
    for blocked in POLICY['forbiddenAssetFiles']:
        path = ROOT / blocked
        key = path.relative_to(RES).with_suffix('').as_posix()
        require(not path.exists() and not any(n == key or n.startswith(key + '/') for paths in names for n in paths),
                f'禁用资源存在 {blocked}')
        signature = sha((app / path.relative_to(RES)).read_bytes())
        require(signature not in shipped, f'构建含禁用原文件 {blocked}')
        rows.append(['禁用模型或图标', 'app/public/assets/' + str(path.relative_to(RES)),
                     signature, blocked, '', key, '无该索引和原文件', '无该索引和原文件',
                     '按 ip-policy.json 排除，模型按 Cocos 子资源路径一并核对'])
    notes = sorted((ROOT / 'docs/reference').glob('*.md'))
    for file in [f for f in notes if f.name != 'README.md'] + sorted((ROOT / 'tools/data').glob('*.json')):
        signature = sha(file.read_bytes())
        require(signature not in shipped, f'构建含内部参考原文件 {file}')
        category = '内部静态分析笔记' if file.suffix == '.md' else '内部参考数值表'
        rows.append([category, str(file.relative_to(ROOT)), signature, '', '', '', '未检出原文件',
                     '未检出原文件', '内部参考；该项以文件指纹核对，未检验改写或摘录'])
    counts = Counter(row[0] for row in rows)
    output = io.StringIO(newline='')
    writer = csv.writer(output, lineterminator='\n')
    writer.writerow(columns)
    writer.writerows(rows)
    data = output.getvalue().encode('utf-8-sig')
    if args.write:
        REPORT.write_bytes(data)
    else:
        require(REPORT.read_bytes() == data, '核对表已过期；用 --write 重新生成并检查差异')
    print(f'已检验两版构建，{len(touched)} 个工程资源，{len(rows)} 条核对记录。')
    print(' / '.join(f'{k} {v}' for k, v in counts.items()))
    print('搭档上游依据为解压目录中的 CSV 和内层压缩包；未核验外层总包指纹。')
    print('项目方使用确认见 PLAN、PROGRESS；各项对外发行凭据待内容负责人核对。')


if __name__ == '__main__':
    main()
