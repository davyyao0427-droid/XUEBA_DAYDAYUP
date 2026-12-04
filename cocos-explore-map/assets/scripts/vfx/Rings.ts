import { Pc } from '../core/Pc';
import { InstanceBatch, tint, type WorldPoint } from './InstanceBatch';

export const RING = { Plain: 0, Dashed: 1, Ripple: 2, Runes: 3, Petals: 4, Jagged: 5, Flames: 6 } as const;

export class Rings {
  count = 0;
  private state: Float32Array;
  private readonly fields = 13;
  constructor(
    readonly batch: InstanceBatch,
    private random: Pc,
  ) {
    this.state = new Float32Array(batch.capacity * this.fields);
  }

  spawn(
    at: WorldPoint,
    inner: number,
    outer: number,
    color: number,
    life: number,
    style: number,
    thickness = 0.24,
    alpha = 1,
    hold = false,
    linear = false,
  ) {
    if (this.count >= this.batch.capacity || life <= 0) return;
    const s = this.state,
      i = this.count++ * this.fields;
    s[i] = at.x;
    s[i + 1] = at.y;
    s[i + 2] = at.z;
    s[i + 3] = inner;
    s[i + 4] = outer;
    s[i + 5] = thickness;
    s[i + 6] = s[i + 7] = life;
    s[i + 8] = color;
    s[i + 9] = style;
    s[i + 10] = this.random.range(0, Math.PI * 2);
    s[i + 11] = alpha;
    s[i + 12] = linear ? 2 : hold ? 1 : 0;
  }

  step(dt: number) {
    const s = this.state,
      data = this.batch.data;
    for (let slot = 0; slot < this.count; slot++) {
      const i = slot * this.fields;
      if ((s[i + 6] -= dt) <= 0) {
        const end = --this.count * this.fields;
        if (i !== end) s.copyWithin(i, end, end + this.fields);
        slot--;
        continue;
      }
      const age = 1 - s[i + 6] / s[i + 7],
        ease = s[i + 12] === 2 ? age : 1 - (1 - age) * (1 - age),
        hold = s[i + 12] > 0,
        out = slot * 12;
      data[out] = s[i];
      data[out + 1] = s[i + 1];
      data[out + 2] = s[i + 2];
      data[out + 3] = s[i + 3] + (s[i + 4] - s[i + 3]) * ease;
      tint(
        data,
        out + 4,
        s[i + 8],
        s[i + 11] * (age < 0.08 ? age / 0.08 : hold ? 1 : 1 - Math.max(0, (age - 0.45) / 0.55)),
      );
      data[out + 8] = s[i + 5] * (hold ? 1 : 1 - age * 0.45);
      data[out + 9] = s[i + 9];
      data[out + 10] = s[i + 10];
    }
    this.batch.upload(this.count);
  }
}
