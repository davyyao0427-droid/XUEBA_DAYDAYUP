import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Collision } from '../assets/scripts/core/Collision';
import { PlayerMotor, type MotorInput } from '../assets/scripts/core/PlayerMotor';
import { cameraMove, dirRow } from '../assets/scripts/core/Direction';

const east: MotorInput = { x: 1, z: 0 };
const still: MotorInput = { x: 0, z: 0 };
const flat = () => 0;
function actor(height = (_x: number, _z: number) => 0, obstacles: { x: number; z: number; r: number; h: number }[] = []) {
  return new PlayerMotor(new Collision(height, [], obstacles, 96), 0, 0);
}
function advance(p: PlayerMotor, frames: number, input: MotorInput = still) {
  for (let i = 0; i < frames; i++) p.update(1 / 60, input);
}
function near(actual: number, expected: number, tolerance = 1e-6) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} should be within ${tolerance} of ${expected}`);
}

test('combat knockback slides away from the hit and respects the cliff probe', () => {
  const p = actor(x => x >= 0.8 ? 4.6 : 0);
  p.knockAway({ x: -1, z: 0 }, 9);
  advance(p, 60);
  assert.ok(p.x > 0.2 && p.x < 0.8);
  near(p.z, 0);
  p.teleport(0, 0);
  advance(p, 5);
  near(p.x, 0);
});

test('camera-relative input and all eight atlas rows turn with the camera', () => {
  for (let yaw of [0, Math.PI / 2, -2.3]) {
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4;
      const movement = cameraMove(Math.sin(angle), -Math.cos(angle), yaw);
      near(movement.x, Math.sin(angle + yaw));
      near(movement.z, Math.cos(angle + yaw));
      assert.equal(dirRow(movement.x, movement.z, yaw), i);
    }
  }
});

test('walks 6 m or runs 9.6 m in one second, also on diagonals', () => {
  const p = actor();
  advance(p, 60, east);
  near(p.x, 6);
  advance(p, 60, { x: 1, z: 1, run: true });
  near(Math.hypot(p.x - 6, p.z), 9.6);
});

test('the forward radius probe stops a 4.6 m cliff while the other axis slides', () => {
  const p = actor(x => x >= 2 ? 4.6 : 0);
  advance(p, 60, { x: 1, z: 1 });
  assert.ok(p.x <= 1.6 && p.x > 1.4);
  assert.ok(p.z > 4);
  advance(p, 1, { ...east, jump: true });
  advance(p, 65, east);
  assert.ok(p.x <= 1.6);
  near(p.y, 0);
});

test('walks up a 0.6 m step and stays grounded on a descending ramp', () => {
  const p = actor(x => x >= 2 ? Math.max(-1, 0.6 - (x - 2) * 0.25) : 0);
  for (let i = 0; i < 100; i++) {
    p.update(1 / 60, east);
    assert.ok(p.grounded);
    near(p.y, p.x >= 2 ? Math.max(-1, 0.6 - (p.x - 2) * 0.25) : 0);
  }
  assert.ok(p.x > 9);
});

test('a 1.5 m ledge needs a jump, and the next drop exceeds ground snap', () => {
  const p = actor(x => x >= 2 && x < 6 ? 1.5 : 0);
  advance(p, 25, east);
  assert.ok(p.x < 2);
  advance(p, 1, { ...east, jump: true });
  advance(p, 34, east);
  assert.ok(p.x > 4 && p.grounded);
  near(p.y, 1.5);
  for (let i = 0; i < 30 && p.x < 6; i++) advance(p, 1, east);
  assert.ok(p.x >= 6);
  assert.ok(!p.grounded && p.y > 1);
});

test('jump apex is about 2 m, pressing again in the air cannot jump, and airborne steering works', () => {
  const p = actor();
  advance(p, 1, { ...east, jump: true });
  advance(p, 8, east);
  p.update(1 / 60, { x: 0, z: 1, jump: true });
  let apex = 0;
  for (let i = 0; i < 55; i++) {
    advance(p, 1, { x: 0, z: 1 });
    apex = Math.max(apex, p.y);
  }
  near(apex, 2, 0.06);
  assert.ok(p.z > 5 && p.grounded);
});

test('jump presses are buffered only within 0.1 s of landing', () => {
  for (const [pressAt, relaunch] of [[0.55, false], [0.68, true]] as const) {
    const p = actor();
    advance(p, 1, { ...still, jump: true });
    advance(p, Math.round(60 * pressAt) - 1);
    advance(p, 1, { ...still, jump: true });
    advance(p, Math.round(60 * (0.84 - pressAt)));
    assert.equal(!p.grounded, relaunch);
  }
});

test('radial colliders stop walking, allow jumping a rock or log, and still block a tree', () => {
  for (const top of [0.85, 1.45, 6]) {
    const p = actor(flat, [{ x: 2.4, z: 0, r: 0.46, h: top }]);
    advance(p, 30, east);
    near(p.x, 1.44);
    advance(p, 1, { ...east, jump: true });
    advance(p, 60, east);
    if (top < 2) assert.ok(p.x > 4);
    else near(p.x, 1.44);
  }
});

test('shallow and deep water share the rendered pond extent, depth, speed and jump rules', () => {
  for (const [depth, water, distance, foot] of [[0.3, 'shallow', 5.1, 0], [1, 'deep', 4.2, 0.5]] as const) {
    const world = new Collision(flat, [{ x: 0, z: 0, r: 10, level: depth }], [], 96);
    const p = new PlayerMotor(world, 0, 0);
    advance(p, 60, east);
    assert.equal(p.water, water);
    near(p.x, distance);
    near(p.y, foot);
    advance(p, 1, { ...still, jump: true });
    assert.equal(p.grounded, water === 'deep');
    assert.equal(world.surface(12, 0).water, water);
    assert.equal(world.surface(13.1, 0).water, 'dry');
  }
});

test('cropped world bounds hold on both axes even on a long frame', () => {
  const p = actor();
  p.teleport(95.8, -95.8);
  p.update(0.15, { x: 1, z: -1, run: true });
  assert.deepEqual([p.x, p.z], [96, -96]);
});

test('after three seconds in a trapped pocket the nearest open ring is used, while an ordinary wall has an exit', () => {
  const trapped = actor((x, z) => { const r = Math.hypot(x, z); return r >= 1 && r <= 2 ? 4.6 : 0; });
  advance(trapped, 180, east);
  assert.ok(trapped.x < 1 && trapped.z === 0);
  advance(trapped, 12, east);
  assert.ok(Math.hypot(trapped.x, trapped.z) >= 2.5);
  near(trapped.y, 0);
  const wall = actor(x => x >= 1 ? 4.6 : 0);
  advance(wall, 240, east);
  assert.ok(wall.x < 1 && wall.z === 0);
});

test('a buffered press uses the actual landing time even when the input window ends between frames', () => {
  for (const [pressAt, shouldJump] of [[0.637, true], [0.63, false]] as const) {
    const p = actor();
    p.update(pressAt, { ...still, jump: true }); // On flat ground this jump lands at 22/30 s.
    p.update(0.015, { ...still, jump: true });
    for (let i = 0; i < 7; i++) p.update(0.015, still);
    assert.equal(!p.grounded, shouldJump);
  }
});
