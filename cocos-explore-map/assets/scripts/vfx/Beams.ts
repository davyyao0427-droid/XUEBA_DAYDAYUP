import { COMBAT_VFX } from '../core/Constants';
import { Pc } from '../core/Pc';
import { InstanceBatch, tint, type WorldPoint } from './InstanceBatch';

export class Beams {
  count = 0;
  private state: Float32Array;
  private readonly fields = 12;
  constructor(
    readonly batch: InstanceBatch,
    private random: Pc,
  ) {
    this.state = new Float32Array(batch.capacity * this.fields);
  }

  line(a: WorldPoint, b: WorldPoint, width: number, color: number, life: number, alpha = 1) {
    if (this.count >= this.batch.capacity || life <= 0) return;
    const i = this.count++ * this.fields,
      s = this.state;
    s[i] = a.x;
    s[i + 1] = a.y;
    s[i + 2] = a.z;
    s[i + 3] = width;
    s[i + 4] = b.x;
    s[i + 5] = b.y;
    s[i + 6] = b.z;
    s[i + 7] = alpha;
    s[i + 8] = color;
    s[i + 9] = s[i + 10] = life;
    s[i + 11] = life <= 0.06 ? 1 : 0;
  }

  lightning(a: WorldPoint, b: WorldPoint, color: number, width = 0.35, segments = 6, life = 0.18) {
    const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    let start = a;
    for (let n = 1; n <= segments; n++) {
      const t = n / segments,
        spread = n === segments ? 0 : length * COMBAT_VFX.lightningJitter;
      const end = {
        x: a.x + (b.x - a.x) * t + this.random.range(-spread, spread),
        y: a.y + (b.y - a.y) * t + this.random.range(-spread, spread),
        z: a.z + (b.z - a.z) * t + this.random.range(-spread, spread),
      };
      this.line(start, end, Math.min(width * 0.75, 0.5), color, life);
      start = end;
    }
  }

  step(dt: number) {
    const s = this.state,
      data = this.batch.data;
    for (let slot = 0; slot < this.count; slot++) {
      const i = slot * this.fields,
        once = s[i + 11] > 0;
      if (dt > 0 && (once ? s[i + 11]++ >= 2 : (s[i + 9] -= dt) <= 0)) {
        const end = --this.count * this.fields;
        if (i !== end) s.copyWithin(i, end, end + this.fields);
        slot--;
        continue;
      }
      const life = once ? 1 : s[i + 9] / s[i + 10],
        out = slot * 12;
      data[out] = s[i];
      data[out + 1] = s[i + 1];
      data[out + 2] = s[i + 2];
      data[out + 3] = s[i + 3] * (0.4 + 0.6 * life);
      data[out + 4] = s[i + 4];
      data[out + 5] = s[i + 5];
      data[out + 6] = s[i + 6];
      data[out + 7] = s[i + 7];
      tint(data, out + 8, s[i + 8], Math.min(1, life * 2));
    }
    this.batch.upload(this.count);
  }
}
