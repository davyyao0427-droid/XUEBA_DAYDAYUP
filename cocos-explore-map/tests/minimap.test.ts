import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CameraRig } from '../assets/scripts/core/CameraRig';
import { Collision } from '../assets/scripts/core/Collision';
import { MINIMAP } from '../assets/scripts/core/Constants';
import { cameraMove } from '../assets/scripts/core/Direction';
import { minimapHeading, minimapOffset, minimapTerrain } from '../assets/scripts/core/MinimapData';
import { decodeGrid, sampleHeight, type ForestMap } from '../assets/scripts/core/TerrainData';

function near(a: number, b: number) { assert.ok(Math.abs(a - b) < 1e-9, a + ' vs ' + b); }
const asset = (path: string) => new URL('../assets/resources/' + path, import.meta.url);

test('camera-up maps the actual camera look vector up and rightward movement right for every quadrant', () => {
  const player = { x: 13, y: 4, z: -25 }, rig = new CameraRig(player);
  for (const yaw of [0, .45, Math.PI / 2, -Math.PI / 2, Math.PI, -2.7, 8.2]) {
    rig.yaw = yaw;
    const { eye, look } = rig.update(player, 0, () => -50);
    const h = minimapHeading(yaw, false);
    const ahead = minimapOffset(look.x - eye.x, look.z - eye.z, h);
    near(ahead.x, 0);
    assert.ok(ahead.y > 0);
    const right = cameraMove(1, 0, yaw), side = minimapOffset(right.x, right.z, h);
    near(side.x, 1); near(side.y, 0); near(h.arrowDegrees, 0);
  }
});

test('north-up leaves the landmarks fixed and turns the centre arrow towards the camera forward vector', () => {
  const yaw = Math.PI / 2, h = minimapHeading(yaw, true);
  assert.deepEqual(minimapOffset(9, -11, h), { x: 9, y: 11 });
  near(h.degrees, 0);
  const arrow = h.arrowDegrees * Math.PI / 180, forward = cameraMove(0, 1, yaw);
  near(-Math.sin(arrow), forward.x); near(Math.cos(arrow), -forward.z);
  const turning = minimapOffset(0, -10, minimapHeading(yaw, false));
  near(turning.x, 10); near(turning.y, 0);
});

test('panning the rotated terrain puts static routes and independently positioned live markers together', () => {
  const h = minimapHeading(-1.3, false), scale = MINIMAP.radius / MINIMAP.range;
  const cameraCentre = { x: -22, z: 8 }, point = { x: 8, z: -19 };
  const pan = minimapOffset(-cameraCentre.x, -cameraCentre.z, h, scale);
  const angle = h.degrees * Math.PI / 180, lx = point.x * scale, ly = -point.z * scale;
  const p = minimapOffset(point.x - cameraCentre.x, point.z - cameraCentre.z, h, scale);
  near(pan.x + lx * Math.cos(angle) - ly * Math.sin(angle), p.x);
  near(pan.y + lx * Math.sin(angle) + ly * Math.cos(angle), p.y);
});

test('the cached map raster follows the exported trails and collision waterline including the raised rim', () => {
  const map: ForestMap = JSON.parse(readFileSync(asset('maps/forest_1234_third.json'), 'utf8'));
  const grid = decodeGrid(map.grid), stride = grid.res + 1, limit = map.crop.walkLim;
  const pixels = minimapTerrain(grid, map.ponds, limit);
  const ground = new Collision((x, z) => sampleHeight(grid, x, z), map.ponds, [], limit);
  let wet = 0, roads = 0;
  for (let row = 0; row < stride; row++) {
    for (let col = 0; col < stride; col++) {
      const x = grid.origin[0] + col * grid.cell, z = grid.origin[1] + row * grid.cell;
      const at = row * stride + col, p = at * 4;
      assert.equal(pixels[p + 3], 255);
      if (ground.surface(x, z).water !== 'dry') {
        assert.ok(pixels[p + 2] > pixels[p + 1] && pixels[p + 1] - pixels[p] > 30);
        wet++;
      } else if (grid.pathMask[at] > .9 * 255 && Math.max(Math.abs(x), Math.abs(z)) <= limit) {
        assert.ok(pixels[p] > pixels[p + 1] && pixels[p + 1] > pixels[p + 2]);
        roads++;
      }
    }
  }
  assert.ok(wet > 100 && roads > 20, 'water and trails are both visible at seed 1234');
  assert.equal(pixels.length, stride * stride * 4);
});

test('every site has a replaceable slot and its configured art resolves inside the permitted resources', () => {
  const { slots } = JSON.parse(readFileSync(asset('config/minimap-icons.json'), 'utf8'));
  const policy = JSON.parse(readFileSync(new URL('../tools/codex/ip-policy.json', import.meta.url), 'utf8'));
  const permitted = ['boss', 'cage', 'challenge', 'cursed', 'portal', 'rock', 'shroom'];
  const custom = ['chest', 'freechest', 'cursedchest', 'altar', 'greed', 'berry', 'pickup'];
  assert.deepEqual(Object.keys(slots).sort(), [...permitted, ...custom].sort());
  for (const path of Object.values(slots) as string[]) {
    if (!path) continue; // The built-in art also works in an empty slot.
    assert.ok(!policy.forbiddenAssetFiles.includes('assets/resources/' + path + '.png'));
    const png = readFileSync(asset(path + '.png'));
    assert.equal(png.subarray(1, 4).toString('ascii'), 'PNG');
    assert.ok(png.readUInt32BE(16) > 0 && png.readUInt32BE(20) > 0);
  }
});
