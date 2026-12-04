import { COMBAT, DAMAGE_TABLE } from './Constants';
import type { Inventory } from './Inventory';
import type { Pc } from './Pc';
import type { Element } from './VfxMap';

// tools/data/types.json → chart, attacking rows and defending columns: steel, ground, electric, water, normal.
const index: Record<Element, number> = { 钢: 0, 土: 1, 雷: 2, 水: 3, 一般: 4 };

export function effectiveness(attack: Element, defense: Element) {
  return DAMAGE_TABLE[index[attack]][index[defense]];
}

export type DamageSource = {
  attacker: Element;
  element: Element;
  damageClass: 'physical' | 'special';
  critBonus?: number;
};
export type DamageTarget = { element: Element; elite?: boolean; boss?: boolean; damageTaken?: number };

export function dealDamage(
  base: number,
  source: DamageSource,
  target: DamageTarget,
  bag: Inventory,
  roll: number,
) {
  const multiplier = effectiveness(source.element, target.element);
  let damage = base * bag.stat('damage', 1) * bag.stat(source.damageClass, 1);
  if (source.element === source.attacker) damage *= COMBAT.stab;
  damage *= multiplier;
  if (multiplier > 1) damage *= bag.stat('superEffective', 1);
  if (target.elite || target.boss) damage *= bag.stat('eliteDamage', 1);
  const critical = roll < bag.stat('critChance', COMBAT.critChance) + (source.critBonus ?? 0);
  if (critical) damage *= bag.stat('critDamage', COMBAT.critDamage);
  damage *= target.damageTaken ?? 1;
  return { damage: damage >= 0 ? Math.min(COMBAT.maximumHit, damage) : 0, critical, effectiveness: multiplier };
}

/** Returns HP actually lost. Inventory.advance(dt) ages both protection from hits and M05 supplies. */
export function hurtTrainer(
  bag: Inventory,
  baseDamage: number,
  rng: Pc,
  attack?: Element,
  defense?: Element,
): number {
  if (bag.protection > 0 || bag.hp <= 0 || !(baseDamage > 0)) return 0;
  if (rng.next() < bag.stat('evasion', 0)) {
    bag.protection = COMBAT.dodgeProtection;
    return 0;
  }
  const type = attack && defense ? effectiveness(attack, defense) : 1;
  const scaled = baseDamage * Math.max(COMBAT.incomingTypeMin, Math.min(COMBAT.incomingTypeMax, type));
  const armor = Math.max(0, bag.stat('armor', 0));
  const damage = Math.min(bag.hp, scaled * (1 - armor / (armor + COMBAT.armorScale)));
  bag.hp -= damage;
  bag.protection = COMBAT.hitProtection;
  return damage;
}
