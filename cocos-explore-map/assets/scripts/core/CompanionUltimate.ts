import { ULTIMATE as U } from './Constants';
import type { Point } from './Combat';
import type { Pc } from './Pc';
import type { Element } from './VfxMap';

type Target = Point & { id: number; hp: number; alive: boolean };
export type UltimateVisual = 'pulse' | 'star' | 'metal' | 'lightning' | 'fissure' | 'wave';
export type UltimateField = {
  targets: readonly Target[];
  floor(x: number, z: number): number;
  effect(kind: UltimateVisual, at: Point, radius: number, duration: number, from?: Point): void;
  hit(id: number, from: Point, multiplier: number, knock: number): void;
};

/** The original non-species-specific R slot. All delayed hits age on the forest simulation clock. */
export class CompanionUltimate {
  charge = 0;
  active = 0;
  private killBudget: number = U.normalBudget;
  private time = 0;
  private pending: { at: number; run: () => void }[] = [];
  private water?: { centre: Point; radius: number; seen: Set<number>; field: UltimateField };
  private rng: Pc;
  constructor(rng: Pc) { this.rng = rng; }

  private add(amount: number) { if (!this.active) this.charge = Math.min(1, this.charge + amount); }
  hurt(hpLostFraction: number) { this.add(U.hurtFraction * hpLostFraction); }
  kill(enemy: { boss?: boolean; elite: boolean; kind: string }) {
    if (this.active) return;
    if (enemy.boss) this.add(U.bossKill);
    else if (['alpha', 'summoner', 'totem'].includes(enemy.kind)) this.add(U.majorKill);
    else if (enemy.elite) this.add(U.eliteKill);
    else {
      const gain = Math.min(U.normalKill, this.killBudget);
      this.killBudget -= gain;
      this.add(gain);
    }
  }
  step(dt: number) {
    if (!(dt > 0)) return;
    this.killBudget = Math.min(U.normalBudget, this.killBudget + U.normalBudget * dt);
    if (!this.active && !this.pending.length && !this.water) { this.add(dt / U.seconds); return; }
    this.time += dt;
    while (this.pending.length && this.pending[0].at <= this.time) this.pending.shift()!.run();
    if (this.water) {
      const { centre, radius, field, seen } = this.water;
      const previous = Math.max(0, this.time - dt) / U.wave.time;
      const front = 1 + (radius - 1) * Math.min(1, this.time / U.wave.time);
      for (const target of field.targets) {
        const distance = Math.hypot(target.x - centre.x, target.z - centre.z);
        if (!target.alive || seen.has(target.id) || distance > front + U.wave.edge || distance < previous * radius - 2.2) continue;
        seen.add(target.id);
        field.hit(target.id, centre, U.wave.power, U.wave.knock);
      }
      if (this.time >= U.wave.time) this.water = undefined;
    }
    const rest = Math.max(0, dt - this.active);
    this.active = Math.max(0, this.active - dt);
    if (rest) this.add(rest / U.seconds);
  }

  fire(element: Element, actor: Point, area: number, field: UltimateField) {
    if (this.charge < 1 || this.active) return false;
    this.charge = 0;
    this.time = 0;
    this.active = U.duration[element];
    const radiusScale = Math.sqrt(area);
    const origin = { x: actor.x, y: actor.y, z: actor.z };
    const schedule = (at: number, run: () => void) => this.pending.push({ at, run });
    const disc = (at: Point, radius: number, power: number, knock: number, visited?: Set<number>) => {
      for (const target of field.targets) {
        if (!target.alive || visited?.has(target.id) || Math.hypot(target.x - at.x, target.z - at.z) > radius) continue;
        visited?.add(target.id);
        field.hit(target.id, at, power, knock);
      }
    };
    const nearby = (range: number) => field.targets.filter(target =>
      target.alive && Math.hypot(target.x - actor.x, target.z - actor.z) <= range * radiusScale);
    const aim = (range: number, index: number): Point => {
      const candidates = nearby(range).sort((a, b) =>
        Math.hypot(a.x - actor.x, a.z - actor.z) - Math.hypot(b.x - actor.x, b.z - actor.z));
      const target = candidates.length ? candidates[index % candidates.length] : undefined;
      const angle = this.rng.range(0, Math.PI * 2), distance = this.rng.range(3, range);
      const x = target?.x ?? actor.x + Math.cos(angle) * distance;
      const z = target?.z ?? actor.z + Math.sin(angle) * distance;
      return { x, y: field.floor(x, z), z };
    };
    field.effect('pulse', origin, 4.5, .5);
    if (element === '水') {
      const radius = U.wave.radius * radiusScale;
      this.water = { centre: origin, radius, seen: new Set(), field };
      field.effect('wave', origin, radius, U.wave.time);
    } else if (element === '土') {
      const earth = U.earth, start = this.rng.range(0, Math.PI * 2);
      for (let ray = 0; ray < earth.rays; ray++) {
        const angle = start + ray * Math.PI * 2 / earth.rays + this.rng.range(-earth.jitter, earth.jitter);
        const visited = new Set<number>();
        let from = origin, direction = angle;
        for (let i = 1; i <= Math.ceil(earth.length * radiusScale / earth.step); i++) {
          direction = angle + (direction - angle) * earth.persistence + this.rng.range(-earth.wander, earth.wander);
          const x = from.x + Math.cos(direction) * earth.step, z = from.z + Math.sin(direction) * earth.step;
          const previous = from, at = { x, y: field.floor(x, z), z };
          schedule(i * earth.step / earth.speed, () => {
            field.effect('fissure', at, earth.width * radiusScale, .35, previous);
            disc(at, earth.width * radiusScale, earth.power, 2, visited);
          });
          from = at;
        }
      }
      schedule(earth.pulseAt, () => {
        field.effect('pulse', origin, earth.pulseRadius * radiusScale, .45);
        disc(origin, earth.pulseRadius * radiusScale, earth.pulsePower, 5);
      });
    } else if (element === '雷') {
      const storm = U.storm;
      for (let i = 0; i < Math.round(storm.time / storm.interval); i++) {
        schedule(i * storm.interval, () => {
          const at = aim(storm.range, i);
          field.effect('lightning', at, storm.splash * radiusScale, .24);
          disc(at, storm.splash * radiusScale, storm.power, 1);
        });
      }
      schedule(storm.finale, () => {
        for (const at of nearby(storm.finalRange).sort((a, b) => b.hp - a.hp).slice(0, storm.finalCount)) {
          field.effect('lightning', at, storm.finalRadius * radiusScale, .3);
          disc(at, storm.finalRadius * radiusScale, storm.finalPower, 3);
        }
      });
    } else {
      const normal = element === '一般', kit = normal ? U.normal : U.steel;
      if (normal) {
        field.effect('pulse', origin, U.normal.radius * radiusScale, .45);
        disc(origin, U.normal.radius * radiusScale, U.normal.power, U.normal.knock);
      }
      for (let i = 0; i < kit.drops; i++) {
        let at: Point;
        const t = i / kit.drops * kit.spread, radius = kit.splash * radiusScale;
        schedule(t, () => {
          at = aim(kit.range, i);
          field.effect(normal ? 'star' : 'metal', at, radius, kit.delay);
        });
        schedule(t + kit.delay, () => {
          field.effect('pulse', at, radius, .3);
          disc(at, radius, kit.dropPower, normal ? 1 : 3);
        });
      }
    }
    this.pending.sort((a, b) => a.at - b.at);
    return true;
  }
}
