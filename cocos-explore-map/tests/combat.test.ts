import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Combat,
  type CombatTarget,
  type CombatEvent,
  type CombatHit,
  type CombatSink,
} from '../assets/scripts/core/Combat';
import { resolveSkill } from '../assets/scripts/core/VfxMap';
import { Inventory } from '../assets/scripts/core/Inventory';
import { Pc } from '../assets/scripts/core/Pc';
import { readFileSync } from 'node:fs';

const map = JSON.parse(
  readFileSync(new URL('../assets/bundles/companions/vfx-map.json', import.meta.url), 'utf8'),
);
const origin = { x: 0, y: 0, z: 0 };
function target(id: number, x: number, z = 0, y = 0): CombatTarget {
  return { id, x, y, z, radius: 0.2, element: '一般' };
}
function arena(no: number, bag = new Inventory([]), seed = 1, levelMultiplier = 1) {
  const skill = resolveSkill(map, no),
    combat = new Combat(skill, bag, new Pc(seed), levelMultiplier);
  const events: CombatEvent[] = [],
    hits: { id: number; damage: number; info: CombatHit }[] = [],
    pulls: number[] = [];
  const sink: CombatSink = {
    event: (e) => events.push(e),
    hit: (id, damage, info) => hits.push({ id, damage, info }),
    pull: (id) => pulls.push(id),
  };
  function step(dt: number, targets: CombatTarget[]) {
    combat.step(dt, origin, targets, sink);
  }
  return { combat, step, hits, events, bag, skill, pulls, sink };
}
function close(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-7, `${actual} ≠ ${expected}`);
}

test('changing companion retains earned upgrades and cancels casts from the previous skill', () => {
  const a = arena(187);
  assert.ok(a.combat.upgrade(a.combat.draft()[0]));
  a.step(.42, [target(1, 8)]);
  assert.ok(a.combat.projectiles.active.length > 0);
  a.combat.equip(resolveSkill(map, 174));
  assert.equal(a.combat.projectiles.active.length, 0);
  assert.equal(a.combat.level, 2);
  a.events.length = 0;
  a.step(.5, [target(1, 4)]);
  assert.ok(a.events.some(e => e.kind === 'cast' && e.skill.no === 174));
});

test('initial .4 s delay, range by archetype, and nearest live target independent of input order', () => {
  const ranges = [
    [129, 6.3],
    [130, 3.2],
    [132, 6.5],
    [141, 14],
    [137, 13],
    [171, 15],
    [182, 14],
    [187, 16],
    [210, 14],
    [225, 14],
    [238, 20],
  ];
  for (const [no, range] of ranges) {
    const a = arena(no),
      far = target(20, range + 0.3),
      near = target(13, range - 0.25),
      dead = { ...target(2, 0.1), alive: false };
    a.step(0.5, [far, dead]);
    assert.equal(a.events.filter((e) => e.kind === 'cast').length, 0, `out of range ${no}`);
    const nearer = target(12, range - 1);
    a.step(0.3, [far, dead, near, nearer]);
    assert.equal(a.events.find((e) => e.kind === 'cast')?.targetId, 12, `nearest ${no}`);
  }
  const a = arena(129);
  a.step(0.39, [target(1, 2)]);
  assert.equal(a.hits.length, 0);
  a.step(0.02, [target(1, 2)]);
  assert.equal(a.hits.length, 1);
});

test('M05 attack speed and level modifiers respect the original .12 s cooldown floor', () => {
  const bag = new Inventory([]);
  bag.bless({
    id: 'speed',
    name: '',
    description: '',
    rarity: 0,
    icon: { shape: '', color: '' },
    mods: [{ stat: 'attackSpeed', mul: 100 }],
  });
  const a = arena(129, bag),
    b = arena(129);
  a.step(0.66, [target(1, 2)]);
  b.step(0.66, [target(1, 2)]);
  assert.equal(a.events.filter((e) => e.kind === 'cast').length, 3);
  assert.equal(b.events.filter((e) => e.kind === 'cast').length, 1);
  close(a.combat.cooldownPeriod, 0.12);
  close(b.combat.cooldownPeriod, 0.95);
});

test('strike hits a forward-offset arc circle, dash hits a corridor, and spin checks the complete circle', () => {
  const a = arena(129),
    enemies = [target(1, 1), target(2, 3, 0.8), target(3, -2), target(4, 3, 3.1)];
  a.step(0.41, enemies);
  assert.deepEqual(a.hits.map((h) => h.id).sort(), [1, 2]);
  const b = arena(249);
  b.step(0.41, [target(1, 1), target(2, 10, 1.8), target(3, 10, 2.2), target(4, -2), target(5, 14)]);
  assert.deepEqual(b.hits.map((h) => h.id).sort(), [1, 2]);
  assert.equal(b.events.find((e) => e.kind === 'dash')?.to.x, 13);
  const c = arena(130);
  c.step(0.41, [target(1, 1), target(2, -3.1), target(3, 0, 3.5)]);
  assert.deepEqual(c.hits.map((h) => h.id).sort(), [1, 2]);
});

test('lightning walks to the nearest unvisited enemy, for four distinct contacts with .9 falloff', () => {
  const a = arena(182);
  const foes = [5, 4, 3, 2, 1].map((i) => target(i, 2 + (i - 1) * 7));
  a.step(0.41, foes);
  assert.deepEqual(
    a.hits.map((h) => h.id),
    [1, 2, 3, 4],
  );
  const values = a.hits.map((h) => h.damage / (h.info.critical ? 1.75 : 1));
  close(values[0], 13 * 1.3 * 1.25);
  close(values[1] / values[0], 0.9);
  close(values[3] / values[0], 0.729);
  assert.deepEqual(
    a.events.filter((e) => e.kind === 'link').map((e) => [e.from.x, e.to.x]),
    [
      [0, 2],
      [2, 9],
      [9, 16],
      [16, 23],
    ],
  );
});

test('continuous beams repeatedly hit only the forward 14 m slab, then expire', () => {
  const a = arena(171),
    foes = [target(1, 1), target(2, 12, 1.1), target(3, 12, 1.5), target(4, -2), target(5, 15)];
  a.step(0.91, foes);
  const n = a.hits.filter((h) => h.id === 1).length;
  assert.equal(n, 5, `${n} beam ticks`);
  assert.equal(a.hits.filter((h) => h.id === 2).length, n);
  assert.ok(a.hits.every((h) => h.id === 1 || h.id === 2));
  a.step(0.6, foes);
  assert.equal(a.hits.length, 2 * n);
});

test('a warned smite damages the actual occupants after .22 s rather than the original target', () => {
  const a = arena(141),
    foe = target(1, 5);
  a.step(0.405, [foe]);
  assert.ok(a.events.some((e) => e.kind === 'warn'));
  assert.equal(a.hits.length, 0);
  foe.x = 10;
  const incoming = target(2, 5.2);
  a.step(0.18, [foe, incoming]);
  assert.equal(a.hits.length, 0);
  a.step(0.07, [foe, incoming]);
  assert.deepEqual(
    a.hits.map((h) => h.id),
    [2],
  );
  assert.ok(a.events.some((e) => e.kind === 'impact'));
  const steel = arena(132);
  steel.step(0.405, [target(3, 3)]);
  assert.ok(steel.events.some((e) => e.kind === 'warn'));
  assert.equal(steel.hits.length, 0);
  steel.step(0.24, [target(3, 3)]);
  assert.deepEqual(
    steel.hits.map((h) => h.id),
    [3],
  );
});

test('bolts travel, respect target height and walls, and can hit a target that was behind the initial one', () => {
  const a = arena(187),
    first = target(1, 8),
    second = target(2, 11);
  a.step(0.41, [first, second]);
  assert.equal(a.combat.projectiles.active.length, 1);
  assert.equal(a.hits.length, 0);
  first.y = 5;
  a.step(0.55, [first, second]);
  assert.deepEqual(
    a.hits.map((h) => h.id),
    [2],
  );
  assert.equal(a.combat.projectiles.active.length, 0);
  const b = arena(187);
  b.sink.blocked = (x) => x >= 3;
  b.step(0.9, [target(3, 8)]);
  assert.equal(b.hits.length, 0);
  assert.equal(b.combat.projectiles.active.length, 0);
});

test('swept piercing and rebounds hit distinct bodies once, independent of array order', () => {
  const a = arena(187);
  const shot = {
    skill: a.skill,
    from: { x: 0, y: 0.9, z: 0 },
    dx: 1,
    dy: 0,
    dz: 0,
    speed: 80,
    life: 0.4,
    radius: 0.3,
    damage: 10,
    pierce: 1,
  };
  a.combat.projectiles.fire(shot);
  a.step(0.16, [target(3, 9), target(2, 5.5), target(1, 5)]);
  assert.deepEqual(
    a.hits.map((h) => h.id),
    [1, 2],
  );
  const b = arena(194),
    corner = [target(1, 3), target(2, 3, 2), target(3, 3, 20)];
  b.step(0.8, corner);
  assert.deepEqual(
    b.hits.map((h) => h.id),
    [1, 2],
  );
  assert.equal(b.combat.projectiles.active.length, 0);
});

test('homing stars reacquire a moving target after their original target dies', () => {
  const a = arena(238),
    initial = target(1, 6);
  a.step(0.405, [initial]);
  assert.equal(a.combat.projectiles.active.length, 2);
  initial.alive = false;
  const replacement = target(2, 4, 5);
  a.step(0.12, [initial, replacement]);
  replacement.x += 0.5;
  assert.ok(a.combat.projectiles.active.some((p) => p.vz > 0));
  a.step(0.9, [initial, replacement]);
  assert.ok(a.hits.some((h) => h.id === 2));
  assert.ok(!a.hits.some((h) => h.id === 1));
});

test('the travelling wave spans lateral lanes and the vortex pulls then explodes across its footprint', () => {
  const wave = arena(210),
    direct = target(1, 2),
    edge = target(2, 6, 2.5),
    far = target(3, 6, 5);
  wave.step(1, [direct, edge, far]);
  assert.ok(wave.hits.some((h) => h.id === 2));
  assert.ok(!wave.hits.some((h) => h.id === 3));
  const vortex = arena(225),
    core = target(1, 4),
    fringe = target(2, 4, 3);
  vortex.step(1.1, [core, fringe]);
  assert.ok(vortex.pulls.includes(2));
  assert.ok(vortex.hits.some((h) => h.id === 2));
  assert.ok(vortex.events.some((e) => e.kind === 'burst' && e.radius === 5));
  const timeout = arena(225);
  timeout.step(0.405, [target(1, 8)]);
  timeout.step(2.3, []);
  assert.equal(timeout.combat.projectiles.active.length, 0);
  assert.ok(timeout.events.some((e) => e.kind === 'burst'));
});

test('all 3000 active projectile slots are bounded and reused without stale hit history', () => {
  const a = arena(187),
    shot = {
      skill: a.skill,
      from: { x: 0, y: 0.9, z: 0 },
      dx: 1,
      dy: 0,
      dz: 0,
      speed: 20,
      life: 0.02,
      radius: 0.3,
      damage: 1,
    };
  for (let i = 0; i < 3000; i++) assert.ok(a.combat.projectiles.fire(shot));
  assert.equal(a.combat.projectiles.fire(shot), null);
  const used = new Set(a.combat.projectiles.active);
  a.step(0.04, []);
  assert.equal(a.combat.projectiles.active.length, 0);
  const p = a.combat.projectiles.fire({ ...shot, life: 0.2 });
  assert.ok(p && used.has(p));
  a.step(0.13, [target(1, 2)]);
  assert.deepEqual(
    a.hits.map((h) => h.id),
    [1],
  );
  a.combat.projectiles.fire({ ...shot, life: 0.2 });
  a.step(0.13, [target(1, 2)]);
  assert.equal(a.hits.length, 2);
});

test('XP rolls over multiple levels, each three-way draft applies one real, archetype-relevant improvement', () => {
  const bag = new Inventory([]);
  assert.equal(bag.xpNext, 15);
  bag.addXp(15 + 22 + 32 + 1);
  assert.equal(bag.level, 4);
  assert.equal(bag.xp, 1);
  assert.equal(bag.xpNext, 42);
  const a = arena(187, bag),
    keys = new Set<string>();
  for (let i = 0; i < 20; i++) {
    const choices = a.combat.draft();
    assert.equal(new Set(choices.map((c) => c.key)).size, 3);
    assert.deepEqual(a.combat.draft(), choices);
    for (const c of choices) keys.add(c.key);
    const upgrade = choices.find((c) => c.key === 'cooldown') ?? choices[0];
    const old = a.combat.cooldownPeriod;
    assert.equal(a.combat.upgrade(upgrade), true);
    assert.equal(a.combat.upgrade(upgrade), false);
    if (upgrade.key === 'cooldown') close(a.combat.cooldownPeriod, Math.max(0.12, old * 0.92));
  }
  assert.deepEqual(
    [...keys].sort(),
    ['damage', 'cooldown', 'count', 'speed', 'pierce', 'crit', 'bounce'].sort(),
  );
  const fresh = arena(187, bag);
  a.step(0.85, [target(1, 3)]);
  fresh.step(0.85, [target(1, 3)]);
  assert.ok(a.hits[0].damage > fresh.hits[0].damage);
});

test('dense projectile volleys preserve all live shots while sampling their cosmetic trails across frames', () => {
  const a = arena(187),
    shot = {
      skill: a.skill,
      from: { x: 0, y: 0.9, z: 0 },
      dx: 1,
      dy: 0,
      dz: 0,
      speed: 5,
      life: 1,
      radius: 0.3,
      damage: 1,
    };
  for (let i = 0; i < 3000; i++) a.combat.projectiles.fire(shot);
  const frames: number[] = [];
  for (let i = 0; i < 12; i++) {
    const before = a.events.length;
    a.step(1 / 60, []);
    frames.push(a.events.slice(before).filter((e) => e.kind === 'trail').length);
  }
  assert.equal(a.combat.projectiles.active.length, 3000);
  assert.ok(
    frames.every((n) => n < 50),
    `render bursts per frame: ${frames}`,
  );
  assert.ok(frames.filter((n) => n > 0).length >= 8, `trails were synchronized: ${frames}`);
});

test('a fast shot stops at cover between frames but damages a body in front of that cover first', () => {
  const setup = () => {
    const a = arena(187);
    a.sink.blocked = (x) => x >= 2 && x <= 2.5;
    a.combat.projectiles.fire({
      skill: a.skill,
      from: { x: 0, y: 0.9, z: 0 },
      dx: 1,
      dy: 0,
      dz: 0,
      speed: 240,
      life: 0.4,
      radius: 0.1,
      damage: 2,
    });
    return a;
  };
  const a = setup();
  a.step(1 / 60, [target(2, 3)]);
  assert.equal(a.hits.length, 0);
  assert.equal(a.combat.projectiles.active.length, 0);
  const b = setup();
  b.step(1 / 60, [target(1, 1), target(2, 3)]);
  assert.deepEqual(
    b.hits.map((h) => h.id),
    [1],
  );
});

test('a recycled projectile slot receives a new ID and leaves previously emitted geometry intact', () => {
  const a = arena(187),
    shot = {
      skill: a.skill,
      from: { x: 0, y: 0.9, z: 0 },
      dx: 1,
      dy: 0,
      dz: 0,
      speed: 60,
      life: 0.35,
      radius: 0.1,
      damage: 1,
    };
  const initial = a.combat.projectiles.fire(shot)!,
    firstId = initial.id;
  a.step(0.06, [target(1, 2)]);
  const impact = a.events.find((e) => e.kind === 'impact')!;
  const firstSpot = { ...impact.from };
  const second = a.combat.projectiles.fire({ ...shot, from: { x: 8, y: 0.9, z: 0 } })!;
  a.step(0.05, []);
  assert.equal(initial, second);
  assert.notEqual(second.id, firstId);
  assert.deepEqual(impact.from, firstSpot);
});

test('F08 server level multiplier scales actual companion hits and preserves forest upgrade level', () => {
  const standard = arena(129);
  const trained = arena(129, new Inventory([]), 1, 1.75);
  for (const a of [standard, trained]) a.step(.41, [target(1, 2)]);
  assert.equal(trained.hits.length, 1);
  assert.equal(standard.hits.length, 1);
  assert.ok(Math.abs(trained.hits[0].damage - standard.hits[0].damage * 1.75) <= 1);
  assert.equal(trained.combat.level, standard.combat.level);
  assert.equal(trained.combat.cooldownPeriod, standard.combat.cooldownPeriod);
});
