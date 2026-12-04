import assert from 'node:assert/strict';
import test from 'node:test';
import { CompanionUltimate, type UltimateField } from '../assets/scripts/core/CompanionUltimate';
import { Pc } from '../assets/scripts/core/Pc';
import type { Element } from '../assets/scripts/core/VfxMap';

const origin = { x: 0, y: 0, z: 0 };
function encounter() {
  const hits: number[] = [], effects: string[] = [];
  const field: UltimateField = {
    targets: [1, 2].map((id) => ({ x: id, y: 0, z: .1, id, hp: 50, alive: true })),
    floor: () => 0, effect: key => effects.push(key), hit: id => hits.push(id),
  };
  return { ult: new CompanionUltimate(new Pc(1234)), field, hits, effects };
}
test('R fills from simulation time, bounded ordinary kills, elite kills and lost HP', () => {
  const { ult, field } = encounter();
  assert.equal(ult.fire('雷', origin, 1, field), false);
  for (let i = 0; i < 15; i++) ult.kill({ kind: 'wild', elite: false });
  assert.ok(Math.abs(ult.charge - .024) < 1e-9);
  ult.kill({ kind: 'wild', elite: true });
  ult.hurt(.2);
  assert.ok(Math.abs(ult.charge - .124) < 1e-9);
  ult.step(95);
  assert.equal(ult.charge, 1);
});
test('long ground fissures finish after the R slot resumes charging', () => {
  const { ult, field, effects } = encounter();
  ult.step(95);
  ult.fire('土', origin, 16, field);
  ult.step(2);
  assert.equal(ult.active, 0);
  const before = effects.filter(key => key === 'fissure').length;
  ult.step(1);
  assert.ok(effects.filter(key => key === 'fissure').length > before);
  assert.ok(ult.charge > 0);
});
for (const [element, effect] of [['雷', 'lightning'], ['土', 'fissure'], ['钢', 'metal'], ['水', 'wave'], ['一般', 'star']] as const) {
  test(element + ' uses its own charged attack and cannot be retriggered mid-cast', () => {
    const { ult, field, effects, hits } = encounter();
    ult.step(95);
    assert.ok(ult.fire(element as Element, origin, 1, field));
    assert.equal(ult.fire(element, origin, 1, field), false);
    ult.kill({ kind: 'guardian', boss: true, elite: false });
    assert.equal(ult.charge, 0);
    const duration = ult.active;
    for (let i = 0; i < 100; i++) ult.step(duration / 100);
    assert.ok(effects.includes(effect));
    assert.ok(hits.length > 0);
    if (element === '水') assert.deepEqual(hits, [1, 2]);
    if (element === '雷') assert.equal(effects.filter(k => k === effect).length, 22);
  });
}
