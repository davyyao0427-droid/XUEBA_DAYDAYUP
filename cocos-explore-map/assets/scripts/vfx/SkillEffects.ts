import { COMBAT_VFX } from '../core/Constants';
import type { CombatEvent } from '../core/Combat';
import { Pc } from '../core/Pc';
import type { Element, Skill } from '../core/VfxMap';
import { SHAPE, type ShapeName } from './CombatAtlas';
import { Beams } from './Beams';
import type { WorldPoint } from './InstanceBatch';
import { Particles } from './Particles';
import { Rings, RING } from './Rings';

export const ELEMENT_COLOR: Record<Element, number> = {
  钢: 0xb8c8e0,
  土: 0xe0b860,
  雷: 0xffd82a,
  水: 0x4aa8ff,
  一般: 0xe5dfbe,
};
type PoolSet = { add: Particles; norm: Particles; ground: Particles; groundN: Particles };
const TAU = Math.PI * 2;
const MUD = 0x9b7346;
const FROST = 0xc0f7ff;

function offset(p: WorldPoint, x = 0, y = 0, z = 0): WorldPoint {
  return { x: p.x + x, y: p.y + y, z: p.z + z };
}
function along(a: WorldPoint, b: WorldPoint, t: number): WorldPoint {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
}
function aim(a: WorldPoint, b: WorldPoint) {
  const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  return { x: (b.x - a.x) / length, z: (b.z - a.z) / length };
}

export function projectileLook(skill: Pick<Skill, 'element' | 'archetype' | 'variant'>) {
  const { element, archetype, variant } = skill;
  if (variant === 'ice-shard' || variant === 'frost-front') return SHAPE.FrostShard;
  if (variant === 'mud-glob') return SHAPE.Soft;
  if (variant === 'stone-shard' || variant === 'skip-stone') return SHAPE.PixRock;
  if (archetype === 'vortex') return SHAPE.PixWaterSwirl;
  if (archetype === 'wave') return SHAPE.PixWave;
  if (element === '水') return variant === 'foam-glob' ? SHAPE.PixWaterBlob : SHAPE.PixWaterBall;
  if (element === '雷') return SHAPE.StormCrystal;
  if (element === '一般') return SHAPE.PixStar;
  return SHAPE.PixRock;
}

export class SkillEffects {
  private beamAccent = 0;
  private now = 0;
  private delayed: { time: number; draw: () => void }[] = [];
  advance(dt: number) {
    this.now += dt;
    for (let i = this.delayed.length - 1; i >= 0; i--) {
      if (this.delayed[i].time > this.now) continue;
      this.delayed[i].draw();
      this.delayed.splice(i, 1);
    }
  }
  private later(delay: number, draw: () => void) {
    if (delay <= 0) draw();
    else this.delayed.push({ time: this.now + delay, draw });
  }

  constructor(
    private p: PoolSet,
    private beams: Beams,
    private rings: Rings,
    private random: Pc,
    private height: (x: number, z: number) => number,
    private ghost: (a: WorldPoint, b: WorldPoint, color: number) => void,
  ) {}

  floor(p: WorldPoint, lift: number = COMBAT_VFX.groundLift): WorldPoint {
    return { x: p.x, y: this.height(p.x, p.z) + lift, z: p.z };
  }

  flash(p: WorldPoint, color: number, size = 2, life = 0.18) {
    this.p.add.spawn({
      ...p,
      color,
      life,
      size: size * 0.7,
      endSize: size,
      shape: SHAPE.Soft,
      glow: 0.12,
      rot: 0,
    });
  }

  private burst(
    p: WorldPoint,
    shape: ShapeName,
    count: number,
    color: number,
    size: number,
    speed: number,
    pool = this.p.add,
    fall = 0,
    life = 0.5,
  ) {
    const total = Math.round(count * COMBAT_VFX.burstAmount);
    for (let i = 0; i < total; i++) {
      const yaw = this.random.range(0, TAU),
        horizontal = speed * this.random.range(0.24, 1),
        scale = size * COMBAT_VFX.burstSize * this.random.range(0.62, 1.25);
      pool.spawn({
        ...p,
        vx: Math.cos(yaw) * horizontal,
        vy: this.random.range(0.25, speed * 0.9),
        vz: Math.sin(yaw) * horizontal,
        color,
        life: life * COMBAT_VFX.burstLife * this.random.range(0.7, 1.28),
        size: scale,
        endSize: scale * 0.12,
        shape: SHAPE[shape],
        drag: 1.25,
        gravity: fall,
        spin: this.random.range(-4, 4),
        glow: pool === this.p.add ? 0.5 : 0,
      });
    }
  }

  private decal(p: WorldPoint, shape: ShapeName, size: number, color: number, life: number, rotation = 0) {
    const draw = (at: WorldPoint, extent: number, angle: number) =>
      this.p.groundN.spawn({
        ...this.floor(at, 0.08),
        shape: SHAPE[shape],
        size: extent,
        endSize: extent,
        rot: angle,
        color,
        life,
        fade: 0.88,
      });
    // The original decal helper caps each quad at six metres and splits larger decals.
    draw(p, Math.min(6, size), rotation);
    if (size <= 6) return;
    const fragments = Math.min(9, Math.round((size / 6) ** 2 * 0.7));
    for (let i = 0; i < fragments; i++) {
      const a = (TAU * i) / fragments + this.random.range(-0.3, 0.3),
        r = (size * 0.5 - 2.1) * this.random.range(0.55, 1);
      draw(
        offset(p, Math.cos(a) * r, 0, Math.sin(a) * r),
        6 * this.random.range(0.6, 0.95),
        this.random.range(0, TAU),
      );
    }
  }

  private ring(
    p: WorldPoint,
    start: number,
    end: number,
    color: number,
    life: number,
    style: number,
    width = 0.23,
    alpha = 1,
  ) {
    this.rings.spawn(this.floor(p), start, end, color, life, style, width, alpha);
  }

  telegraph(p: WorldPoint, radius: number, duration: number, color = 0xff785e) {
    this.rings.spawn(
      this.floor(p),
      radius,
      radius,
      color,
      duration,
      RING.Dashed,
      Math.min(0.36, 0.26 + radius * 0.015),
      0.85,
      true,
    );
    this.p.ground.spawn({
      ...this.floor(p, 0.1),
      life: duration,
      size: 0.2,
      endSize: radius * 2,
      color,
      shape: SHAPE.Soft,
      rot: 0,
      fade: 0.7,
    });
  }

  pulse(p: WorldPoint, radius: number, element: string) {
    const color = ELEMENT_COLOR[element as Element] ?? 0x97f1c1;
    this.ring(p, 0.3, radius, color, 0.64, RING.Runes, 0.22, 0.95);
    this.burst(offset(p, 0, 0.5), 'Twinkle', 7, 0xb6ffdb, 0.34, 2.6);
  }

  event(e: CombatEvent) {
    const { kind, from, to, skill } = e,
      { variant, element } = skill,
      color = ELEMENT_COLOR[element];
    switch (kind) {
      case 'cast':
        this.flash(from, color, 1.7, 0.22);
        this.burst(from, element === '水' ? 'Bubble' : element === '雷' ? 'Twinkle' : 'Spark', 4, color, 0.34, 2);
        break;
      case 'warn':
        this.telegraph(to, e.radius, e.duration, element === '土' ? 0xf4b365 : 0xffbb89);
        if (element === '土') this.decal(to, 'PixCrack', e.radius * 1.1, MUD, e.duration + 0.2);
        break;
      case 'link': {
        const start = variant === 'sky-link' ? offset(to, 0.15, 9, -0.1) : from;
        this.beams.lightning(start, to, 0xffd642, 0.55, 8, 0.25);
        this.beams.lightning(start, to, 0xfffae8, 0.18, 6, 0.18);
        this.burst(to, 'PixBolt', 8, 0xfff495, 0.64, 5);
        this.flash(to, 0xffe66a, 2.5);
        if (variant === 'sky-link') this.decal(to, 'PixCrack', 2.1, 0x8f6743, 0.64);
        break;
      }
      case 'beam':
        this.beam(e);
        break;
      case 'strike':
        this.slash(e);
        break;
      case 'dash':
        this.dash(e);
        break;
      case 'burst':
        this.nova(e);
        break;
      case 'impact':
        this.impact(e);
        break;
      case 'trail':
        this.trail(e);
        break;
    }
  }

  private beam(e: CombatEvent) {
    const { from, to, skill } = e,
      { element, variant } = skill;
    const direction = aim(from, to),
      duration = Math.max(0.04, Math.min(e.duration, 0.46));
    const accent = this.now >= this.beamAccent;
    if (accent) this.beamAccent = this.now + 0.065;
    if (element === '钢') {
      const width = Math.max(0.36, e.radius);
      this.beams.line(from, to, width * 1.15, 0x9fc8ea, duration);
      this.beams.line(from, to, width * 0.5, 0xe0f2ff, duration);
      if (!accent) return;
      this.flash(to, 0xeefaff, 2.2, 0.22);
      for (let i = 1; i <= 6; i++)
        this.burst(along(from, to, i / 7), 'Twinkle', 1, 0xe2f9ff, 0.7, 1.8, this.p.add, 0, 0.38);
    } else if (element === '水') {
      const icy = variant === 'ice-ray',
        color = icy ? 0x9ee4f5 : 0x3c9df8;
      this.beams.line(from, to, icy ? 0.64 : 1.08, color, duration, 0.92);
      this.beams.line(offset(from, 0, 0.13), offset(to, 0, 0.13), 0.31, icy ? 0xfeffff : 0x9deaff, duration);
      if (!accent) return;
      for (let i = 1; i <= 8; i++) {
        const at = along(from, to, i / 9),
          wave = Math.sin(i * 2.35) * 0.19;
        this.p.norm.spawn({
          ...offset(at, -direction.z * wave, 0.1, direction.x * wave),
          size: icy ? 0.8 : 1.0,
          endSize: 0.24,
          life: 0.34,
          shape: icy ? SHAPE.FrostShard : SHAPE.PixFoam,
          rot: wave,
          spin: 0.3,
          color: 0xffffff,
        });
      }
      this.burst(to, icy ? 'Flake' : 'PixSplash', 7, icy ? FROST : 0xe6f7ff, 0.95, 3, this.p.norm, 2, 0.43);
    } else {
      this.beams.line(from, to, 0.49, 0xffce38, duration);
      this.beams.lightning(from, to, 0xfff2a7, 0.28, 8, duration);
      if (!accent) return;
      this.burst(to, 'Bolt', 6, 0xffe848, 0.65, 4.3);
    }
  }

  private slash(e: CombatEvent) {
    const { from, to, radius, skill } = e,
      dir = aim(from, to),
      angle = Math.atan2(dir.z, dir.x),
      r = Math.max(1.35, radius * 0.73);
    const feather = skill.element === '一般',
      fang = skill.variant === 'fang-spark';
    const color = feather ? 0xfff4d1 : 0xc4e8ff;
    let previous: WorldPoint | undefined;
    for (let i = 0; i <= 8; i++) {
      const t = i / 8,
        a = angle - 1.1 + t * 2.2;
      const point = offset(
        from,
        Math.cos(a) * r - dir.x * r * 0.48,
        (t - 0.5) * 0.7,
        Math.sin(a) * r - dir.z * r * 0.48,
      );
      if (previous) this.beams.line(previous, point, 0.54 * (1 - Math.abs(t - 0.5)), color, 0.28);
      if (i % 2 === 0)
        this.burst(point, feather ? 'PixFeather' : 'Spark', 1, color, 0.64, 2, feather ? this.p.norm : this.p.add);
      previous = point;
    }
    if (fang) this.burst(to, 'PixFang', 3, 0xecf5ff, 1.3, 1, this.p.norm);
    this.burst(to, feather ? 'Twinkle' : 'Spark', 11, color, 0.6, 5);
    if (!feather) this.decal(to, 'Crack', Math.max(2, r), 0x594943, 0.62, angle);
  }

  private dash(e: CombatEvent) {
    const { from, to, skill } = e,
      d = aim(from, to),
      streak = skill.variant === 'swift-streaks';
    const color = skill.element === '土' ? 0xcaa272 : streak ? 0xf7ffff : 0xffedbc;
    this.ghost(from, to, color);
    for (let i = 0; i < (streak ? 5 : 3); i++) {
      const side = (i - (streak ? 2 : 1)) * 0.16,
        lift = 0.4 + 0.23 * i;
      this.beams.line(
        offset(from, -d.z * side, lift, d.x * side),
        offset(to, -d.z * side, lift, d.x * side),
        streak ? 0.19 : 0.15,
        color,
        0.24,
        streak ? 0.98 : 0.72,
      );
    }
    for (let i = 0; i < 8; i++) {
      const point = along(from, to, i / 7);
      if (!streak) this.burst(this.floor(point, 0.15), 'Dust', 1, 0xe3c49f, 0.72, 1.5, this.p.norm, 0, 0.6);
      this.burst(offset(point, 0, 0.5), streak ? 'Twinkle' : 'Star', 1, color, 0.5, 1.8);
    }
    this.later(0.12, () => {
      this.burst(offset(to, 0, 0.8), streak ? 'Twinkle' : 'Star', 4, color, 0.75, 3);
      if (!streak) this.ring(to, 0.2, 1.8, 0xd8c9a8, 0.25, RING.Plain, 0.18);
    });
  }

  private nova(e: CombatEvent) {
    const { to, skill } = e,
      { element, variant } = skill,
      radius = Math.max(1.15, e.radius),
      color = ELEMENT_COLOR[element];
    const ground = this.floor(to);
    if (element === '雷') {
      const count = variant === 'charged-orb' ? 4 : 10,
        top = offset(ground, 0, 0.5);
      for (let i = 0; i < count; i++) {
        const a = (i * TAU) / count + 0.1,
          end = offset(ground, Math.cos(a) * radius, 0.28, Math.sin(a) * radius);
        end.y = this.height(end.x, end.z) + 0.36;
        this.beams.lightning(top, end, 0xffdc38, 0.4, 4, 0.27);
      }
      this.ring(to, 0.6, radius, 0xffe54b, 0.64, RING.Dashed, 0.3);
      if (variant === 'echo-arcs') this.ring(to, 0.5, radius * 0.72, 0xfff3a1, 0.42, RING.Runes, 0.19);
      this.burst(ground, 'Bolt', 12, 0xffea63, 0.8, 4);
    } else if (element === '土' || element === '钢' || variant === 'ground-slam') {
      const earth = element === '土',
        heavy = element === '钢' && variant === 'heavy-fall',
        dust = variant === 'dust-rings';
      if (heavy) {
        this.beams.line(offset(ground, 0, 8), ground, 1.15, 0xddeeff, 0.18, 0.85);
        this.burst(offset(ground, 0, 0.55), 'PixRock', 12, 0xd8dce5, 1.0, 7, this.p.norm, 10, 0.75);
      }
      if (variant === 'gear-spin') {
        this.ring(to, radius * 0.5, radius, color, 0.62, RING.Runes, 0.36);
        for (let i = 0; i < 8; i++) {
          const a = (i * TAU) / 8,
            at = offset(ground, Math.cos(a) * radius * 0.78, 0.48, Math.sin(a) * radius * 0.78);
          this.burst(at, 'Shard', 1, 0xd4deea, 1, 2.8, this.p.norm);
        }
      } else {
        if (earth) {
          const cracks = dust ? 2 : 6;
          for (let i = 0; i < cracks; i++) {
            const a = (i * TAU) / cracks + this.random.range(-0.3, 0.3),
              distance = radius * this.random.range(0.3, 0.8);
            this.decal(
              offset(ground, Math.cos(a) * distance, 0, Math.sin(a) * distance),
              'Crack',
              radius * 0.7,
              0x2a1a0a,
              1.6,
              a,
            );
          }
          for (let i = 0; i < 3; i++)
            this.later(i * 0.12, () => {
              this.ring(to, 0.45, radius * (0.6 + 0.2 * i), 0xd8b878, 0.45, dust ? RING.Plain : RING.Jagged, 0.24);
              this.burst(
                offset(ground, 0, 0.15),
                'Dust',
                6,
                0xc8a878,
                0.6,
                radius * (0.7 + i * 0.18),
                this.p.norm,
                2,
                0.5,
              );
            });
        } else {
          this.decal(
            to,
            heavy ? 'PixCrack' : 'Crack',
            radius * (heavy ? 1.4 : 1.2),
            heavy ? 0xffffff : 0x3a2a1a,
            1.4,
          );
          this.ring(to, 0.55, radius, color, 0.55, RING.Jagged, 0.29);
          if (!heavy) this.ring(to, 0.3, radius * 0.6, 0xffd8a0, 0.3, RING.Plain, 0.18);
        }
        this.burst(
          offset(ground, 0, 0.22),
          earth && !dust ? 'PixRock' : 'Dust',
          earth ? 20 : 13,
          dust ? 0xe6c490 : earth ? 0xdcc29d : 0xd5c8b6,
          1,
          6,
          this.p.norm,
          7,
          0.72,
        );
      }
    } else if (element === '水') {
      const ice = variant.includes('frost') || variant.includes('ice');
      this.ring(to, 0.4, radius, ice ? FROST : color, 0.68, ice ? RING.Runes : RING.Ripple, 0.34);
      this.p.ground.spawn({
        ...ground,
        shape: ice ? SHAPE.Flake : SHAPE.PixWaterSwirl,
        color: 0xa2e1ff,
        size: radius * 0.65,
        endSize: radius * 1.8,
        life: 0.68,
        rot: 0,
        spin: 2.8,
        fade: 0.77,
      });
      this.burst(
        offset(ground, 0, 0.34),
        ice ? 'FrostShard' : 'PixSplash',
        10,
        ice ? FROST : 0xffffff,
        0.9,
        4.3,
        this.p.norm,
        4,
        0.58,
      );
    } else {
      this.ring(to, 0.35, radius, 0xf6e5be, 0.64, RING.Ripple, 0.3);
      this.ring(to, 0.2, radius * 0.68, 0xf2df97, 0.45, RING.Plain, 0.2);
      this.burst(ground, 'Sound', 6, 0xffedbb, 1.0, 4, this.p.norm);
    }
    this.flash(offset(ground, 0, 0.45), color, Math.min(3.4, radius * 0.8), 0.22);
  }

  private impact(e: CombatEvent) {
    const { to, skill } = e,
      { element, variant, archetype } = skill,
      color = ELEMENT_COLOR[element];
    if (archetype === 'smite') {
      const floor = this.floor(to),
        spike = variant === 'rising-spike',
        n = spike ? 7 : 4;
      for (let i = 0; i < n; i++) {
        const angle = (i * TAU) / n,
          at = offset(
            floor,
            Math.cos(angle) * e.radius * 0.45,
            spike ? 0.3 : 2.9,
            Math.sin(angle) * e.radius * 0.45,
          );
        this.p.norm.spawn({
          ...at,
          shape: spike ? SHAPE.PixSpike : SHAPE.PixRock,
          color: 0xffffff,
          life: 0.63,
          size: spike ? 0.6 : 1.3,
          endSize: spike ? 2.7 : 0.65,
          vy: spike ? 3.6 : -6.2,
          rot: spike ? 0 : angle,
          gravity: spike ? 6 : 10,
          spin: spike ? 0 : 2,
        });
      }
      this.ring(to, 0.4, e.radius, color, 0.6, RING.Jagged, 0.26);
      this.burst(floor, 'Dust', 14, 0xd9b789, 0.85, 4, this.p.norm, 3, 0.72);
    } else if (variant === 'mud-glob') {
      this.decal(to, 'PixPuddle', 1.7, 0x956646, 0.8);
      this.burst(to, 'Drop', 8, MUD, 0.55, 3.4, this.p.norm, 6);
    } else if (element === '水') {
      const ice = variant.includes('ice') || variant.includes('frost');
      this.burst(to, ice ? 'FrostShard' : 'PixSplash', 7, ice ? FROST : 0xffffff, 0.82, 3.7, this.p.norm, 5);
      this.ring(to, 0.18, 1.65, ice ? FROST : color, 0.48, ice ? RING.Plain : RING.Ripple, 0.16, 0.85);
    } else if (element === '雷') {
      this.burst(to, 'PixBolt', 7, 0xffee99, 0.72, 4.2);
    } else {
      this.burst(
        to,
        element === '土' ? 'PixRock' : 'Star',
        7,
        color,
        0.62,
        3.8,
        element === '土' ? this.p.norm : this.p.add,
        3,
      );
    }
    this.flash(to, color, 1.8, 0.16);
  }

  private trail(e: CombatEvent) {
    const { from, to, skill } = e,
      { element, variant, archetype } = skill,
      color = ELEMENT_COLOR[element];
    if (element === '水' && variant !== 'mud-glob') {
      const icy = variant.includes('ice') || variant.includes('frost'),
        wave = archetype === 'wave',
        vortex = archetype === 'vortex';
      this.p.norm.spawn({
        ...from,
        shape: icy ? SHAPE.Flake : wave ? SHAPE.PixWave : vortex ? SHAPE.PixWaterSwirl : SHAPE.PixFoam,
        color: icy ? FROST : 0xffffff,
        life: 0.35,
        size: wave ? 1.5 : 0.68,
        endSize: 0.18,
        rot: 0,
        spin: vortex ? 4 : 0,
        vy: 0.3,
      });
      this.burst(to, icy ? 'FrostShard' : 'Bubble', 2, icy ? FROST : 0xc6f0ff, 0.4, 1.4, this.p.add, 1, 0.28);
    } else if (element === '土' || variant === 'mud-glob') {
      this.p.norm.spawn({
        ...from,
        shape: SHAPE.Drop,
        color: MUD,
        life: 0.46,
        size: 0.38,
        endSize: 0.09,
        vy: 0.4,
        gravity: 7,
        rot: 0,
      });
    } else if (element === '雷') {
      this.beams.lightning(offset(from, -0.32, 0.18), offset(to, 0.4, -0.17), 0xffdc40, 0.22, 3, 0.14);
      this.burst(to, 'Spark', 2, color, 0.49, 1.6);
    } else {
      this.burst(from, 'Twinkle', 2, 0xffe7a4, 0.55, 1.7);
    }
  }
}
