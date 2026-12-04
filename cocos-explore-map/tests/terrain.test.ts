import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
function readMap() {
  const file = path.join(root, 'assets/resources/maps/forest_1234_third.json');
  assert.ok(fs.existsSync(file), '缺少种子 1234 的截取地图');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

test('the 192 m crop at spawn contains the three routes and three complete ponds', () => {
  const map = readMap();
  assert.equal(map.seed, 1234);
  assert.deepEqual(map.crop.center, [0, 0]);
  assert.deepEqual(map.crop.shift, [0, 0]);
  assert.equal(2 * map.crop.walkLim, 192);
  assert.ok(Math.abs((map.crop.walkLim / map.source.walkLim) ** 2 - 0.334) <= 0.01);
  assert.deepEqual(map.routes.nodes.map((n: {id: string}) => n.id), ['camp', 'flowers', 'lookout']);
  assert.deepEqual(map.routes.paths.map((line: unknown[]) => line.length), [14, 16, 15]);
  for (const [x, z] of map.routes.paths.flat()) assert.ok(Math.max(Math.abs(x), Math.abs(z)) <= 96);
  assert.equal(map.ponds.filter((p: {x: number; z: number; r: number}) =>
    Math.max(Math.abs(p.x), Math.abs(p.z)) + 1.3 * p.r <= 96).length, 3);
  const mask = Buffer.from(map.grid.pathMask, 'base64');
  assert.equal(mask.length, (map.grid.res + 1) ** 2);
  assert.equal(mask.filter(v => v > 0).length, 233);
  assert.deepEqual([...new Set(mask)].sort((a, b) => a - b), [0, 148, 235]);
});

test('the ridge maps noise monotonically to 18–26 m, with the original smoothstep transition', async () => {
  const { wallLift } = await import('../assets/scripts/core/TerrainData');
  assert.deepEqual([-0.9, -0.4, 0.1, 0.6].map(n => wallLift(109, n, -0.9, 0.6)),
    [18, 18 + 8 / 3, 18 + 16 / 3, 26]);
  assert.equal(wallLift(94, 0.6, -0.9, 0.6), 0);
  assert.equal(wallLift(101, 0.6, -0.9, 0.6), 13);
  assert.equal(wallLift(108, 1, -0.9, 0.6), 26);
  assert.equal(wallLift(108, -1, -0.9, 0.6), 18);
});

test('serialized ridge vertices preserve the measured seed relief at the low, middle and high points', () => {
  const { grid } = readMap();
  const data = Buffer.from(grid.heights, 'base64');
  // Original ground readings from the corresponding seed-1234 vertices.
  for (const [x, z, original, lift] of [
    [0, 196, 13.798685073852539, 18],
    [0, 92, 9.587431907653809, 20.771228],
    [55, 2, 9.106278419494629, 26],
  ]) {
    const actual = data.readFloatLE(4 * (z * (grid.res + 1) + x));
    assert.ok(Math.abs(actual - original - lift) < 3e-6);
  }
});

test('crop translation is the nearest feasible point and respects the 30 m cap', async () => {
  const { findCropCenter } = await import('../assets/scripts/core/TerrainData');
  const ponds = [{ x: 92, z: 0, r: 10 }, { x: 70, z: 5, r: 10 }];
  assert.deepEqual(findCropCenter([0, 0], [[0, 0]], ponds, 166), [9, 0]);
  assert.throws(() => findCropCenter([0, 0], [[130, 0]], ponds, 166));
});

test('the exported height field reaches the repaired plateau and all three route nodes', async () => {
  const map = readMap();
  const { decodeGrid, sampleHeight } = await import('../assets/scripts/core/TerrainData');
  const { terrainComponents, nearestVertex } = await import('../assets/scripts/core/TerrainConnectivity');
  const grid = decodeGrid(map.grid);
  assert.equal(grid.heights.length, 198 * 198);
  assert.ok(Math.abs(sampleHeight(grid, 0, 0) - map.spawn[1]) < 1e-5);
  const result = terrainComponents(grid, 96, [map.spawn[0], map.spawn[2]]);
  assert.equal(result.total, 29584);
  assert.equal(map.connectivity.reachableBefore, 28245);
  assert.equal(result.components[0].length, map.connectivity.reachableAfter);
  assert.ok(map.connectivity.reachableAfter > map.connectivity.reachableBefore);
  assert.equal(map.connectivity.ramps.length, 1);
  assert.equal(map.connectivity.ramps[0].plateauCells, 139);
  for (const point of [map.connectivity.ramps[0].from, map.connectivity.ramps[0].to,
    ...map.routes.nodes.map((n: {x: number; z: number}) => [n.x, n.z])]) {
    assert.equal(result.labels[nearestVertex(grid, point)], 1);
  }
  assert.ok(result.components.slice(1).every(c => c.length < 70));
});

test('every prop uses its instance height and every active collider shares the exported top', async () => {
  const map = readMap();
  const { decodeGrid, sampleHeight } = await import('../assets/scripts/core/TerrainData');
  const rules = JSON.parse(fs.readFileSync(path.join(root, 'tools/map-export/prop-heights.json'), 'utf8'));
  const grid = decodeGrid(map.grid);
  const atlas = JSON.parse(fs.readFileSync(path.join(root, 'assets/resources/textures/forest/atlas.json'), 'utf8'));
  assert.deepEqual(Object.keys(rules).sort(), Object.keys(atlas.sprites).sort());
  for (const p of map.props) {
    const ground = sampleHeight(grid, p.x, p.z);
    assert.equal(p.visualH, p.h);
    assert.equal(p.jumpable, !p.landmark && rules[p.kind].rule === 'height' && p.h < 1.8);
    const expected = p.jumpable ? p.h : (p.landmark ? 8 : 6);
    assert.ok(Math.abs(p.colliderTop - ground - expected) < 1e-5, p.kind);
  }
  assert.equal(map.colliders.length, map.props.filter((p: {colliderR: number}) => p.colliderR > 0).length);
  for (const c of map.colliders) {
    const p = map.props[c.propIndex];
    assert.deepEqual([c.x, c.z, c.r, c.h], [p.x, p.z, p.colliderR, p.colliderTop]);
  }
});
