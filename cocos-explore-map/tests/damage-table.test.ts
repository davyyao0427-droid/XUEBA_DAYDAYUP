import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectiveness, dealDamage, hurtTrainer } from '../assets/scripts/core/DamageTable';
import { Inventory } from '../assets/scripts/core/Inventory';
import type { Element } from '../assets/scripts/core/VfxMap';
import { Pc } from '../assets/scripts/core/Pc';

const elements: Element[] = ['钢', '土', '雷', '水', '一般'];
// The game uses these five attacking/defending elements in the order above.
const expected = [
  [0.5, 1, 0.5, 0.5, 1],
  [2, 1, 2, 1, 1],
  [1, 0, 0.5, 2, 1],
  [1, 2, 1, 0.5, 1],
  [0.5, 1, 1, 1, 1],
];
const plain = new Inventory([]);
const hit = { element: '水' as Element, attacker: '水' as Element, damageClass: 'special' as const };

function close(value: number, expected: number) {
  assert.ok(Math.abs(value - expected) < 1e-9, `${value} ≠ ${expected}`);
}

test('all 25 attack and defense pairs match the game specification', () => {
  for (const [a, attack] of elements.entries())
    for (const [d, defend] of elements.entries()) {
      assert.equal(effectiveness(attack, defend), expected[a][d], `${attack} → ${defend}`);
    }
});

test('STAB, weakness, immunity and the strict five percent critical threshold compose on one hit', () => {
  const target = { element: '土' as Element };
  const regular = dealDamage(10, hit, target, plain, 0.05);
  assert.equal(regular.critical, false);
  close(regular.damage, 25);
  const critical = dealDamage(10, hit, target, plain, 0.04999);
  assert.equal(critical.critical, true);
  close(critical.damage, 43.75);
  close(dealDamage(10, { ...hit, attacker: '雷' }, target, plain, 0.95).damage, 20);
  close(dealDamage(10, { ...hit, element: '雷' }, target, plain, 0).damage, 0);
});

test('equipment, class, elite/boss and late boss vulnerability multiply once each', () => {
  const bag = new Inventory([]);
  bag.bless({
    id: 'sample',
    name: 'test',
    rarity: 0,
    description: '',
    icon: { shape: '', color: '' },
    mods: [
      { stat: 'damage', mul: 1.2 },
      { stat: 'special', mul: 1.5 },
      { stat: 'eliteDamage', mul: 2 },
      { stat: 'superEffective', mul: 1.1 },
    ],
  });
  const enemy = { element: '土' as Element };
  close(dealDamage(10, hit, enemy, bag, 0.99).damage, 49.5);
  close(dealDamage(10, { ...hit, damageClass: 'physical' }, enemy, bag, 0.99).damage, 33);
  close(dealDamage(10, hit, { ...enemy, elite: true }, bag, 0.99).damage, 99);
  close(dealDamage(10, hit, { ...enemy, elite: true, boss: true, damageTaken: 2 }, bag, 0.99).damage, 198);
});

test('incoming attacks use capped type scaling, armor/45, shared protection, evasion and death', () => {
  const bag = new Inventory([]),
    rng = new Pc(7);
  bag.bless({
    id: 'shell',
    name: '',
    rarity: 0,
    description: '',
    icon: { shape: '', color: '' },
    mods: [{ stat: 'armor', add: 45 }],
  });
  close(hurtTrainer(bag, 20, rng, '水', '土'), 16);
  close(bag.hp, 84);
  close(hurtTrainer(bag, 200, rng), 0);
  close(bag.protection, 0.45);
  bag.advance(0.45);
  close(hurtTrainer(bag, 20, rng, '雷', '土'), 5);
  bag.advance(0.45);
  bag.protection = 4;
  close(hurtTrainer(bag, 100, rng), 0);
  bag.advance(4);
  bag.bless({
    id: 'dodge',
    name: '',
    rarity: 0,
    description: '',
    icon: { shape: '', color: '' },
    mods: [{ stat: 'evasion', add: 0.6 }],
  });
  close(hurtTrainer(bag, 5, new Pc(7)), 0);
  close(bag.protection, 0.25);
  bag.advance(0.25);
  close(hurtTrainer(bag, 1000, new Pc(1)), 79);
  close(bag.hp, 0);
  bag.advance(1);
  close(hurtTrainer(bag, 1000, rng), 0);
});

test('fractional hits reach enemy HP intact and runaway multipliers cap at the native combat limit', () => {
  close(dealDamage(0.11, hit, { element: '水' }, plain, 0.9).damage, 0.06875);
  assert.equal(dealDamage(1e31, hit, { element: '一般' }, plain, 0.9).damage, 1e30);
  const bag = new Inventory([]);
  assert.equal(hurtTrainer(bag, NaN, new Pc(5)), 0);
  assert.equal(bag.hp, 100);
});
