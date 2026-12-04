import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ExperienceOrbs } from '../assets/scripts/core/ExperienceOrbs';
import { Inventory } from '../assets/scripts/core/Inventory';
import { Pc } from '../assets/scripts/core/Pc';

test('XP drops remain on the terrain until the trainer approaches, then credit the shared inventory once', () => {
  const orbs = new ExperienceOrbs(() => 2, new Pc(1234));
  const bag = new Inventory([]);
  const player = { x: 15, y: 2, z: 0 };
  orbs.spawn(0, 2, 0, bag.xpNext + 1);
  for (let i = 0; i < 240; i++) orbs.step(1 / 60, player, bag);
  assert.equal(bag.xp, 0);
  assert.equal(orbs.active.length, 1);
  assert.ok(Math.abs(orbs.active[0].y - 2.45) < 0.001);
  player.x = orbs.active[0].x;
  for (let i = 0; i < 120; i++) orbs.step(1 / 60, player, bag);
  assert.equal(orbs.active.length, 0);
  assert.deepEqual([bag.level, bag.xp], [2, 1]);
});

test('pickup range and experience rewards from M05 apply to enemy drops', () => {
  const orbs = new ExperienceOrbs(() => 0, new Pc(42));
  const bag = new Inventory([]);
  const player = { x: 40, y: 0, z: 0 };
  orbs.spawn(0, 0, 0, 4);
  for (let i = 0; i < 180; i++) orbs.step(1 / 60, player, bag);
  player.x = orbs.active[0].x + 7;
  player.z = orbs.active[0].z;
  orbs.step(1 / 60, player, bag);
  assert.equal(orbs.active[0].attracted, false);
  bag.bless({
    id: 'test',
    name: '',
    description: '',
    rarity: 0,
    icon: { shape: '', color: '' },
    mods: [
      { stat: 'pickupRange', add: 2 },
      { stat: 'xpGain', mul: 1.25 },
    ],
  });
  for (let i = 0; i < 120; i++) orbs.step(1 / 60, player, bag);
  assert.equal(bag.xp, 5);
});
