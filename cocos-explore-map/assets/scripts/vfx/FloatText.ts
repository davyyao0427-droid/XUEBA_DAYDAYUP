import { COMBAT_VFX } from '../core/Constants';
import { Pc } from '../core/Pc';
import { GLYPHS } from './CombatAtlas';
import { InstanceBatch, sprite, type WorldPoint } from './InstanceBatch';

export class FloatText {
  private active: {
    x: number;
    y: number;
    z: number;
    vy: number;
    text: string;
    life: number;
    color: number;
    size: number;
  }[] = [];
  private free: typeof this.active = [];
  constructor(
    readonly batch: InstanceBatch,
    private random: Pc,
  ) {}

  number(at: WorldPoint, damage: number, critical: boolean, player: boolean) {
    if (this.active.length >= COMBAT_VFX.numbers) return;
    const item = this.free.pop() ?? { x: 0, y: 0, z: 0, vy: 0, text: '', life: 0, color: 0, size: 0 };
    item.x = at.x + this.random.range(-0.28, 0.28);
    item.y = at.y;
    item.z = at.z + this.random.range(-0.28, 0.28);
    item.vy = COMBAT_VFX.numberRise;
    item.life = COMBAT_VFX.numberLife;
    item.text = (player ? '-' : '') + Math.max(0, Math.round(damage)) + (critical ? '!' : '');
    item.color = player ? 0xff8074 : critical ? 0xffdf65 : 0xfff7de;
    item.size = critical ? 0.95 : 0.73;
    this.active.push(item);
  }

  step(dt: number) {
    let count = 0;
    for (let i = this.active.length - 1; i >= 0; i--) {
      const text = this.active[i];
      if ((text.life -= dt) <= 0) {
        this.free.push(text);
        this.active[i] = this.active[this.active.length - 1];
        this.active.pop();
        continue;
      }
      text.y += text.vy * dt;
      text.vy *= Math.exp(-COMBAT_VFX.numberDrag * dt);
      const age = 1 - text.life / COMBAT_VFX.numberLife;
      const size = text.size * (age < 0.12 ? 1 + (1 - age / 0.12) * 0.7 : 1),
        alpha = age > 0.7 ? (1 - age) / 0.3 : 1;
      for (let g = 0; g < text.text.length && count < this.batch.capacity; g++) {
        const glyph = GLYPHS.indexOf(text.text[g]);
        if (glyph < 0) continue;
        sprite(
          this.batch.data,
          count++,
          text.x,
          text.y,
          text.z,
          size,
          text.color,
          alpha,
          glyph,
          0,
          0,
          (g - (text.text.length - 1) / 2) * size * 0.57,
        );
      }
    }
    this.batch.upload(count);
  }
}
