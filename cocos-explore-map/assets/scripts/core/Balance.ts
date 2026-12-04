import * as C from './Constants';
import type { Item, Mod } from './Inventory';
import { resolveSkill, type Archetype, type Skill, type VfxMapData } from './VfxMap';

export type BalanceConfig = { version: 1; values: Record<string, number> };
type RosterEntry = { no: number; attribute: string };
type Values = Record<string, number>;
type EnemyAttribute = keyof typeof C.ENEMIES.bands;
type NumericSlot = { container: Record<string, number>; key: string; original: number };

const slots = new Map<string, NumericSlot>();
function collect(path: string, object: object) {
  for (const [key, value] of Object.entries(object)) {
    const name = path ? path + '.' + key : key;
    if (typeof value === 'number') slots.set(name, { container: object as Record<string, number>, key, original: value });
    else if (value && typeof value === 'object') collect(name, value);
  }
}
collect('', C);
let individual = new Map<string, number>();
const companionValues = new Map<number, Values>();

/** Respect the baked map's lighting until a scene receives an explicit presentation override. */
export function forestLighting(map: { fog: number[]; sunDir: number[] }) {
  const read = (key: string, original: number) => individual.get('FOREST_VIEW.' + key) ?? original;
  return { fogNear: read('fogNear',map.fog[0]), fogFar: read('fogFar',map.fog[1]),
    sunDir: [read('sunDirX',map.sunDir[0]), read('sunDirY',map.sunDir[1]), read('sunDirZ',map.sunDir[2])] as const };
}

const clipRateKeys = { idleRate:'companionIdleRate', walkRate:'companionWalkRate', attackRate:'companionAttackRate' } as const;
type ClipRate = keyof typeof clipRateKeys;
export function clipRate(no: number | undefined, key: ClipRate) {
  return (no === undefined ? undefined : individual.get('CLIP.' + no + '.' + key)) ?? C.ACTOR[clipRateKeys[key]];
}

// A zero-duration hit and a self-centred radius do not use projectile duration or acquisition range.
export function skillUsesParameter(arch: Archetype, key: string) {
  if (key === 'damage' || key === 'cd' || key === 'area') return true;
  if (key === 'range' || key === 'count') return arch !== 'nova' && arch !== 'spin';
  if (key === 'speed') return ['dash', 'bolt', 'wave', 'vortex', 'homing'].includes(arch);
  return key === 'duration' && ['beam', 'bolt', 'wave', 'vortex', 'homing'].includes(arch);
}

export function companionWeapon(skill: Skill) {
  const base = C.WEAPON_BASE[skill.archetype], patch = companionValues.get(skill.no);
  return patch ? { ...base, ...patch } : base;
}

export function speciesBase(no: number, attribute: EnemyAttribute, index: number, total: number, snapshot?: Values) {
  const value = (path: string, live: number) => snapshot ? snapshot['ENEMIES.' + path] : live;
  const band = C.ENEMIES.bands[attribute], bandValue = (i: number) => value('bands.' + attribute + '.' + i, band[i]);
  const progress = Math.max(0, Math.min(1, (no - bandValue(0)) / (bandValue(1) - bandValue(0))));
  const role = C.ENEMIES.roleCycle[(no + bandValue(3)) % C.ENEMIES.roleCycle.length];
  const stats = C.ENEMIES.roleStats[role];
  const gain = Math.round(value('individualGrowth', C.ENEMIES.individualGrowth) * progress);
  const roleStat = (i: number) => value('roleStats.' + role + '.' + i, stats[i]) + gain;
  const tier = Math.floor(index * C.ENEMIES.unlockAt.length / total);
  return { no, attribute, role, bst: Math.round(value('bstBase', C.ENEMIES.bstBase) + bandValue(2)
      + value('bstSpan', C.ENEMIES.bstSpan) * progress),
    atk: roleStat(0), spa: roleStat(1), spe: roleStat(2), unlockAt: value('unlockAt.' + tier, C.ENEMIES.unlockAt[tier]) };
}

const wildFields = ['bst', 'atk', 'spa', 'spe', 'unlockAt'] as const;
export function wildProfile(base: ReturnType<typeof speciesBase>) {
  const profile = { ...base }, no = base.no;
  for (const field of wildFields) profile[field] = individual.get('WILD.' + no + '.' + field) ?? profile[field];
  return profile;
}

// The catalogue can always reconstruct the shipped baseline even after applying another snapshot.
export function getBalanceDefaults(items: readonly Item[] = [], roster: readonly RosterEntry[] = [], skillMap?: VfxMapData): Values {
  const values: Values = Object.create(null);
  for (const [name, slot] of slots) values[name] = slot.original;
  for (const item of items) {
    const prefix = 'ITEMS.' + item.id + '.';
    values[prefix + 'rarity'] = item.rarity;
    values[prefix + 'max'] = item.max;
    item.mods.forEach((m, i) => {
      if (m.add !== undefined) values[prefix + 'mods.' + i + '.add'] = m.add;
      if (m.mul !== undefined) values[prefix + 'mods.' + i + '.mul'] = m.mul;
    });
  }
  for (const attribute of Object.keys(C.ENEMIES.bands) as EnemyAttribute[]) {
    const group = roster.filter(e => e.attribute === attribute).sort((a, b) => a.no - b.no);
    group.forEach(({ no }, i) => {
      for (const [key,parent] of Object.entries(clipRateKeys)) values['CLIP.' + no + '.' + key] = values['ACTOR.' + parent];
      const profile = speciesBase(no, attribute, i, group.length, values);
      for (const field of wildFields) values['WILD.' + no + '.' + field] = profile[field];
      if (skillMap) {
        const arch = resolveSkill(skillMap, no).archetype;
        for (const field of Object.keys(C.WEAPON_BASE[arch])) {
          if (skillUsesParameter(arch, field)) values['COMPANION.' + no + '.' + field] = values['WEAPON_BASE.' + arch + '.' + field];
        }
      }
    });
  }
  return values;
}

/** Resolve inheritance from this snapshot, independently of any running game. */
export function resolveBalanceValues(config: BalanceConfig, items: readonly Item[] = [], roster: readonly RosterEntry[] = [], skillMap?: VfxMapData): Values {
  const values = { ...getBalanceDefaults(items, roster, skillMap), ...config.values };
  for (const attribute of Object.keys(C.ENEMIES.bands) as EnemyAttribute[]) {
    const group = roster.filter(e => e.attribute === attribute).sort((a,b) => a.no - b.no);
    group.forEach(({no}, i) => {
      for (const [key,parent] of Object.entries(clipRateKeys)) {
        const path = 'CLIP.' + no + '.' + key;
        values[path] = config.values[path] ?? values['ACTOR.' + parent];
      }
      const profile = speciesBase(no, attribute, i, group.length, values);
      for (const field of wildFields) {
        const path = 'WILD.' + no + '.' + field;
        values[path] = config.values[path] ?? profile[field];
      }
      if (!skillMap) return;
      const arch = resolveSkill(skillMap, no).archetype;
      for (const field of Object.keys(C.WEAPON_BASE[arch])) {
        const path = 'COMPANION.' + no + '.' + field;
        if (skillUsesParameter(arch, field)) values[path] = config.values[path] ?? values['WEAPON_BASE.' + arch + '.' + field];
      }
    });
  }
  return values;
}

const positive = new Set([
  'MOTOR.gravity','MOTOR.maxStepTime','FREE_SPOT.stride','FREE_SPOT.ringStep','FREE_SPOT.spokes','SITES.referenceWorld',
  'ACTOR.trainerTicksPerSecond','ACTOR.trainerWalkRate','ACTOR.companionIdleRate','ACTOR.companionWalkRate','ACTOR.companionAttackRate',
  'WEAPON.maxDt','WEAPON.cellSize','WEAPON.trailPeriod','WEAPON.terrainProbe','WEAPON.laneStep','PAD.duration',
  'ENEMIES.tick','ENEMIES.gridCell','ENEMIES.propCell','ENEMIES.losStep','ENEMIES.secondsPerMinute',
  'ENEMIES.bstCost','ENEMIES.cardPeriod.0','ENEMIES.residentInterval','ENEMIES.attackDivisor','ENEMIES.specialDivisor',
  'ENEMIES.speedStatDivisor','ENEMIES.xpDivisor','ENEMIES.toughnessEnd','ENEMIES.initialCards','REWARDS.priceDivisor',
  'REWARDS.rockPriceUnit','REWARDS.luckLevelDivisor','REWARDS.hp','REWARDS.xpBase','BOSS.exhaustionDouble',
  'ULTIMATE.seconds','ULTIMATE.wave.time','ULTIMATE.earth.speed','ENCOUNTER_LOOK.fade','BOSS.signature.leapTime','COMBAT.armorScale','MINIMAP.range','REWARDS.offers','REWARDS.goldOffers','REWARDS.goldPicks',
  'ENEMIES.slots','XP_ORBS.capacity','REWARDS.quizChest','REWARDS.quizAltar','WEAPON.offers','WEAPON.cooldownFloor',
]);
const pairs: [string, string][] = [
  ['CAMERA.fovMin','CAMERA.fov'],['CAMERA.fov','CAMERA.fovMax'],['CAMERA.minDistance','CAMERA.distance'],
  ['CAMERA.distance','CAMERA.maxDistance'],['CAMERA.minPitch','CAMERA.pitch'],['CAMERA.pitch','CAMERA.maxPitch'],
  ['FOLLOW.minWait','FOLLOW.maxWait'],['MOTOR.shallowDepth','MOTOR.deepDepth'],['REWARDS.rockMin','REWARDS.rockMax'],
  ['REWARDS.goldPicks','REWARDS.goldOffers'],['REWARDS.chestRareBase','REWARDS.chestRareCap'],['ENEMIES.ringMin','ENEMIES.ringMax'],
  ['ENEMIES.cap','ENEMIES.slots'],['WEAPON.minLanes','WEAPON.laneLimit'],['SITES.bossMin','SITES.bossMax'],
  ['TERRAIN.minWallLift','TERRAIN.maxWallLift'],['FREE_SPOT.from','FREE_SPOT.to'],['COMBAT.incomingTypeMin','COMBAT.incomingTypeMax'],
  ['PAD.minRise','PAD.maxRise'],['XP_ORBS.launchMin','XP_ORBS.launchMax'],['XP_ORBS.driftMin','XP_ORBS.driftMax'],
  ['HUD_FEEDBACK.hpLow','HUD_FEEDBACK.hpMid'],['BOSS.eliteEscorts','BOSS.escortCount'],['BOSS.escortCount','BOSS.escortCap'],
  ...['ENEMIES.cardPeriod','ENEMIES.firstAttack','ENEMIES.rangedCooldown','ENEMIES.chargeNext','ENEMIES.firstSupport',
    'ENEMIES.randomBetween','ENEMIES.alphaRing','ENEMIES.summonerRing','ENEMIES.swarmRing','ENEMIES.challengeRing',
    'ENEMIES.altarRing','ENEMIES.ambushRing','ENEMIES.escortRing','ENEMIES.relocateRing','ENEMIES.weatherRing','ENEMIES.stormEvery',
    'BOSS.spawnRing','BOSS.escortRing'].map((p): [string, string] => [p + '.0', p + '.1']),
];
// Keep published snapshots subject to the same allocation, loop-step and WebAudio limits as the editor.
type Range = { min: number; max: number; integer?: boolean };
const fixedRanges: [RegExp, Range][] = [
  [/^FOREST_VIEW\.fog(Near|Far)$/, {min: 0, max: 2000}],
  [/^FOREST_VIEW\.sunDir[XYZ]$/, {min: -1, max: 1}],
  [/^CLIP\.\d+\.(idleRate|walkRate|attackRate)$/, {min: .1, max: 8}],
  [/^ACTOR\.(trainerWalkRate|companion(Idle|Walk|Attack)Rate)$/, {min: .1, max: 8}],
  [/^(MOTOR.maxStepTime|ENEMIES.tick|WEAPON.maxDt)$/, {min: .001, max: .25}],
  [/^(FREE_SPOT\.(ringStep|stride)|WEAPON\.(terrainProbe|laneStep|cellSize)|ENEMIES\.(losStep|gridCell|propCell))$/, {min: .05, max: 100}],
  [/^(ULTIMATE\.earth\.step|ULTIMATE\.storm\.interval|BOSS\.pool\.tick|BOSS\.exhaustionDouble)$/, {min: .01, max: 600}],
  [/^ENEMIES\.cardPeriod\.[01]$/, {min: 1, max: 3600}],
  [/^ACTOR\.airFrame$/, {min: 0, max: 7, integer: true}], // All shipped trainer walk rows contain eight frames.
  [/^REWARDS\.quiz(Chest|Altar)$/, {min: 1, max: 100, integer: true}], // The shipped bank has 100 unique questions.
  [/^REWARDS\.(xpPerLevel|xpPower)$/, {min: 0, max: 100}],
  [/^REWARDS\.(challengeBase|challengePerStage|ambushBase|ambushPerStage|stage)$/, {min: 0, max: 500, integer: true}],
  [/^AUDIO\.noiseSeconds$/, {min: .01, max: 10}],
  [/^AUDIO\.noiseOffset$/, {min: 0, max: 10}],
  [/^AUDIO\.envelope\.(floor|minLevel)$/, {min: .000001, max: 1}],
  [/^AUDIO\.envelope\.(minHz|minCutoff)$/, {min: .01, max: 24000}],
  [/^AUDIO\.envelope\.(attack|stopTail)$/, {min: 0, max: 5}],
  [/^AUDIO\.compressor\.threshold$/, {min: -100, max: 0}],
  [/^AUDIO\.compressor\.ratio$/, {min: 1, max: 20}],
  [/^AUDIO\.compressor\.(attack|release)$/, {min: 0, max: 1}],
  [/^AUDIO\.voices\.(desktop|touch)$/, {min: 1, max: 256, integer: true}],
  [/^BOSS\.sound\.(bassTime|noteTime|noiseTime)$/, {min: .001, max: 30}],
  [/^BOSS\.sound\.interval$/, {min: 0, max: 30}],
  [/^BOSS\.sound\.(bass|cutoff|notes\.\d+)$/, {min: .01, max: 24000}],
  [/^SFX_TUNING\..+\.gain$/, {min: 0, max: 2}],
  [/^SFX_TUNING\..+\.(pitch|duration)$/, {min: .25, max: 4}],
  [/^COMBAT_VFX\.burstAmount$/, {min: 0, max: 4}],
  [/^COMBAT_VFX\.burst(Size|Life)$/, {min: .1, max: 4}],
];
const allocationSize = /^(COMBAT_VFX\.(add|norm|groundN?|beams|rings|projectiles|glyphs|numbers|gems)|ENEMIES\.(slots|cap|shotCap)|WEAPON\.projectileSlots|XP_ORBS\.capacity)$/;
export function runtimeBalanceRange(path: string): Range | undefined {
  if (allocationSize.test(path)) return {min: 1, max: Math.max(4000, (slots.get(path)?.original ?? 0) * 4), integer: true};
  return fixedRanges.find(([pattern]) => pattern.test(path))?.[1];
}
function record(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === null || proto === Object.prototype;
}
export function validateBalance(config: unknown, items: readonly Item[] = [], roster: readonly RosterEntry[] = [], skillMap?: VfxMapData): string[] {
  if (!record(config) || config.version !== 1 || !record(config.values) ||
      Object.keys(config).some(key => key !== 'values' && key !== 'version')) return ['配置需包含 version: 1 和数值表 values'];
  const defaults = getBalanceDefaults(items, roster, skillMap), errors: string[] = [];
  const values = { ...defaults };
  for (const [path, n] of Object.entries(config.values)) {
    if (!Object.prototype.hasOwnProperty.call(defaults, path)) { errors.push('未知数值：' + path); continue; }
    if (typeof n !== 'number' || !Number.isFinite(n)) { errors.push(path + ' 必须是有限数值'); continue; }
    const match = /^WEAPON_BASE\.([a-z]+)\.(\w+)$/.exec(path);
    if (path.startsWith('LOADOUT.') || path === 'BLESSINGS.11.3' ||
      (match && !skillUsesParameter(match[1] as Archetype, match[2])) ||
      items.some(item => item.mods.some((mod,i) => ['statusDamage','statusChance'].includes(mod.stat) && path.startsWith('ITEMS.' + item.id + '.mods.' + i + '.')))) {
      errors.push(path + ' 为只读或尚未接入'); continue;
    }
    const range = runtimeBalanceRange(path);
    if (range && (n < range.min || n > range.max || (range.integer && !Number.isSafeInteger(n)))) {
      errors.push(path + ' 需在 ' + range.min + ' 至 ' + range.max + ' 之间' + (range.integer ? '且为整数' : ''));
    }
    if (positive.has(path) && n <= 0) errors.push(path + ' 必须大于零');
    if (/^ITEMS\..+\.rarity$/.test(path) && (!Number.isInteger(n) || n < 0 || n > 4)) errors.push(path + ' 稀有度须为 0 至 4 的整数');
    if (/^ITEMS\..+\.max$/.test(path) && (!Number.isInteger(n) || n < 1)) errors.push(path + ' 叠层上限须为正整数');
    if (/^(COMPANION\.\d+|WEAPON_BASE\.[a-z]+)\.(cd|duration)$/.test(path) && n <= 0) errors.push(path + ' 时间须大于零');
    if (/^(COMPANION\.\d+|WEAPON_BASE\.[a-z]+)\.count$/.test(path) && (!Number.isSafeInteger(n) || n < 1)) errors.push(path + ' 数量须为正整数');
    if (/^(WILD|DAMAGE_TABLE|COMPANION)\./.test(path) && n < 0) errors.push(path + ' 不得为负数');
    values[path] = n;
  }
  if (errors.length) return errors;
  for (const [lo, hi] of pairs) if (values[lo] > values[hi]) errors.push(lo + ' 不能大于 ' + hi);
  if (values['FOREST_VIEW.fogNear'] >= values['FOREST_VIEW.fogFar']) errors.push('普通森林的起雾距离必须小于完全遮蔽距离');
  if (Math.hypot(values['FOREST_VIEW.sunDirX'], values['FOREST_VIEW.sunDirY'], values['FOREST_VIEW.sunDirZ']) < 1e-6)
    errors.push('森林太阳方向须有非零长度（三个分量合成长度至少为 0.000001）');
  if (values['AUDIO.noiseOffset'] > values['AUDIO.noiseSeconds']) errors.push('噪声起始偏移不能超出噪声缓冲区时长');
  // EnemyGrid allocates a square Int32Array and clears it every simulation tick.
  if ((2 * Math.ceil(values['TERRAIN.walkLimit'] / values['ENEMIES.gridCell']) + 5) ** 2 > 1_048_576)
    errors.push('野怪网格超过 1048576 格（4 MiB），请增大 ENEMIES.gridCell 或缩小地图');
  if (values['ULTIMATE.storm.time'] / values['ULTIMATE.storm.interval'] > 4096 ||
      values['BOSS.spiral.duration'] * values['BOSS.spiral.rate'] > 4096)
    errors.push('单次招式会排入超过 4096 个定时事件，请调低持续时间或降低发射频率');
  if (values['ULTIMATE.earth.rays'] * Math.ceil(values['ULTIMATE.earth.length'] / values['ULTIMATE.earth.step']) > 4096)
    errors.push('地裂大招一次生成超过 4096 段，请减少射线或调大步距');
  if (!(values['CAMERA.near'] > 0 && values['CAMERA.near'] < values['CAMERA.far'])) errors.push('相机裁切面需满足 0 < near < far');
  if (!(values['BOSS.phases.0'] < 1 && values['BOSS.phases.0'] > values['BOSS.phases.1'] && values['BOSS.phases.1'] > 0))
    errors.push('BOSS.phases 必须满足 100% > 第二阶段 > 第三阶段 > 0%');
  if (values['ENEMIES.cap'] + values['ENEMIES.hordeOverflow'] >= values['ENEMIES.slots']) errors.push('敌人槽位需容纳常规上限、额外群体与一个守卫');
  if (values['REWARDS.offers'] > C.BLESSINGS.length || values['REWARDS.goldOffers'] > C.BLESSINGS.length)
    errors.push('祭坛候选数超过祝福种类');
  if (values['WEAPON.minLanes'] < 2) errors.push('WEAPON.minLanes 至少为 2');
  if (values['ENEMIES.unlockAt.0'] !== 0) errors.push('首批野怪须在 0 秒解锁');
  for (const el of Object.keys(C.ENEMIES.bands)) {
    const p = 'ENEMIES.bands.' + el + '.';
    if (!(values[p+'0'] < values[p+'1'] && Number.isInteger(values[p+'3']) && values[p+'3'] >= 0))
      errors.push('野怪编号区间或职业偏移无效：' + el);
  }
  if (roster.length && !roster.some(s => values['WILD.' + s.no + '.unlockAt'] === 0)) errors.push('至少一只野怪须在 0 秒解锁');
  return errors;
}

export function applyBalance(config: BalanceConfig, items: readonly Item[] = [], roster: readonly RosterEntry[] = [], skillMap?: VfxMapData): void {
  const errors = validateBalance(config, items, roster, skillMap);
  if (errors.length) throw new Error(errors.join('；'));
  individual = new Map(Object.entries(config.values));
  companionValues.clear();
  for (const [name, slot] of slots) slot.container[slot.key] = individual.get(name) ?? slot.original;
  for (const [name, n] of individual) {
    const [kind, id, field] = name.split('.');
    if (kind !== 'COMPANION') continue;
    const values = companionValues.get(+id) ?? {};
    values[field] = n;
    companionValues.set(+id, values);
  }
}

const statLabels: Record<string,string> = { maxHp:'最大生命',moveSpeed:'移动速度',evasion:'闪避率',gold:'金币收益',critChance:'暴击率',
  area:'作用范围',regen:'每秒恢复',armor:'护甲',physical:'物理伤害',special:'特殊伤害',attackSpeed:'攻击速度',critDamage:'暴击伤害',
  xpGain:'经验收益',duration:'持续时间',thorns:'反伤',damage:'总伤害',pickupRange:'拾取距离',statusDamage:'状态伤害',projectiles:'弹道数量' };
export function percent(n: number) { return Number((n * 100).toFixed(3)) + '%'; }
function describe(mod: Mod) {
  const fraction = mod.mul !== undefined || ['critChance','critDamage','evasion'].includes(mod.stat);
  const n = mod.mul === undefined ? mod.add ?? 0 : mod.mul - 1;
  const amount = fraction ? percent(n) : Number(n.toFixed(3)) + (mod.stat === 'pickupRange' ? ' 米' : '');
  return (statLabels[mod.stat] ?? mod.stat) + ' ' + (n >= 0 ? '+' : '') + amount;
}
export function balanceItems(items: readonly Item[]): Item[] {
  return items.map(item => {
    const prefix = 'ITEMS.' + item.id + '.';
    const mods = item.mods.map((mod, i) => {
      const copy = { ...mod };
      for (const key of ['add','mul'] as const) {
        const override = individual.get(prefix + 'mods.' + i + '.' + key);
        if (override !== undefined) copy[key] = override;
      }
      return copy;
    });
    const changed = mods.some((m,i) => item.mods[i].mul !== m.mul || item.mods[i].add !== m.add);
    return { ...item, mods, max: individual.get(prefix + 'max') ?? item.max,
      rarity: individual.get(prefix + 'rarity') ?? item.rarity, description: changed ? mods.map(describe).join('，') : item.description };
  });
}
