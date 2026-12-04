import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Inventory, type Item } from '../assets/scripts/core/Inventory';
import { Pc } from '../assets/scripts/core/Pc';

const items: Item[] = JSON.parse(
  readFileSync(new URL('../assets/resources/config/items.json', import.meta.url), 'utf8'),
).items;
test('original item slots cover all five rarities and enforce stack limits and real stat changes', () => {
  assert.ok(items.length >= 24);
  assert.deepEqual(new Set(items.map((i) => i.rarity)), new Set([0, 1, 2, 3, 4]));
  assert.ok(items.every((i) => i.icon && i.mods.length > 0));
  const bag = new Inventory(items);
  assert.equal(bag.grant('hearth-seed'), true);
  assert.equal(bag.grant('hearth-seed'), true);
  assert.equal(bag.maxHp, 130);
  bag.hp = 50;
  assert.equal(bag.healBerry(), 65);
  assert.equal(bag.healBerry(), 15);
  const high = items.find((i) => i.id === 'dawn-weave')!;
  for (let n = 0; n < high.max; n++) assert.ok(bag.grant(high.id));
  assert.equal(bag.grant(high.id), false);
  assert.ok(Math.abs(bag.stat('damage', 1) - 1.6) < 1e-9);
  assert.ok(!bag.itemOffers(new Pc(6), 2).some((o) => o.id === high.id));
});
test('rock gold uses the native chest price curve and greed scales income independently of loot rolls', () => {
  const bag = new Inventory(items);
  assert.equal(bag.gold, 0);
  assert.equal(bag.rockGold(0), 6);
  assert.equal(bag.rockGold(0.999), 14);
  bag.greed();
  assert.equal(bag.stat('xpGain', 1), 1.25);
  assert.equal(bag.stat('difficulty', 1), 1.2);
  assert.equal(bag.rockGold(0.25), 10);
  bag.chestsBought = 10;
  assert.ok(bag.rockGold(0.5) > 30);
  bag.curse();
  assert.ok(Math.abs(bag.stat('difficulty', 1) - 1.3) < 1e-10);
  assert.equal(bag.stat('enemyAmount', 1), 1.15);
});

test('native positive bonuses sum inside their source and multiply across item and blessing sources', () => {
  const bag = new Inventory(items);
  bag.grant('dawn-weave');
  bag.grant('dawn-weave');
  bag.bless({
    id: 'b',
    name: '锋芒',
    rarity: 0,
    description: '',
    icon: { shape: 'seal', color: '#ffffff' },
    mods: [{ stat: 'damage', mul: 1.12 }],
  });
  assert.ok(Math.abs(bag.stat('damage', 1) - 1.792) < 1e-9);
  bag.grant('ember-vow');
  bag.grant('ember-vow');
  assert.equal(bag.maxHp, 81);
});
test('a full item pool still offers three distinct immediate supplies and keeps item caps intact', () => {
  const bag = new Inventory(items.map((i) => ({ ...i, max: 0 })));
  const offers = bag.itemOffers(new Pc(1), 1);
  assert.equal(new Set(offers.map((o) => o.id)).size, 3);
  bag.hp = 20;
  assert.ok(bag.grant(offers[0].id));
  assert.equal(bag.hp, 70);
  assert.equal(bag.stacks.size, 0);
  assert.ok(bag.grant(offers[1].id));
  assert.equal(bag.hp, 100);
  assert.ok(bag.grant(offers[1].id));
  assert.equal(bag.protection, 4);
  assert.ok(bag.grant(offers[2].id));
  assert.equal(bag.xp, bag.xpNext * 0.25);
});
