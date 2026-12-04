import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeSite, nearestSite, populate } from '../assets/scripts/core/Interactables';
import { decodeGrid, sampleHeight } from '../assets/scripts/core/TerrainData';
import { Collision } from '../assets/scripts/core/Collision';
import { PlayerMotor } from '../assets/scripts/core/PlayerMotor';

const read = (name: string) => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const map = read('../assets/resources/maps/forest_1234_third.json');
const grid = decodeGrid(map.grid);
const roster = read('../assets/bundles/companions/catalog.json').companions.map((c) => c.no);

test('seed 1234 reproduces the cropped forest counts, altar cycle and clearings', () => {
  const sites = populate(map, grid, roster);
  assert.deepEqual(sites, populate(map, grid, roster));
  const counts = Object.create(null);
  for (const s of sites) {
    counts[s.kind] = (counts[s.kind] ?? 0) + 1;
    assert.ok(Math.abs(s.x) < 92 && Math.abs(s.z) < 92);
    for (const c of map.colliders) assert.ok(Math.hypot(c.x - s.x, c.z - s.z) >= c.r + s.r + 0.6 - 1e-6);
    if (s.kind === 'cage') assert.ok(roster.includes(s.species));
  }
  const { shroom, ...regular } = counts;
  assert.deepEqual(regular, {
    boss: 1,
    altar: 10,
    greed: 1,
    challenge: 2,
    cursed: 1,
    freechest: 4,
    cursedchest: 4,
    cage: 2,
    berry: 4,
    chest: 26,
    rock: 11,
  });
  assert.ok(shroom > 0);
  assert.deepEqual(
    sites.filter((s) => s.kind === 'altar').map((s) => s.tier),
    [0, 1, 2, 3, 0, 1, 2, 3, 0, 1],
  );
  const boss = sites.find((s) => s.kind === 'boss')!;
  assert.ok(Math.hypot(boss.x, boss.z) >= 98 * 0.55 && Math.hypot(boss.x, boss.z) <= 98 * 0.97);
  for (const [i, s] of sites.entries())
    for (const other of sites.slice(i + 1)) {
      assert.ok(Math.hypot(s.x - other.x, s.z - other.z) >= s.r + other.r + 1.2 - 1e-6);
      if (s.kind === 'shroom' && other.kind === 'shroom')
        assert.ok(Math.hypot(s.x - other.x, s.z - other.z) >= 45);
    }
  for (const s of sites.filter((p) => p.kind === 'shroom')) {
    assert.ok(s.landing && s.landing.y > s.y + 3);
    assert.equal(s.landing.y, sampleHeight(grid, s.landing.x, s.landing.z));
  }
});

test('the closest unused E interaction includes the .8 m edge and excludes automatic pads', () => {
  const chest = makeSite(1, 'chest', 0, 0, 0);
  const pad = makeSite(2, 'shroom', 3, 0, 0);
  assert.equal(nearestSite([chest, pad], 3.4, 0), chest);
  assert.equal(nearestSite([chest, pad], 3.401, 0), undefined);
  chest.used = true;
  assert.equal(nearestSite([chest, pad], 0, 0), undefined);
});

test('a mushroom launches grounded feet along the native .85 s arc and lands on the shelf', () => {
  const p = new PlayerMotor(new Collision((x) => (x >= 6 ? 4.6 : 0), [], [], 96), 0, 0);
  assert.equal(p.launch({ x: 7, y: 4.6, z: 0 }), true);
  assert.equal(p.launch({ x: 20, y: 0, z: 0 }), false);
  p.update(0.425, { x: 0, z: -1, jump: true });
  assert.ok(Math.abs(p.x - 3.5) < 1e-6 && Math.abs(p.y - 7.8) < 1e-6);
  assert.equal(p.grounded, false);
  p.update(0.45, { x: 0, z: 0 });
  assert.ok(Math.abs(p.x - 7) < 1e-6 && Math.abs(p.y - 4.6) < 1e-6);
  assert.equal(p.grounded, true);
});
