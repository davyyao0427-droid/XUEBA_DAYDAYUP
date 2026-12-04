import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Pc } from '../assets/scripts/core/Pc';

import * as port from '../assets/scripts/core/SpawnDirector';
const roster = JSON.parse(
  readFileSync(new URL('../assets/bundles/companions/catalog.json', import.meta.url), 'utf8'),
).companions;
function director(seed = 1234) {
  return new port.SpawnDirector(roster, seed);
}
const stayFull = () => 1400;
const refuse = () => false;
const quiet = () => {};

test('stage-one budget measures elapsed seconds, caps the population and limits banked credits', () => {
  const d = director();
  assert.equal(d.target, 10);
  assert.equal(d.credits, 0);
  assert.equal(d.rate, 0.7);
  d.setTime(59);
  d.advance(1, () => 0, refuse, quiet);
  assert.equal(d.target, 54);
  assert.equal(d.rate, 2.04);
  assert.equal(d.credits, 2.04);
  d.setTime(300);
  d.advance(0, () => 0, refuse, quiet);
  assert.equal(d.target, 318);
  d.setTime(580);
  d.advance(20, () => 0, refuse, quiet);
  assert.equal(d.target, 850);
  assert.ok(Math.abs(d.credits - (2 * d.rate + 10)) < 1e-9);
  d.setTime(1000);
  d.advance(0.5, stayFull, refuse, quiet);
  assert.equal(d.target, 1400);
  assert.equal(d.credits, 10);
});

test('weighted cards consume their BST price only for successful spawns and never overshoot the target', () => {
  const d = director();
  let count = 9;
  const paid: number[] = [];
  for (let i = 0; i < 360; i++)
    d.advance(
      1 / 60,
      () => count,
      (card) => {
        count++;
        paid.push(card.cost);
        return true;
      },
      quiet,
    );
  assert.ok(count > 9);
  assert.ok(count <= d.target);
  assert.ok(paid.every((cost) => cost > 1));
  const income =
    Array.from({ length: 360 }, (_, i) => 0.7 + 0.014 * ((i + 1) / 60) + 0.5 * ((i + 1) / 3600) ** 1.75).reduce(
      (a, b) => a + b,
      0,
    ) / 60;
  assert.ok(Math.abs(income - d.credits - paid.reduce((a, b) => a + b, 0)) < 1e-8);
  const baseline = director(),
    boosted = director();
  baseline.advance(1, () => 0, refuse, quiet);
  boosted.advance(1, () => 0, refuse, quiet, { difficulty: 1.2, enemyAmount: 1.15 });
  assert.ok(Math.abs(boosted.credits / baseline.credits - 1.38) < 1e-9);
});

test('three seeded cards lead to affordable early species and stronger individuals in each of the five pools', () => {
  const d = director(),
    same = director(),
    other = director(44);
  assert.equal(d.cards.length, 3);
  assert.deepEqual(d.cards, same.cards);
  assert.notDeepEqual(
    d.cards.map((c) => c.no),
    other.cards.map((c) => c.no),
  );
  assert.equal(new Set(d.cards.map((c) => c.no)).size, 3);
  assert.deepEqual(
    d.cards.map((c) => c.weight),
    [1.4 * 0.85 * 0.85, 1.4 * 0.85, 1.4],
  );
  const early = d.unlocked(0),
    middle = d.unlocked(120),
    full = d.unlocked(240);
  assert.equal(full.length, 96);
  for (const element of ['钢', '土', '雷', '水', '一般']) {
    const power = (set: typeof early) =>
      Math.max(...set.filter((p) => p.attribute === element).map((p) => p.bst));
    assert.ok(power(early) < power(middle));
    assert.ok(power(middle) < power(full));
  }
  for (const card of d.cards) {
    assert.ok(early.some((p) => p.no === card.no));
    assert.equal(card.cost, 1 + d.profile(card.no)!.bst / 220);
  }
  d.setTime(310);
  d.advance(0, stayFull, refuse, quiet);
  assert.ok(d.cards.length >= 7);
  assert.ok(d.cards.some((c) => d.profile(c.no)!.unlockAt >= 120));
});

test('stage calendar dispatches clear milestones and a bounded random encounter once across repeated clock seeks', () => {
  const d = director(),
    fired: { kind: string; time: number }[] = [];
  const receive = (kind: string, time: number) => fired.push({ kind, time });
  d.setTime(148);
  d.advance(1, stayFull, refuse, receive);
  assert.ok(!fired.some((e) => e.kind === 'alpha'));
  d.advance(1, stayFull, refuse, receive);
  assert.deepEqual(
    fired.filter((e) => e.kind === 'alpha'),
    [{ kind: 'alpha', time: 150 }],
  );
  d.setTime(600);
  d.advance(0, stayFull, refuse, receive);
  const times = (kind: string) => fired.filter((e) => e.kind === kind).map((e) => e.time);
  assert.deepEqual(times('alpha'), [150, 330, 480]);
  assert.deepEqual(times('totem'), [255, 420]);
  assert.deepEqual(times('summoner'), [360]);
  assert.deepEqual(times('elitewave'), [330, 450]);
  assert.deepEqual(
    fired.filter((e) => e.kind === 'swarm' || e.kind === 'stampede').map((e) => e.time),
    [235, 390, 520],
  );
  assert.equal(times('event').length, 1);
  assert.ok(times('event')[0] >= 170 && times('event')[0] <= 300);
  const draws = times('card');
  assert.equal(draws[0], 60);
  for (let i = 1; i < draws.length; i++)
    assert.ok(draws[i] - draws[i - 1] >= 48 && draws[i] - draws[i - 1] <= 72);
  const total = fired.length;
  d.setTime(100);
  d.advance(0, stayFull, refuse, receive);
  d.setTime(600);
  d.advance(0, stayFull, refuse, receive);
  assert.equal(fired.length, total);
});

test('spawn rings sample walkable ground, reject occupied ground and respect the playable rim', () => {
  const land = new port.EnemyTerrain({
    height: (x: number, z: number) => (x > 6 && x < 40 && z > 6 && z < 40 ? z * 3 : 0),
    limit: 96,
    colliders: [{ x: -20, z: 0, r: 10, h: 7 }],
    ponds: [],
  });
  const random = new Pc(19);
  for (const origin of [
    { x: 0, z: 0 },
    { x: 93, z: 94 },
    { x: -95, z: 0 },
  ]) {
    for (let i = 0; i < 20; i++) {
      const p = land.ring(origin, random, 24, 36, 0.7);
      assert.ok(p);
      const d = Math.hypot(p.x - origin.x, p.z - origin.z);
      assert.ok(d >= 24 && d <= 36);
      assert.ok(Math.max(Math.abs(p.x), Math.abs(p.z)) <= 96);
      assert.ok(Math.hypot(p.x + 20, p.z) >= 10.7);
      assert.ok(p.x <= 6 || p.x >= 40 || p.z <= 6 || p.z >= 40);
    }
  }
  assert.equal(
    new port.EnemyTerrain({ height: () => 0, limit: 96, colliders: [{ x: 0, z: 0, r: 96, h: 4 }] }).ring(
      { x: 0, z: 0 },
      random,
      24,
      36,
      1,
    ),
    undefined,
  );
});
