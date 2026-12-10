import assert from 'node:assert/strict';
import test from 'node:test';
import { clampPlaza, PLAZA, plazaDirection, plazaFacing, plazaSpawn, PlazaState, type PlazaPlayer } from '../assets/scripts/core/PlazaState';

const player: PlazaPlayer = {
  slot: 4, nickname: '小禾', trainer: 'blue', skin: 'classic', companion: 174, level: 3,
  x: 100, z: -100, d: 0, m: 1,
};

test('Plaza06 samples play 150 ms behind arrival, interpolate in two dimensions and hold at either end', () => {
  const state = new PlazaState();
  state.join(player, 500);
  assert.equal(state.pose(4, 501)?.z, -100);
  assert.equal(state.pose(4, 2000)?.x, 100);
  state.sample(4, { x: 300, z: -200, d: 6, m: 0 }, 700);
  assert.equal(state.pose(4, 600)?.x, 100);
  assert.deepEqual(state.pose(4, 750), { x: 200, z: -150, d: 0, m: 1 });
  assert.equal(state.pose(4, 850)?.d, 6);
  assert.equal(state.pose(4, 3000)?.x, 300);
});

test('Plaza06 stalled players snap only after a gap longer than one second; late snapshots do not rewind them', () => {
  const state = new PlazaState();
  state.join(player, 0);
  state.sample(4, { ...player, x: 200 }, 1000);
  assert.equal(state.pose(4, 1000)?.x, 185);
  state.sample(4, { ...player, x: 300 }, 2001);
  assert.equal(state.pose(4, 2001)?.x, 300);
  state.sample(4, { ...player, x: 400 }, 1990);
  assert.equal(state.pose(4, 2200)?.x, 300);
  state.sample(4, { ...player, x: 500 }, 2001);
  assert.equal(state.pose(4, 2001)?.x, 500);
});

test('Plaza06 clamps every edge and removes old identity and motion when a slot is reused', () => {
  assert.deepEqual([-2010, -2000, 75, 2000, 2020].map(clampPlaza), [-2000, -2000, 75, 2000, 2000]);
  const state = new PlazaState();
  state.join({ ...player, x: -2010, z: 2020 }, 0);
  assert.equal(state.players.get(4)?.x, -2000);
  assert.equal(state.pose(4, 0)?.z, 2000);
  state.leave(4);
  state.sample(4, player, 500);
  assert.equal(state.players.size, 0);
  assert.equal(state.pose(4, 500), undefined);
  state.join({ ...player, x: 123, nickname: '新' }, 600);
  assert.equal(state.players.get(4)?.nickname, '新');
  assert.equal(state.pose(4, 600)?.x, 123);
  state.clear();
  assert.equal(state.players.size, 0);
  assert.equal(state.pose(4, 600), undefined);
});

test('Plaza06 default 20 Go slots use a 10 m ring, and all facing codes agree with the existing atlas rows', () => {
  const seats = Array.from({ length: PLAZA.capacity }, (_, i) => plazaSpawn(i));
  assert.equal(new Set(seats.map(({ x, z }) => [x, z].join(','))).size, 20);
  assert.deepEqual([0, 5, 10, 15].map(i => [seats[i].x, seats[i].z]), [[1000,0],[0,1000],[-1000,0],[0,-1000]]);
  for (const { x, z, d, m } of seats) {
    assert.ok(Math.abs(Math.hypot(x, z) - 1000) < 1);
    assert.deepEqual([d, m], [0, 0]);
  }
  const directions = [[0,1],[1,1],[1,0],[1,-1],[0,-1],[-1,-1],[-1,0],[-1,1]];
  for (const [d, [x, z]] of directions.entries()) {
    const facing = plazaFacing(d);
    assert.deepEqual([Math.sign(facing.x), Math.sign(facing.z)], [x, z]);
    assert.equal(plazaDirection(x, z), d);
  }
});
