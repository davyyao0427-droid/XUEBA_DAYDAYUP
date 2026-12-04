import type { Skill } from '../core/VfxMap';
import { Pc } from '../core/Pc';
import { SHAPE } from './CombatAtlas';
import { InstanceBatch, sprite, type WorldPoint } from './InstanceBatch';
import { projectileLook } from './SkillEffects';

export type VisibleShot = WorldPoint & {
  id: number;
  radius: number;
  vx?: number;
  vz?: number;
  skill: Pick<Skill, 'element' | 'archetype' | 'variant'>;
};
export type FxExtras = {
  orbs?: readonly (WorldPoint & { value: number })[];
  hostile?: readonly (WorldPoint & { radius: number; element?: string })[];
};

// Projectile positions and collision are owned by Combat / EnemyWorld. This view
// never advances those slots independently, so a rebound or hit has one position.
export class ProjectileView {
  private elapsed = 0;
  private stress: Float32Array | undefined;
  friendly = 0;
  hostile = 0;
  constructor(
    readonly shots: InstanceBatch,
    readonly gems: InstanceBatch,
    readonly details: InstanceBatch,
  ) {}

  stressAt(center: WorldPoint | null, height: (x: number, z: number) => number, random: Pc) {
    this.stress = undefined;
    if (!center) return;
    const state = (this.stress = new Float32Array(this.shots.capacity * 5));
    for (let n = 0; n < this.shots.capacity; n++) {
      const i = n * 5,
        a = random.range(0, Math.PI * 2),
        r = random.range(3, 21);
      state[i] = center.x + Math.cos(a) * r;
      state[i + 2] = center.z + Math.sin(a) * r;
      state[i + 1] = height(state[i], state[i + 2]) + random.range(0.3, 3);
      state[i + 3] = random.range(-0.9, 0.9);
      state[i + 4] = random.range(-0.9, 0.9);
    }
  }

  draw(dt: number, shots: readonly VisibleShot[], extras: FxExtras) {
    this.elapsed += dt;
    const data = this.shots.data;
    let count = 0,
      detailCount = 0;
    for (const p of shots) {
      if (count >= this.shots.capacity) break;
      const { skill } = p,
        wave = skill.archetype === 'wave',
        vortex = skill.archetype === 'vortex';
      const size = Math.max(wave ? 1.6 : 0.68, Math.min(vortex ? 3.5 : 2.45, p.radius * (vortex ? 3.8 : 2.3)));
      const color =
        skill.variant === 'mud-glob'
          ? 0xb78a53
          : skill.element === '水'
            ? 0xffffff
            : skill.element === '雷'
              ? 0xffea61
              : skill.element === '一般'
                ? 0xfff3b2
                : 0xecdbbc;
      const rotation = wave
        ? Math.sin(this.elapsed * 3 + p.id) * 0.08
        : vortex
          ? this.elapsed * 5
          : skill.archetype === 'homing'
            ? this.elapsed * 3.5
            : 0;
      sprite(data, count++, p.x, p.y, p.z, size, color, 0.97, projectileLook(skill), rotation, 0.06);
      if (skill.variant === 'water-beads') {
        const speed = Math.hypot(p.vx ?? 0, p.vz ?? 0) || 1,
          dx = (p.vx ?? 0) / speed,
          dz = (p.vz ?? 0) / speed;
        for (let bead = 3; bead >= 1; bead--) {
          sprite(
            this.details.data,
            detailCount++,
            p.x - dx * bead * size * 0.42,
            p.y + Math.sin(this.elapsed * 9 + bead * 1.3) * 0.05,
            p.z - dz * bead * size * 0.42,
            size * (1.05 - bead * 0.2),
            0xffffff,
            1 - bead * 0.12,
            SHAPE.PixWaterBall,
          );
        }
        sprite(
          this.details.data,
          detailCount++,
          p.x + dx * size * 0.15,
          p.y + size * 0.18,
          p.z + dz * size * 0.15,
          size * 0.5,
          0xffffff,
          1,
          SHAPE.PixFoam,
        );
      } else if (skill.variant === 'mud-glob') {
        sprite(
          this.details.data,
          detailCount++,
          p.x - 0.08,
          p.y + 0.08,
          p.z,
          size * 0.65,
          0xbf915c,
          0.96,
          SHAPE.Soft,
        );
      }
    }
    this.friendly = count;
    for (const p of extras.hostile ?? []) {
      if (count >= this.shots.capacity) break;
      sprite(
        data,
        count++,
        p.x,
        p.y,
        p.z,
        Math.max(0.7, p.radius * 2.6),
        0xff776e,
        1,
        SHAPE.StormCrystal,
        this.elapsed * 3,
        0.2,
      );
    }
    this.hostile = count - this.friendly;
    if (this.stress) {
      const states = this.stress,
        travel = Math.sin(this.elapsed * 1.7) * 1.55;
      for (let n = count; n < this.shots.capacity; n++) {
        const i = n * 5,
          shape = n % 3 === 0 ? SHAPE.PixWaterBall : n % 3 === 1 ? SHAPE.PixStar : SHAPE.PixRock;
        sprite(
          data,
          n,
          states[i] + travel * states[i + 3],
          states[i + 1],
          states[i + 2] + travel * states[i + 4],
          0.32,
          n % 2 ? 0xcdeaff : 0xffdc8a,
          0.87,
          shape,
          this.elapsed * 0.8,
          0,
        );
      }
      count = this.shots.capacity;
    }
    this.shots.upload(count);
    this.details.upload(detailCount);
    let gems = 0;
    for (const p of extras.orbs ?? []) {
      if (gems >= this.gems.capacity) break;
      const large = p.value >= 8,
        phase = p.x * 0.7 + p.z * 0.5;
      const size = (large ? 0.72 : 0.5) * (1 + Math.sin(this.elapsed * 3 + phase) * 0.06);
      sprite(
        this.gems.data,
        gems++,
        p.x,
        p.y + 0.13 + Math.sin(this.elapsed * 2.6 + phase) * 0.07,
        p.z,
        size,
        large ? 0xffdb61 : 0x53ffd6,
        1,
        SHAPE.Gem,
        Math.sin(this.elapsed * 2 + phase) * 0.12,
        0.27,
      );
    }
    this.gems.upload(gems);
  }
}
