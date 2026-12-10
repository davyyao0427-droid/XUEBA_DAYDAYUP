import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PlazaMotion } from '../assets/scripts/core/PlazaMotion';
import { plazaSpawn } from '../assets/scripts/core/PlazaState';

test('Plaza07 move reports start at welcome, use the latest position, and suppress standing or animation-only changes', () => {
  const motion = new PlazaMotion();
  const spawn = plazaSpawn(3);
  const first = { ...spawn, x: spawn.x + 10, m: 1 };
  assert.equal(motion.nextMove(first, 0), undefined);
  motion.reset(spawn, 100);
  assert.equal(motion.nextMove(first, 199), undefined);
  const latest = { ...first, x: first.x + 1 };
  assert.deepEqual(motion.nextMove(latest, 200), latest);
  assert.equal(motion.nextMove({ ...latest, m: 0 }, 300), undefined);
  const turn = { ...latest, d: 6, m: 0 };
  assert.deepEqual(motion.nextMove(turn, 350), turn);
  assert.equal(motion.nextMove(turn, 10000), undefined);
  motion.reset(spawn, 11000);
  assert.equal(motion.nextMove(spawn, 11200), undefined);
});

test('Plaza07 movement stays within the node sliding arrival limit under uneven frames and never catches up in bursts', () => {
  const motion = new PlazaMotion(), spawn = plazaSpawn(0);
  motion.reset(spawn, 0);
  const sent: number[] = [];
  for (let now = 0; now <= 4000; now += 10) {
    const pose = { ...spawn, x: now, m: 1 };
    if (motion.nextMove(pose, now)) sent.push(now);
  }
  assert.deepEqual(sent.slice(0, 10), [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000]);
  // Vary arrival delay between zero and 18 ms.
  const arrived = sent.map((at, i) => at + (i % 20 < 10 ? 18 : 0));
  for (const at of arrived) assert.ok(arrived.filter(t => t > at - 1000 && t <= at).length <= 10);
  assert.ok(sent.length >= 38);
  assert.ok(motion.nextMove({ ...spawn, x: 8 }, 9000));
  assert.equal(motion.nextMove({ ...spawn, x: 9 }, 9000), undefined);
});

test('Plaza07 camera and player converge over 150 ms while input is reported from the corrected position', () => {
  const motion = new PlazaMotion(), spawn = plazaSpawn(0);
  motion.reset(spawn, 0);
  const first = { ...spawn, x: 800, z: 300, m: 1 };
  assert.ok(motion.nextMove(first, 100));
  const target = { ...first, x: 500, z: 0 };
  motion.correct(first, target.x, target.z, 120);
  assert.deepEqual(motion.display(target, 120), first);
  assert.deepEqual(motion.display(target, 195), { ...target, x: 650, z: 150 });
  assert.equal(motion.nextMove(target, 200), undefined);
  const walk = { ...target, x: 520, z: 10 };
  assert.deepEqual(motion.nextMove(walk, 201), walk);
  assert.deepEqual(motion.display(walk, 270), walk);
});

test('Plaza07 a second correction continues from the visible point and a fresh welcome clears the offset', () => {
  const motion = new PlazaMotion(), spawn = plazaSpawn(0);
  motion.reset(spawn, 0);
  const first = { ...spawn, x: 700 }, second = { ...spawn, x: 400 };
  motion.correct(spawn, first.x, first.z, 0);
  const shown = motion.display(first, 75);
  assert.equal(shown.x, 850);
  motion.correct(shown, second.x, second.z, 75);
  assert.deepEqual(motion.display(second, 75), shown);
  assert.equal(motion.display(second, 150).x, 625);
  motion.reset(spawn, 155);
  assert.deepEqual(motion.display(spawn, 156), spawn);
});
