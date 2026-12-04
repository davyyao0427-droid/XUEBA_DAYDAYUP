import test from 'node:test';
import assert from 'node:assert/strict';
import { BossAttacks } from '../assets/scripts/core/BossAttacks';
import type { BossPattern } from '../assets/scripts/core/BossBrain';
import type { Position } from '../assets/scripts/core/Collision';
import type { EnemyCue } from '../assets/scripts/core/EnemyWorld';
import { EnemyTerrain, type EnemyElement } from '../assets/scripts/core/SpawnDirector';
import { Pc } from '../assets/scripts/core/Pc';

function arena(pattern: BossPattern, element: EnemyElement = '一般', player: Position = { x: 0, y: 0, z: 8 }) {
  const body = { x: 0, y: 0, z: 0, radius: 1, height: 2.56, element, faceX: 0, faceZ: 1, attackTime: 0 };
  const shots: number[] = [],
    hits: number[] = [],
    pools: number[] = [],
    cues: EnemyCue[] = [];
  const attacks = new BossAttacks(
    body,
    new EnemyTerrain({ height: () => 0, limit: 96, colliders: [] }),
    new Pc(1),
    {
      cue: (c) => cues.push(c),
      shot: (angle) => shots.push(angle),
      strike: (mul) => hits.push(mul),
      poolHit: (fraction) => pools.push(fraction),
    },
  );
  attacks.cast(pattern, false, player);
  return {
    body,
    hits,
    shots,
    pools,
    cues,
    player,
    step(seconds: number) {
      for (let i = 0; i < Math.round(seconds * 100); i++) attacks.step(0.01, player);
    },
  };
}
test('radial shots, volleys and spirals fire after the tell with distinct firing geometries', () => {
  for (const [pattern, count] of [
    ['ring', 14],
    ['volley', 15],
    ['spiral', 69],
  ] as const) {
    const a = arena(pattern);
    assert.equal(a.shots.length, 0);
    a.step(4);
    assert.equal(a.shots.length, count, pattern);
    assert.ok(new Set(a.shots).size >= (pattern === 'volley' ? 5 : 14));
  }
});
test('slams and meteors damage warned sites after the player has a chance to leave', () => {
  for (const pattern of ['slams', 'meteor'] as const) {
    const a = arena(pattern);
    a.step(0.02);
    assert.ok(a.cues.some((c) => c.kind === 'telegraph' && c.at.z === 8));
    assert.equal(a.hits.length, 0);
    a.step(2);
    assert.ok(a.hits.length >= 1);
    const dodged = arena(pattern);
    dodged.step(0.02);
    dodged.player.y = 4;
    dodged.step(4);
    assert.deepEqual(dodged.hits, []);
  }
});
test('a charge follows its warned line and hits the trainer only once on the pass', () => {
  const a = arena('charge');
  a.step(0.7);
  assert.equal(a.body.z, 0);
  a.step(1);
  assert.ok(a.body.z > 20);
  assert.deepEqual(a.hits, [1.5]);
});
test('each expanding wave only hits its edge once and can be jumped', () => {
  const a = arena('wave');
  a.step(0.82);
  assert.equal(a.hits.length, 0);
  a.step(3);
  assert.deepEqual(a.hits, [1.3, 1.3]);
  const air = arena('wave', '一般', { x: 0, y: 1.5, z: 8 });
  air.step(4);
  assert.deepEqual(air.hits, []);
});
test('lingering pools pulse inside their radius, expire, and leave the exit safe', () => {
  const a = arena('pools');
  a.step(0.99);
  assert.deepEqual(a.pools, []);
  a.step(2.1);
  assert.ok(a.pools.length >= 4 && a.pools.every((v) => v === 0.04));
  a.player.x = 20;
  const hits = a.pools.length;
  a.step(10);
  a.player.x = 0;
  a.step(1);
  assert.equal(a.pools.length, hits);
});
test('each elemental signature produces a damaging attack at its advertised location', () => {
  for (const e of ['钢', '土', '雷', '水', '一般'] as const) {
    const a = arena('signature', e);
    a.step(4);
    assert.ok(a.cues.some((c) => c.kind === 'signature' && c.element === e));
    assert.ok(a.hits.length > 0, e);
  }
});
