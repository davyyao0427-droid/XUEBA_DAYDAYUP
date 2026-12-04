import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getCatalog, describeChanges, resolveValues, validateSnapshot } from '../tools/balance/catalog.mjs';

const catalog = getCatalog();
const fields = new Map(catalog.fields.map((f: { key: string }) => [f.key, f]));
const make = (values: Record<string, number> = {}) => ({ version: 1, values });

test('每项数值都有中文说明、作用对象、风险、基准和实际可用的范围', () => {
  assert.equal(catalog.companions.length, 96);
  assert.equal(fields.size, catalog.fields.length);
  for (const f of catalog.fields) {
    for (const k of ['label', 'scope', 'effect', 'risk', 'verify', 'condition'])
      assert.match(f[k], /\p{Script=Han}/u, f.key + ' ' + k);
    assert.ok(f.min <= f.default && f.default <= f.max, f.key);
    if (f.step === 1) assert.ok(Number.isInteger(f.default), f.key);
    assert.ok(['restart', 'reference', 'regenerate'].includes(f.apply));
    for (const related of f.related) assert.ok(fields.has(related), f.key + ' → ' + related);
  }
  assert.equal(validateSnapshot(make()).ok, true);
});

test('无效、越界和资源契约拒写；平衡风险允许保存并单独提示', () => {
  for (const bad of [
    make({ 'DAMAGE_TABLE.0.18': 1 }),
    make({ 'CAMERA.near': 900 }),
    make({ 'MOTOR.jump': Infinity }),
    make({ 'WEAPON_BASE.beam.speed': 5 }),
    make({ 'WEAPON_BASE.chain.count': 1.25 }),
    make({ 'SOURCE.seed': 963 }),
    make({ 'AUDIO.loops.boss': 5000 }),
    make({ 'COMBAT_VFX.cell': 96 }),
    make({ 'TERRAIN.wallEnd': 70 }),
  ]) {
    assert.equal(validateSnapshot(bad).ok, false, JSON.stringify(bad));
  }
  const good = validateSnapshot(make({ 'MOTOR.jump': 9 }));
  assert.equal(good.ok, true);
  assert.match(good.warnings.join(' '), /1.5 米/);
});

test('逐只搭档、敌方能力与动作各自继承，发布基线能比较恢复与显式覆盖', () => {
  const custom = make({
    'WEAPON_BASE.chain.cd': 1.2,
    'COMPANION.174.cd': 0.9,
    'ACTOR.companionAttackRate': 2,
    'ENEMIES.bstBase': 280,
  });
  const values = resolveValues(custom),
    normal = resolveValues(make());
  assert.equal(values['COMPANION.174.cd'], 0.9);
  assert.equal(catalog.companions.filter((c: { archetype: string }) => c.archetype === 'chain').length, 8);
  assert.equal(values['CLIP.174.attackRate'], 2);
  assert.ok(values['WILD.174.bst'] > normal['WILD.174.bst']);
  const restored = describeChanges(make({ 'WEAPON_BASE.chain.cd': 1.2 }), custom);
  const delta = restored.changes.find((d: { key: string }) => d.key === 'COMPANION.174.cd');
  assert.equal(delta.before, 0.9);
  assert.equal(delta.after, 1.2);
});

test('风险推算区分金币与道具概率，分别展示跳高、开笼价格和碎石上下界', () => {
  const out = describeChanges(make({ 'MOTOR.jump': 9, 'REWARDS.rockChance': 0.3 }));
  const metric = (key: string) => out.metrics.find((m: { key: string }) => m.key === key);
  assert.equal(metric('jumpHeight').after, 1.35);
  assert.ok(metric('jumpHeight').related.includes('MOTOR.gravity'));
  assert.equal(metric('rocksBest').after, 3);
  assert.equal(metric('rocksWorst').after, 5);
  assert.equal(metric('cageCost').after, 30);
  assert.equal(metric('rockGoldMin').before, metric('rockGoldMin').after);
  const blocked = describeChanges(make({ 'REWARDS.rockMin': 0, 'REWARDS.rockMax': 0 }));
  assert.equal(blocked.metrics.find((m: { key: string }) => m.key === 'rocksBest').after, null);
});
