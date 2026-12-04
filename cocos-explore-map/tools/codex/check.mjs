#!/usr/bin/env node
// Self-check for the Codex execution pack. No dependencies (Node >= 18).
//   node tools/codex/check.mjs                  pack files + assets + IP scan
//   node tools/codex/check.mjs --milestone M02  the above + outputs of one milestone
//   node tools/codex/check.mjs --verify-pack    compare files against pack-manifest.json
//   node tools/codex/check.mjs --scan build     IP text scan of any directory
//   node tools/codex/check.mjs --write-manifest (packer only) regenerate pack-manifest.json
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const rel = (p) => path.relative(root, p).split(path.sep).join('/');
const abs = (r) => path.join(root, r);
const exists = (r) => fs.existsSync(abs(r));
const readJson = (r) => JSON.parse(fs.readFileSync(abs(r), 'utf8'));
const policy = readJson('tools/codex/ip-policy.json');

const results = [];
const pass = (s, m) => results.push(['PASS', s, m]);
const fail = (s, m) => results.push(['FAIL', s, m]);
const warn = (s, m) => results.push(['WARN', s, m]);
const check = (cond, s, m, soft = false) => (cond ? pass(s, m) : soft ? warn(s, m) : fail(s, m));

function walk(dir, skip = () => false) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (skip(rel(full), e)) continue;
    if (e.isDirectory()) out.push(...walk(full, skip));
    else if (e.isFile()) out.push(full);
  }
  return out;
}
function pngSize(r) {
  const b = fs.readFileSync(abs(r));
  return b.toString('latin1', 1, 4) === 'PNG' ? [b.readUInt32BE(16), b.readUInt32BE(20)] : null;
}
const listDir = (r, ext) => (exists(r) ? fs.readdirSync(abs(r)).filter((f) => !ext || f.endsWith(ext)) : []);

// ---------- pack structure ----------
function checkPack() {
  const S = '包结构';
  for (const f of [
    '00_给接手Codex先读.txt', 'AGENTS.md', 'package.json', 'tsconfig.json', '.gitignore',
    'docs/PLAN.md', 'docs/CODEX_执行手册.md', 'docs/CODEX_现状与输入.md', 'docs/PROGRESS.md',
    'docs/reference/README.md', 'tools/codex/inputs.json', 'tools/codex/ip-policy.json',
    'tools/asset-import/import_assets.py', 'tools/map-export/serve.mjs', 'tests/_loader.mjs',
  ]) check(exists(f), S, f);
  const cards = listDir('docs/tasks', '.md');
  const milestones = Object.keys(MILESTONES);
  check(cards.length === milestones.length && milestones.every(key => cards.some(name => name.startsWith(key + '_'))),
    S, `任务卡 ${cards.length}/${milestones.length}`);
  const pkg = readJson('package.json');
  check(pkg?.creator?.version === '3.8.8', S, `package.json creator.version = ${pkg?.creator?.version}`);
}

// ---------- inputs ----------
function checkInputs() {
  const S = '外部输入';
  const inp = readJson('tools/codex/inputs.json');
  const resolve = (p) => (p ? (path.isAbsolute(p) ? p : path.join(root, p)) : '');
  const app = resolve(inp.appPublic.path);
  const appOk = fs.existsSync(path.join(app, 'game.html'));
  check(appOk || fs.existsSync(inp.appPublic.fallbackZip), S,
    appOk ? `App public: ${app}` : `App public 不在 ${app}；${fs.existsSync(inp.appPublic.fallbackZip) ? '可从压缩包解压' : '压缩包也不存在'}`, true);
  check(fs.existsSync(inp.trainersZip.path), S, `训练家压缩包 ${inp.trainersZip.path}`, true);
  check(fs.existsSync(resolve(inp.playwright.path)), S, `playwright ${resolve(inp.playwright.path)}`, true);
  const cc = resolve(inp.cocosCreator.path);
  check(cc && fs.existsSync(cc), S, cc ? `Cocos Creator ${cc}` : 'Cocos Creator 路径未填写（M03 前需要，G2）', true);
}

// ---------- imported assets ----------
function checkAssets() {
  const S = '素材';
  const catalog = readJson('assets/bundles/companions/catalog.json').companions;
  check(catalog.length === 96, S, `catalog 精灵 ${catalog.length}/96`);
  let bad = [];
  for (const c of catalog) {
    const d = `assets/bundles/companions/${String(c.no).padStart(3, '0')}`;
    const sz = exists(`${d}/all_128.png`) ? pngSize(`${d}/all_128.png`) : null;
    if (!sz || sz[0] !== 1024 || sz[1] !== 512 || !exists(`${d}/animations.json`)) bad.push(c.no);
  }
  check(bad.length === 0, S, bad.length ? `精灵素材异常: ${bad.join(',')}` : '96 只精灵图集 1024×512 + animations.json');
  for (const skin of ['classic', 'knight']) {
    const atl = listDir(`assets/bundles/trainers/${skin}/atlases`, '.png');
    check(atl.length === 4 && exists(`assets/bundles/trainers/${skin}/manifest.json`), S, `训练家 ${skin}: 图集 ${atl.length}/4`);
    const por = listDir(`assets/bundles/trainers/${skin}/portraits`, '.png');
    check(por.length === 4, S, `训练家 ${skin}: 头像 ${por.length}/4（M01 待办）`, true);
  }
  check(listDir('assets/resources/audio/music', '.ogg').length === 6, S, '音乐 6 首');
  const forest = ['ground.png', 'cliff.png', 'path.png', 'atlas.png', 'atlas.json'].filter((f) => exists(`assets/resources/textures/forest/${f}`));
  check(forest.length === 5, S, `森林贴图 ${forest.length}/5`);
}

// ---------- IP ----------
function scanText(dirs, label) {
  const S = `IP 文案扫描${label ? `（${label}）` : ''}`;
  const res = policy.forbiddenTextPatterns.map((p) => new RegExp(p, 'iu'));
  const skip = new Set(policy.scanSkipFiles || []);
  const hits = [];
  for (const d of dirs) {
    for (const f of walk(abs(d), (r) => r.includes('/node_modules/'))) {
      const r = rel(f);
      if (skip.has(r) || !policy.scanTextExtensions.includes(path.extname(f).toLowerCase())) continue;
      if (fs.statSync(f).size > 20 * 1024 * 1024) continue;
      const text = fs.readFileSync(f, 'utf8');
      for (const re of res) {
        const m = text.match(re);
        if (m) hits.push(`${r}: “${m[0]}”`);
      }
    }
  }
  check(hits.length === 0, S, hits.length ? `命中 ${hits.length} 处:\n      ${hits.slice(0, 30).join('\n      ')}` : `扫描目录 ${dirs.join(', ')}`);
}
function checkIP() {
  const S = 'IP 素材';
  const present = policy.forbiddenAssetFiles.filter(exists);
  check(present.length === 0, S, present.length ? `仍存在 ${present.length} 个禁用文件（M01 清理）:\n      ${present.join('\n      ')}` : '禁用文件已全部移除');
  const models = listDir('assets/resources/models', '.glb');
  const extra = models.filter((m) => !policy.forestModelWhitelist.includes(m));
  check(extra.length === 0, S, extra.length ? `白名单外模型 ${extra.length} 个（M01 清理）` : `模型均在白名单内（${models.length} 个）`);
  const types = listDir('assets/resources/ui/types', '.png').filter((t) => !policy.typeIconWhitelist.includes(t));
  check(types.length === 0, S, types.length ? `白名单外属性图标 ${types.length} 个（M01 清理）` : '属性图标均在白名单内');
  for (const [file, note] of Object.entries(policy.needsRework)) {
    if (!exists(file)) continue;
    const b = fs.readFileSync(abs(file));
    const len = b.readUInt32LE(12);
    const json = JSON.parse(b.toString('utf8', 20, 20 + len));
    const left = (json.materials || []).map((m) => m.name).filter((n) => /unown/i.test(n || ''));
    check(left.length === 0, S, left.length ? `${file}: ${note}（仍有 ${left.join(', ')}；在运行时替换材质也可以，但要在报告里说明）` : `${file} 已处理`, true);
  }
  scanText(policy.scanTextDirs);
}

// ---------- milestone outputs ----------
const screens = (m) => listDir('docs/screens', '.png').filter((f) => f.startsWith(`${m}_`)).length;
const core = (names) => names.filter((n) => !exists(`assets/scripts/core/${n}.ts`));
const MILESTONES = {
  M01() {
    const S = 'M01';
    check(exists('.git'), S, '已 git init');
    check(['items.json', 'types.json', 'moves.json', 'learnsets.json'].every((f) => exists(`tools/data/${f}`)), S, 'tools/data/*.json（已去掉多出的 data/）');
    const attrs = exists('assets/resources/config/attributes.json') ? readJson('assets/resources/config/attributes.json') : null;
    const n = attrs ? (Array.isArray(attrs) ? attrs.length : Object.keys(attrs.attributes || attrs).length) : 0;
    check(n === 5, S, `attributes.json 5 种属性（当前 ${n}）`);
    check(exists('README.md'), S, 'README.md');
  },
  M02() {
    const S = 'M02';
    for (const f of ['tools/map-export/export.mjs', 'tools/map-export/crop.mjs', 'tools/map-export/prop-heights.json', 'docs/map-preview.png', 'assets/scripts/core/TerrainData.ts'])
      check(exists(f), S, f);
    const mf = 'assets/resources/maps/forest_1234_third.json';
    if (!exists(mf)) return fail(S, mf);
    const m = readJson(mf);
    check(m.crop?.walkLim === 96, S, `crop.walkLim = ${m.crop?.walkLim}`);
    const ratio = (2 * m.crop?.walkLim) ** 2 / (2 * (m.source?.walkLim ?? 166)) ** 2;
    check(Math.abs(ratio - 0.334) <= 0.01, S, `面积比 ${ratio.toFixed(4)}`);
    const res = m.grid?.res;
    const hb = m.grid?.heights ? Buffer.from(m.grid.heights, 'base64').length : 0;
    check(res && hb === (res + 1) ** 2 * 4, S, `heights 长度 ${hb} = (res+1)²×4（res=${res}）`);
    const completePonds = (m.ponds || []).filter(p =>
      Math.max(Math.abs(p.x), Math.abs(p.z)) + 1.3 * p.r <= m.crop.walkLim).length;
    check(completePonds >= 2, S, `可行走区内完整池塘 ${completePonds} ≥ 2`);
    const ids = new Set((m.routes?.nodes || []).map((n) => n.id));
    check(['camp', 'flowers', 'lookout'].every((i) => ids.has(i)), S, '三个小路节点');
    const progress = fs.readFileSync(abs('docs/PROGRESS.md'), 'utf8');
    const confirmations = (progress.split(/^## 用户确认记录[ \t]*$/m)[1] || '').split(/^## /m)[0];
    const previewRecord = confirmations.split('\n').some(line => {
      const [, , subject, answer] = line.split('|');
      return /M02|G1/.test(subject || '') && /预览/.test(subject || '') && Boolean(answer?.trim());
    });
    const approved = previewRecord && /^\| M02[^|]*\|[^|]*\|\s*完成\s*\|/m.test(progress);
    check(approved, S, approved ? 'G1：已记录用户确认俯视预览' : 'G1：俯视预览等待用户明确确认', true);
  },
  M03() {
    const S = 'M03';
    for (const f of ['assets/scenes/Explore.scene', 'assets/effects/terrain.effect', 'assets/effects/water.effect', 'assets/effects/billboard-props.effect'])
      check(exists(f), S, f);
    for (const c of ['Bootstrap', 'TerrainView', 'WaterView', 'PropsView', 'FollowCamera'])
      check(exists(`assets/scripts/game/${c}.ts`), S, `game/${c}.ts`);
    const miss = core(['CameraRig', 'TerrainData']);
    check(!miss.length, S, miss.length ? `缺 core: ${miss}` : 'core: CameraRig, TerrainData');
    check(screens('M03') >= 3, S, `截图 ${screens('M03')}/3`);
  },
  M04() {
    const S = 'M04';
    const miss = core(['Direction', 'Collision', 'PlayerMotor', 'FollowBrain']);
    check(!miss.length, S, miss.length ? `缺 core: ${miss}` : 'core: Direction, Collision, PlayerMotor, FollowBrain');
    for (const t of ['motor', 'follow']) check(exists(`tests/${t}.test.ts`), S, `tests/${t}.test.ts`);
    check(exists('assets/effects/sprite-billboard.effect'), S, 'sprite-billboard.effect');
    check(screens('M04') >= 6, S, `截图 ${screens('M04')}/6`);
  },
  M05() {
    const S = 'M05';
    const miss = core(['Interactables', 'QuizProvider', 'Inventory']);
    check(!miss.length, S, miss.length ? `缺 core: ${miss}` : 'core: Interactables, QuizProvider, Inventory');
    const bank = exists('assets/resources/quiz/local-bank.json') ? readJson('assets/resources/quiz/local-bank.json') : [];
    const nq = Array.isArray(bank) ? bank.length : (bank.questions || []).length;
    check(nq >= 60, S, `题库 ${nq}/60`);
    const items = exists('assets/resources/config/items.json') ? readJson('assets/resources/config/items.json') : [];
    const ni = Array.isArray(items) ? items.length : (items.items || []).length;
    check(ni >= 24, S, `道具 ${ni}/24`);
    check(screens('M05') >= 6, S, `截图 ${screens('M05')}/6`);
  },
  M06() {
    const S = 'M06';
    const miss = core(['DamageTable', 'Combat', 'SpawnDirector', 'VfxMap']);
    check(!miss.length, S, miss.length ? `缺 core: ${miss}` : 'core: DamageTable, Combat, SpawnDirector, VfxMap');
    const vf = 'assets/bundles/companions/vfx-map.json';
    const vm = exists(vf) ? readJson(vf) : null;
    const nv = vm ? Object.keys(vm.companions || vm).length : 0;
    check(nv >= 96, S, `vfx-map 条目 ${nv}/96`);
    check(listDir('assets/scripts/vfx', '.ts').length >= 6, S, `vfx 脚本 ${listDir('assets/scripts/vfx', '.ts').length}/6`);
    check(screens('M06') >= 8, S, `截图 ${screens('M06')}/8`);
  },
  M07() {
    const S = 'M07';
    check(!core(['BossBrain']).length, S, 'core/BossBrain.ts');
    check(screens('M07') >= 7, S, `截图 ${screens('M07')}/7`);
  },
  M08() {
    const S = 'M08';
    for (const c of ['HUD', 'Minimap', 'Modals', 'AudioBus']) check(exists(`assets/scripts/game/${c}.ts`), S, `game/${c}.ts`);
    check(exists('assets/resources/config/strings.zh.json'), S, 'strings.zh.json');
    check(exists('tools/vfx-bake/bake_sfx.mjs'), S, 'tools/vfx-bake/bake_sfx.mjs');
    check(screens('M08') >= 6, S, `截图 ${screens('M08')}/6`);
  },
  async M10() {
    const S = 'M10';
    for (const file of ['tools/balance/public/index.html', 'tools/balance/server.mjs', 'tools/balance/store.mjs',
      'assets/scripts/core/Balance.ts', 'assets/resources/config/balance.json', 'tools/codex/verify-m10.mjs',
      'tools/balance/verify-bundles.cjs', 'build/explore-mock/index.html', 'build/explore-server/index.html'])
      check(exists(file), S, file);
    try {
      const { getCatalog, validateSnapshot } = await import('../balance/catalog.mjs');
      const { fields, companions } = getCatalog();
      check(companions.length === 96, S, '精灵目录 ' + companions.length + '/96');
      check(new Set(fields.map(f => f.key)).size === fields.length &&
        fields.every(f => f.effect && f.risk && f.verify && f.source), S,
        '参数目录 ' + fields.length + ' 项，逐项核对说明、风险、验证办法与来源');
      const validation = validateSnapshot(readJson('assets/resources/config/balance.json'));
      check(validation.ok, S, validation.ok ? '当前项目定稿校验通过' : validation.errors.join('。'));
    } catch (err) { fail(S, err.message); }
    check(screens('M10') >= 5, S, '工作台与对照试玩验收截图 ' + screens('M10') + '/5');
  },
  M09() {
    const S = 'M09';
    for (const f of ['docs/LOADOUT_API.md', 'tools/mock-server/server.mjs', 'assets/scripts/core/Loadout.ts', 'build/explore-mock', 'build/explore-server'])
      check(exists(f), S, f);
    if (exists('build')) scanText(['build'], 'build');
  },
  M11() {
    for (const f of ['README.md', 'docs/PLAN.md', 'docs/LOADOUT_API.md', 'docs/tasks/M11_版本范围与首发验收.md'])
      check(exists(f), 'M11', f);
    for (const mode of ['mock', 'server'])
      check(exists(`build/explore-${mode}/index.html`), 'M11', `单人 Web 构建 explore-${mode}`);
  },
  M12() {
    const bank = readJson('assets/resources/quiz/local-bank.json')?.questions ?? [];
    check(bank.length === 100 && new Set(bank.map(q => q.id)).size === bank.length, 'M12', '100 道不同编号的练习题');
    for (const file of ['tests/quiz.test.ts', 'tools/codex/verify-m12.cjs', 'docs/screens/M12_chest.png'])
      check(exists(file), 'M12', file);
  },
  M13() {
    check(policy.forbiddenTextPatterns.includes('大师球'), 'M13', '捕获道具词表覆盖新增名称');
    for (const file of ['tools/codex/audit-release-assets.py', 'docs/reports/M13-素材清单.csv'])
      check(exists(file), 'M13', file);
    for (const mode of ['mock', 'server']) {
      const dir = 'build/explore-' + mode;
      check(exists(dir + '/assets/resources/config.json'), 'M13', dir + ' 资源索引');
      if (exists(dir)) scanText([dir], dir);
    }
  },
  M14() {
    check(readJson('package.json').scripts?.['replay-study']?.includes('tools/balance/replay-study.mjs'), 'M14', '本机双布局入口');
    for (const file of ['tools/balance/replay-study.mjs', 'tools/codex/verify-m14.mjs', 'docs/tasks/M14_复玩布局对照.md'])
      check(exists(file), 'M14', file);
  },
  M15() {
    for (const mode of ['mock', 'server']) {
      const entry = 'build/explore-' + mode + '/index.html';
      check(exists(entry) && fs.readFileSync(abs(entry), 'utf8').includes('forest-touch'), 'M15', mode + ' 随包触控界面');
    }
    for (const file of ['tools/codex/verify-m15.mjs', 'docs/screens/M15_phone.png'])
      check(exists(file), 'M15', file);
  },
  M16() {
    const evidence = readJson('docs/reports/M16-device.json');
    check(evidence?.interaction?.pageErrors === 0 && evidence?.interaction?.ultimateInputs === 1 &&
      evidence?.interaction?.questions?.length === 2 && !!evidence?.interaction?.acquired, 'M16', '真机单次输入、开箱、答题和道具入包');
    check(evidence?.interaction?.layout?.stickNameGap > 0 && evidence?.lifecycle?.sameScene === true,
      'M16', '真机 HUD 间距与 Android 前后台恢复');
    for (const label of ['explore-still', 'explore-move']) {
      const window = evidence?.performance?.find(x => x.label === label)?.samples?.[0];
      check(window?.status === 'complete' && window?.validFrameIntervals > 0 && window?.meanFps > 0, 'M16', label + ' 真机绘制帧样本');
    }
    for (const file of ['tools/android-qa/build.sh', 'tools/codex/verify-m16.mjs', 'tools/codex/measure-android.mjs',
      'docs/screens/M16_android.png', 'docs/screens/M16_android_before.png'])
      check(exists(file), 'M16', file);
  },
};

// ---------- pack manifest ----------
const MANIFEST = 'tools/codex/pack-manifest.json';
const skipForManifest = (r, e) =>
  /^(\.git|\.claude|library|temp|build|local|profiles|native|node_modules)(\/|$)/.test(r) ||
  r === MANIFEST || r.startsWith('tools/map-export/out/') || r.endsWith('.DS_Store');
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
function writeManifest() {
  const files = walk(root, skipForManifest).map((f) => ({ path: rel(f), bytes: fs.statSync(f).size, sha256: sha(f) }));
  files.sort((a, b) => (a.path < b.path ? -1 : 1));
  fs.writeFileSync(abs(MANIFEST), JSON.stringify({ created: new Date().toISOString(), count: files.length, files }, null, 1));
  console.log(`wrote ${MANIFEST}: ${files.length} files`);
}
function verifyPack() {
  const S = '交付包核对';
  if (!exists(MANIFEST)) return fail(S, `${MANIFEST} 不存在`);
  const m = readJson(MANIFEST);
  const missing = [], changed = [];
  for (const f of m.files) {
    if (!exists(f.path)) missing.push(f.path);
    else if (sha(abs(f.path)) !== f.sha256) changed.push(f.path);
  }
  check(!missing.length && !changed.length, S,
    `清单 ${m.count} 个文件（${m.created}）；缺失 ${missing.length}，变动 ${changed.length}` +
    (missing.length + changed.length ? `\n      ${[...missing.map((x) => `缺失 ${x}`), ...changed.map((x) => `变动 ${x}`)].slice(0, 20).join('\n      ')}\n      （开发开始后出现变动属于正常）` : ''));
}

// ---------- main ----------
const args = process.argv.slice(2);
const arg = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
if (args.includes('--write-manifest')) { writeManifest(); process.exit(0); }
if (args.includes('--verify-pack')) verifyPack();
else if (arg('--scan')) scanText([arg('--scan')], arg('--scan'));
else {
  checkPack(); checkInputs(); checkAssets(); checkIP();
  const ms = arg('--milestone');
  if (ms) {
    const key = ms.toUpperCase();
    if (!MILESTONES[key]) { console.error(`未知里程碑 ${ms}`); process.exit(2); }
    await MILESTONES[key]();
    check(exists(`docs/reports/${key}.md`), key, `docs/reports/${key}.md`);
  }
}
let nFail = 0, nWarn = 0;
for (const [lvl, s, m] of results) {
  if (lvl === 'FAIL') nFail++;
  if (lvl === 'WARN') nWarn++;
  console.log(`${lvl.padEnd(4)} [${s}] ${m}`);
}
console.log(`\n合计: ${results.length - nFail - nWarn} PASS, ${nWarn} WARN, ${nFail} FAIL`);
process.exit(nFail ? 1 : 0);
