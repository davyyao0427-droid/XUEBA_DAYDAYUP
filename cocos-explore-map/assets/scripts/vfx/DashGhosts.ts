import { Camera, EffectAsset, Node, Texture2D } from 'cc';
import { dirRow } from '../core/Direction';
import type { ActorSheet } from '../core/ActorAnimation';
import { InstanceBatch, sprite, type WorldPoint } from './InstanceBatch';

type Ghost = {
  x: number;
  y: number;
  z: number;
  color: number;
  remaining: number;
  duration: number;
  rect: readonly number[];
};
export class DashGhosts {
  private batch: InstanceBatch;
  private active: Ghost[] = [];
  private free: Ghost[] = [];
  constructor(
    node: Node,
    effect: EffectAsset,
    private texture: Texture2D,
    private sheet: ActorSheet,
    private camera: Camera,
    private height: (x: number, z: number) => number,
  ) {
    this.batch = new InstanceBatch(node, effect, texture, 96, 'ghost', false, 8);
  }

  emit(a: WorldPoint, b: WorldPoint, color: number) {
    const fwd = this.camera.node.forward,
      yaw = Math.atan2(-fwd.x, -fwd.z);
    const row = this.sheet.rows[dirRow(b.x - a.x, b.z - a.z, yaw)];
    const clip = row.attack?.length ? row.attack : row.walk;
    for (let i = 1; i <= 5 && this.active.length < this.batch.capacity; i++) {
      const fraction = i / 5,
        x = a.x + (b.x - a.x) * fraction,
        z = a.z + (b.z - a.z) * fraction;
      const life = 0.35 + fraction * 0.15,
        frame = clip[Math.min(clip.length - 1, Math.floor(fraction * (clip.length - 1)))];
      const ghost = this.free.pop() ?? ({} as Ghost);
      Object.assign(ghost, {
        x,
        y: this.height(x, z) + (this.sheet.anchor[1] - this.sheet.frameSize[1] / 2) * this.sheet.metresPerPixel,
        z,
        color,
        remaining: life,
        duration: life,
        rect: frame.rect,
      });
      this.active.push(ghost);
    }
  }

  step(dt: number) {
    let count = 0;
    for (let i = this.active.length - 1; i >= 0; i--) {
      const g = this.active[i];
      if ((g.remaining -= dt) <= 0) {
        this.free.push(g);
        this.active[i] = this.active[this.active.length - 1];
        this.active.pop();
        continue;
      }
      const data = this.batch.data,
        idx = count * 12;
      sprite(
        data,
        count++,
        g.x,
        g.y,
        g.z,
        this.sheet.frameSize[1] * this.sheet.metresPerPixel,
        g.color,
        (0.62 * g.remaining) / g.duration,
        0,
      );
      data[idx + 8] = g.rect[0] / this.texture.width;
      data[idx + 9] = g.rect[1] / this.texture.height;
      data[idx + 10] = g.rect[2] / this.texture.width;
      data[idx + 11] = g.rect[3] / this.texture.height;
    }
    this.batch.upload(count);
  }

  get count() {
    return this.active.length;
  }
  dispose() {
    this.batch.dispose();
  }
}
