import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Collision } from '../assets/scripts/core/Collision';
import { FollowBrain } from '../assets/scripts/core/FollowBrain';
import { PlayerMotor } from '../assets/scripts/core/PlayerMotor';
import { Pc } from '../assets/scripts/core/Pc';

const field = () => new Collision(() => 0, [], [], 96);
const dist = (a: {x: number; z: number}, b: {x: number; z: number}) => Math.hypot(a.x - b.x, a.z - b.z);
const dt = 1 / 60;

test('Pc reproduces the seeded native sequence for deterministic idle trips', () => {
  const rng = new Pc(1234);
  assert.deepEqual([rng.next(), rng.next()].map(n => Math.round(n * 1e6)), [73295, 703412]);
});

test('slot zero is 2.6 m behind at +0.75 radians, and a sprint is caught within 3 s', () => {
  const world = field(), p = new PlayerMotor(world, 0, 0), pet = new FollowBrain(world, p, 1234);
  assert.ok(Math.abs(pet.x - 1.77226) < 0.001 && Math.abs(pet.z + 1.90239) < 0.001);
  for (let i = 0; i < 90; i++) {
    p.update(dt, { x: 0, z: -1, run: true });
    pet.update(dt, p);
  }
  assert.ok(pet.speed > 9 && dist(pet, p) < 7);
  for (let i = 0; i < 180; i++) {
    p.update(dt, { x: 0, z: 0 });
    pet.update(dt, p);
  }
  assert.equal(pet.mode, 'idle');
  assert.ok(dist(pet, p) >= 0.4 && dist(pet, p) <= 3);
});

test('a player warp beyond 28 m or a height gap over 10 m snaps the pet to its grounded slot', () => {
  for (const [newX, height] of [[45, 0], [5, 12]]) {
    const world = new Collision(x => x >= 4 ? height : 0, [], [], 96);
    const p = new PlayerMotor(world, 0, 0), pet = new FollowBrain(world, p, 1234);
    p.teleport(newX, 0);
    pet.update(dt, p);
    assert.ok(Math.abs(dist(p, pet) - 2.6) < 1e-6);
    assert.equal(pet.y, height);
  }
});

test('the pet wades more slowly, ignores prop circles and smooths ground height', () => {
  const obstacle = { x: 3, z: -1.9, r: 1, h: 6 };
  const speeds: number[] = [];
  for (const level of [-1, 0.3, 1]) {
    const world = new Collision(x => x > 4 ? 1.8 : 0, [{x: 0, z: 0, r: 16, level}], [obstacle], 96);
    const p = new PlayerMotor(world, 0, 0), pet = new FollowBrain(world, p, 1234);
    p.teleport(6, 0);
    pet.update(dt, p);
    speeds.push(pet.speed);
    for (let i = 0; i < 120 && pet.x < 4; i++) pet.update(dt, p);
    assert.ok(pet.x >= 4);
    assert.ok(pet.y < 1.8 && pet.y > (level === 1 ? 0.5 : 0));
  }
  assert.ok(Math.abs(speeds[1] / speeds[0] - 0.85) < 1e-6);
  assert.ok(Math.abs(speeds[2] / speeds[0] - 0.7) < 1e-6);
});

test('after 4 s idle the pet takes short seeded walks, rests between them, and immediately follows movement', () => {
  const world = field(), p = new PlayerMotor(world, 0, 0), pet = new FollowBrain(world, p, 1234);
  const start = { x: pet.x, z: pet.z };
  for (let i = 0; i < 239; i++) pet.update(dt, p);
  assert.equal(dist(pet, start), 0);
  const starts: number[] = [];
  let previous = 'idle';
  for (let i = 239; i < 960; i++) {
    pet.update(dt, p);
    assert.ok(dist(pet, start) <= 1.501);
    if (pet.mode === 'wander' && previous !== 'wander') starts.push(i / 60);
    previous = pet.mode;
  }
  assert.ok(starts.length >= 3);
  assert.ok(starts[0] >= 3.98 && starts[0] <= 4.02);
  assert.ok(starts.slice(1).every((t, i) => t - starts[i] >= 1.98 && t - starts[i] <= 4.02));
  p.update(dt, { x: 0, z: -1 });
  pet.update(dt, p);
  assert.equal(pet.mode, 'follow');
});

test('each idle walk in deep water stays within 1.5 m of its start and leaves time to rest', () => {
  const world = new Collision(() => 0, [{ x: 0, z: 0, r: 15, level: 1 }], [], 96);
  const p = new PlayerMotor(world, 0, 0), pet = new FollowBrain(world, p, 1234);
  let restingAt = { x: pet.x, z: pet.z }, lastStart = -1, trips = 0;
  for (let i = 0; i < 90 * 60; i++) {
    const wasResting = pet.mode === 'idle';
    pet.update(dt, p);
    if (pet.mode === 'wander') {
      assert.ok(dist(restingAt, pet) <= 1.501, 'single walk exceeds 1.5 m');
      if (wasResting) {
        if (trips) assert.ok(i / 60 - lastStart <= 4.03, 'merged trips without a rest');
        lastStart = i / 60;
        trips++;
      }
    } else restingAt = { x: pet.x, z: pet.z };
  }
  assert.ok(trips >= 21);
});

test('turning inward at the crop edge keeps the native rear slot on the rendered rim', () => {
  const world = field(), p = new PlayerMotor(world, -96, -96), pet = new FollowBrain(world, p, 1234);
  assert.ok(Math.abs(dist(pet, p) - 2.6) < 1e-6);
  assert.ok(pet.z < p.z);
});
