import { readFileSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { resolveSkill } from '../../assets/scripts/core/VfxMap.ts';

// Rules read the visual action from the author's description. A specific motion wins over a generic material.
// A column has the four element-approved archetypes even when no current description asks for one of them.
const rules = {
  钢: [
    [/刃|斩|闪动/, 'strike', 'edge-arc'],
    [/转动|齿轮|回旋/, 'spin', 'gear-spin'],
    [/猛砸|重压|深坑|震/, 'nova', 'heavy-fall'],
    [/尖牙|咬合/, 'strike', 'fang-spark'],
    [/束|射|光柱/, 'beam', 'twin-ray'],
    [/.+/, 'strike', 'edge-arc'],
  ],
  土: [
    [/晶柱|从大地纹理中升起|光柱/, 'smite', 'rising-spike'],
    [/落下|坠下|掉落|压落/, 'smite', 'falling-stone'],
    [/地面猛然劈入|裂口|震动|低音|地底传出|厚重土浪/, 'nova', 'fault-rings'],
    [/泥团|泥球|泥斑/, 'bolt', 'mud-glob'],
    [/尖刺|碎片|棱角|岩块正面/, 'bolt', 'stone-shard'],
    [/一扑|短拳|拳头|拳锋|横扫前方|锋刃/, 'dash', 'dust-charge'],
    [/灰幕|声波|旋身|气浪|尘沙/, 'nova', 'dust-rings'],
    [/.+/, 'nova', 'fault-rings'],
  ],
  雷: [
    [/长束|贯穿|收成笔直/, 'beam', 'charge-ray'],
    [/岩块|弹丸|电球/, 'bolt', 'charged-orb'],
    [/向远处铺开|折回的亮纹/, 'nova', 'echo-arcs'],
    [/旋转身体|向外扩散|周围微光/, 'nova', 'radial-arcs'],
    [/雷云|接连落下|枝状裂纹/, 'chain', 'sky-link'],
    [/电火|雷弧|电流|爪尖|雷光/, 'chain', 'fork-link'],
    [/.+/, 'chain', 'fork-link'],
  ],
  水: [
    [/长柱|光河|水柱喷|水线随着/, 'beam', 'pressure-stream'],
    [/切线|长缝/, 'beam', 'ice-ray'],
    [/冰柱|冰体绕|飞旋雪花/, 'vortex', 'frost-ring'],
    [/汇成越来越深|围拢|圆环|圆旋|旋涡|旋转水柱|沿中心旋转|旋眼|旋身起舞/, 'vortex', 'tide-spiral'],
    [/扇形水幕|水幕从|浪头|斜斜水线|波浪层层|水墙|扇形水雾|如锤般/, 'wave', 'foam-crest'],
    [/冰幕|古老寒气|脚下寒气/, 'wave', 'frost-front'],
    [/冰砾|冰晶|弹丸/, 'bolt', 'ice-shard'],
    [/石片贴着水面飞跳/, 'bolt', 'skip-stone'],
    [/泥巴|泥斑/, 'bolt', 'mud-glob'],
    [/泡沫|泡泡|水泡/, 'bolt', 'foam-glob'],
    [/清水|水珠/, 'bolt', 'water-beads'],
    [/.+/, 'wave', 'foam-crest'],
  ],
  一般: [
    [/甩出|风刃|羽尖|细刃/, 'strike', 'feather-arc'],
    [/俯冲|正面猛撞/, 'dash', 'dust-charge'],
    [/脚印|滑行|强风向前|推向远山/, 'dash', 'swift-streaks'],
    [/沉身压落|震裂|地面塌陷/, 'nova', 'ground-slam'],
    [/围拢|递到|飞向目标|音符/, 'homing', 'guiding-stars'],
    [/旋律|声音|光圈|音波|歌声|回声/, 'nova', 'resonant-rings'],
    [/.+/, 'homing', 'guiding-stars'],
  ],
};

export function buildVfxMap(catalog, overrides = {}) {
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides))
    throw new Error('overrides 必须是对象');
  const map = { version: 1, companions: {}, overrides };
  for (const { no, attribute, skillName, skillDescription } of catalog.companions) {
    if (!Number.isSafeInteger(no) || no <= 0 || Object.hasOwn(map.companions, no))
      throw new Error(`精灵编号无效或重复：${no}`);
    if (!Object.hasOwn(rules, attribute) || !skillName?.trim() || !skillDescription?.trim())
      throw new Error(`精灵 ${no} 缺少属性、技能名或描述`);
    const [, archetype, variant] = rules[attribute].find(([pattern]) => pattern.test(skillDescription));
    map.companions[no] = { no, element: attribute, skillName, archetype, variant };
    resolveSkill(map, no);
  }
  for (const no of Object.keys(overrides))
    if (!Object.hasOwn(map.companions, no)) throw new Error(`overrides 中的精灵 ${no} 不在目录中`);
  return map;
}

function main() {
  const base = new URL('../../assets/bundles/companions/', import.meta.url);
  const { values } = parseArgs({ options: { catalog: { type: 'string' }, output: { type: 'string' } } });
  const input = values.catalog ?? fileURLToPath(new URL('catalog.json', base));
  const output = values.output ?? fileURLToPath(new URL('vfx-map.json', base));
  let overrides = {};
  try {
    const current = JSON.parse(readFileSync(output, 'utf8'));
    if (Object.hasOwn(current, 'overrides')) overrides = current.overrides;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const map = buildVfxMap(JSON.parse(readFileSync(input, 'utf8')), overrides);
  const temporary = `${output}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(map, null, 2)}\n`, { flag: 'wx' });
    renameSync(temporary, output);
  } finally {
    rmSync(temporary, { force: true });
  }
  const distribution = {};
  for (const no of Object.keys(map.companions)) {
    const { element, archetype } = resolveSkill(map, Number(no));
    const row = (distribution[element] ??= {});
    row[archetype] = (row[archetype] ?? 0) + 1;
  }
  console.log(`已映射 ${Object.keys(map.companions).length} 只精灵。${JSON.stringify(distribution)}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
