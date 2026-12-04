import { COMBAT_VFX } from '../core/Constants';
import type { ParticleBudget } from '../game/ForestQuality';
import { Pc } from '../core/Pc';
import { InstanceBatch, tint, type WorldPoint } from './InstanceBatch';

export type ParticleOptions = WorldPoint & {
  vx?: number;
  vy?: number;
  vz?: number;
  life: number;
  size: number;
  endSize?: number;
  rot?: number;
  spin?: number;
  gravity?: number;
  drag?: number;
  color: number;
  endColor?: number;
  shape: number;
  glow?: number;
  fade?: number;
};

// Packed CPU state is separate from the 12 floats consumed by the GPU. Slots
// [0,count) are live. Removal swaps in the last slot, without shifting a pool.
export class Particles {
  count = 0;
  private state: Float32Array;
  private readonly fields = 19;

  constructor(
    readonly batch: InstanceBatch,
    readonly random: Pc,
    private readonly budget?: ParticleBudget,
  ) {
    this.state = new Float32Array(batch.capacity * this.fields);
  }

  spawn(p: ParticleOptions, age = 0) {
    if (this.count >= this.batch.capacity || p.life <= 0 || (this.budget && !this.budget.reserve())) return false;
    const s = this.state,
      i = this.count++ * this.fields;
    s[i] = p.x;
    s[i + 1] = p.y;
    s[i + 2] = p.z;
    s[i + 3] = p.vx ?? 0;
    s[i + 4] = p.vy ?? 0;
    s[i + 5] = p.vz ?? 0;
    s[i + 6] = p.life * (1 - age);
    s[i + 7] = p.life;
    s[i + 8] = p.size;
    s[i + 9] = p.endSize ?? p.size * 0.2;
    s[i + 10] = p.rot ?? this.random.range(0, Math.PI * 2);
    s[i + 11] = p.spin ?? 0;
    s[i + 12] = p.gravity ?? 0;
    s[i + 13] = p.drag ?? 0;
    s[i + 14] = p.color;
    s[i + 15] = p.endColor ?? p.color;
    s[i + 16] = p.shape;
    s[i + 17] = p.glow ?? 0;
    s[i + 18] = p.fade ?? 1;
    return true;
  }

  clear() {
    this.budget?.release(this.count);
    this.count = 0;
  }

  step(dt: number) {
    const s = this.state,
      data = this.batch.data;
    for (let slot = 0; slot < this.count; slot++) {
      const i = slot * this.fields;
      s[i + 6] -= dt;
      if (s[i + 6] <= 0) {
        this.budget?.release();
        const end = --this.count * this.fields;
        if (end !== i) s.copyWithin(i, end, end + this.fields);
        slot--;
        continue;
      }
      const drag = s[i + 13] ? Math.exp(-s[i + 13] * dt) : 1;
      s[i + 3] *= drag;
      s[i + 4] = s[i + 4] * drag - s[i + 12] * dt;
      s[i + 5] *= drag;
      s[i] += s[i + 3] * dt;
      s[i + 1] += s[i + 4] * dt;
      s[i + 2] += s[i + 5] * dt;
      s[i + 10] += s[i + 11] * dt;
      const age = 1 - s[i + 6] / s[i + 7],
        out = slot * 12;
      data[out] = s[i];
      data[out + 1] = s[i + 1];
      data[out + 2] = s[i + 2];
      data[out + 3] = s[i + 8] + (s[i + 9] - s[i + 8]) * age;
      const alpha =
        age < COMBAT_VFX.particleFadeIn
          ? age / COMBAT_VFX.particleFadeIn
          : 1 -
            Math.pow(
              Math.max(0, (age - COMBAT_VFX.particleFadeOut) / (1 - COMBAT_VFX.particleFadeOut)),
              COMBAT_VFX.particleFadePower,
            );
      const first = s[i + 14] | 0,
        last = s[i + 15] | 0;
      tint(data, out + 4, first, alpha * s[i + 18]);
      if (first !== last) {
        data[out + 4] += ((((last >>> 16) & 255) - ((first >>> 16) & 255)) * age) / 255;
        data[out + 5] += ((((last >>> 8) & 255) - ((first >>> 8) & 255)) * age) / 255;
        data[out + 6] += (((last & 255) - (first & 255)) * age) / 255;
      }
      data[out + 8] = s[i + 16];
      data[out + 9] = s[i + 10];
      data[out + 10] = s[i + 17];
    }
    this.batch.upload(this.count);
  }
}
