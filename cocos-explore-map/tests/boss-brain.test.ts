import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EnemyWorld, type EnemyHooks } from '../assets/scripts/core/EnemyWorld';
import { SpawnDirector, type EnemyGround } from '../assets/scripts/core/SpawnDirector';
import { BossBrain } from '../assets/scripts/core/BossBrain';

const catalog = JSON.parse(
  readFileSync(new URL('../assets/bundles/companions/catalog.json', import.meta.url), 'utf8'),
).companions;
const flat: EnemyGround = { height: () => 0, limit: 96, colliders: [] };
const player = { x: 0, y: 0, z: 0 };
function world(hooks: EnemyHooks = {}, ground = flat) {
  const w = new EnemyWorld(new SpawnDirector(catalog, 1234), 1234, ground, hooks);
  w.ambient = false;
  return w;
}
function fight() {
  const brain = new BossBrain(1234);
  brain.wake();
  brain.advanceIntro(2.6);
  return brain;
}
test('the forest chooses the same owned guardian regardless of catalogue order', () => {
  const w = new EnemyWorld(new SpawnDirector(catalog.slice().reverse(), 1234), 1234, flat);
  w.wakeBoss(player);
  const e = w.guardian!;
  const s = w.director.profile(237)!;
  assert.equal(e.no, 237);
  assert.equal(e.element, '一般');
  assert.equal(e.scale, 1.6);
  assert.ok(Math.abs(e.maxHp - (12 + s.bst * 0.055) * 70 * 0.8 * 1.9) < 1e-7);
  assert.equal(e.damage, (5 + s.atk / 16 + s.spa / 24) * 2.2);
});
test('595 seconds leaves five playable seconds; the cinematic and altar cannot awaken a second guardian', () => {
  const w = world();
  w.director.seekTime(595);
  w.tick(4.99, player);
  assert.equal(w.boss.state, 'exploring');
  w.tick(0.011, player);
  assert.equal(w.boss.state, 'intro');
  assert.equal(w.wakeBoss(player), false);
  const e = w.guardian!;
  assert.equal(w.hit(e.id, Infinity, player), 0);
  const time = w.director.time;
  w.tick(2.59, player);
  assert.equal(w.boss.state, 'intro');
  assert.equal(w.director.time, time);
  w.tick(0.011, player);
  assert.equal(w.boss.state, 'fight');
  assert.deepEqual(
    w.targets.filter((t) => t.kind === 'guardian'),
    [e],
  );
});
test('an early altar request survives an obstructed clearing until the guardian can enter', () => {
  let ready = false;
  const w = world({}, { ...flat, height: () => (ready ? 0 : NaN) });
  assert.ok(w.wakeBoss(player));
  assert.equal(w.guardian, undefined);
  ready = true;
  w.tick(0.3, player);
  assert.equal(w.boss.state, 'intro');
  assert.equal(w.guardian!.no, 237);
});
test('66% and 33% change the bar phase; only below half latches fury', () => {
  const b = fight();
  for (const [hp, phase, rage] of [
    [67, 1, false],
    [66, 2, false],
    [50, 2, false],
    [49, 2, true],
    [33, 3, true],
    [36, 2, true],
  ] as const) {
    b.health(hp, 100);
    assert.equal(b.phase, phase);
    assert.equal(b.enraged, rage);
  }
  assert.equal(b.moveMultiplier(30), 1.35);
  assert.ok(b.moveMultiplier(30.01) > b.moveMultiplier(30));
});
test('only post-intro combat time counts for exhaustion, doubling at 100 and quadrupling at 120 seconds', () => {
  const w = world();
  w.wakeBoss(player);
  w.tick(2.6, player);
  const e = w.guardian!;
  for (const [step, expected] of [
    [40, 1],
    [40, 1],
    [20, 2],
    [20, 4],
  ]) {
    w.tick(step, player);
    const before = e.hp + e.shield;
    w.hit(e.id, 10, player, 0);
    assert.ok(Math.abs(before - e.hp - e.shield - 10 * expected) < 1e-7);
  }
});
test('signatures alternate with non-repeating patterns; fury unlocks three attacks and speeds up the cadence', () => {
  function simulate(fury: boolean) {
    const b = fight(),
      moves: string[] = [],
      calls: number[] = [];
    if (fury) b.health(49, 100);
    for (let i = 0; i < 24000; i++)
      b.advanceFight(
        0.025,
        (p) => {
          moves.push(p);
          return 3;
        },
        () => calls.push(b.fightTime),
      );
    assert.ok(moves.length > 100);
    for (let i = 0; i < moves.length; i++) {
      assert.equal(moves[i] === 'signature', i % 2 === 1);
      if (i >= 2 && i % 2 === 0) assert.notEqual(moves[i], moves[i - 2]);
    }
    for (let i = 0; i < calls.length; i++) {
      const interval = calls[i] - (calls[i - 1] ?? 0);
      assert.ok(interval >= 15.97 && interval <= 22.03, String(interval));
    }
    assert.ok(calls.length >= 27);
    return moves;
  }
  const calm = simulate(false),
    fury = simulate(true);
  assert.deepEqual(new Set(calm), new Set(['signature', 'slams', 'ring', 'charge', 'volley', 'wave']));
  assert.deepEqual(new Set(fury), new Set([...calm, 'spiral', 'meteor', 'pools']));
  assert.ok(Math.abs(fury.length / calm.length - 1.35) < 0.03);
});
test('a called escort batch lives in the world, deals damage and belongs to the guarding creature', () => {
  const w = world();
  w.wakeBoss(player);
  w.tick(2.6, player);
  w.tick(22.1, player);
  const escorts = w.targets.filter((e) => e.parentId === w.guardian!.id);
  assert.equal(escorts.length, 3);
  assert.equal(escorts.filter((e) => e.elite).length, 1);
  assert.ok(escorts.every((e) => catalog.some((c: { no: number }) => c.no === e.no) && e.damage > 0));
});
test('victory requires a dead guardian and portal entry; trainer defeat can end any unfinished run', () => {
  const w = world();
  assert.equal(w.boss.enterPortal(), false);
  w.wakeBoss(player);
  w.tick(2.61, player);
  assert.equal(w.boss.enterPortal(), false);
  w.hit(w.guardian!.id, Infinity, player);
  assert.equal(w.boss.state, 'portal');
  assert.equal(w.wakeBoss(player), false);
  assert.equal(w.boss.enterPortal(), true);
  assert.equal(w.boss.lose(), false);
  assert.equal(w.boss.enterPortal(), false);
  for (const from of ['exploring', 'intro', 'fight', 'portal']) {
    const w = world();
    if (from !== 'exploring') w.wakeBoss(player);
    if (from === 'fight' || from === 'portal') w.tick(2.6, player);
    if (from === 'portal') w.hit(w.guardian!.id, Infinity, player);
    assert.equal(w.boss.lose(), true);
    assert.equal(w.boss.enterPortal(), false);
    assert.equal(w.boss.state, 'defeat');
  }
});

test('a lethal reflected projectile clears shots already advanced in that same physics step', () => {
  const w = world({
    onAttack: (source, _damage, mode) => {
      if (mode === 'projectile') w.hit(source.id, Infinity, player, 0);
    },
  });
  w.wakeBoss(player);
  w.tick(2.6, player);
  const e = w.guardian!;
  const shot = {
    x: 6,
    y: 0.8,
    z: 6,
    id: 1,
    source: e,
    owner: e.id,
    element: e.element,
    radius: 0.6,
    damage: 10,
    life: 4,
    vx: 0,
    vy: 0,
    vz: 1,
  };
  w.projectiles.push(shot, { ...shot, id: 2, x: 0, z: 0 });
  w.tick(0.01, player);
  assert.equal(w.boss.state, 'portal');
  assert.deepEqual(w.projectiles, []);
});
