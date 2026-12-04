import { _decorator, EffectAsset, gfx, Material, Node, Texture2D, Vec3, Vec4 } from 'cc';
import type { ForestMap } from '../core/TerrainData';
import { ForestMeshView } from './ForestMeshView';

const { ccclass } = _decorator;

@ccclass('PropsView')
export class PropsView extends ForestMeshView {
  private target: Node | null = null;
  private targetPosition = new Vec4(0, 0, 0, 1);

  build(props: ForestMap['props'], effect: EffectAsset, atlas: Texture2D, target: Node) {
    if (!props.length) return;
    this.target = target;
    const positions: number[] = [], corners: number[] = [], uvs: number[] = [], indices: number[] = [];
    const minPos = new Vec3(Infinity, Infinity, Infinity), maxPos = new Vec3(-Infinity, -Infinity, -Infinity);
    for (const { x, y, z, w, h, uv } of props) {
      const first = positions.length / 3, half = w / 2;
      for (let i = 0; i < 4; i++) positions.push(x, y, z);
      corners.push(-half, 0, w, h, half, 0, w, h, -half, h, w, h, half, h, w, h);
      // Exported V starts at the bottom of the image. Cocos imports PNGs top-first.
      const [left, bottom, right, top] = uv;
      uvs.push(left, 1 - bottom, right, 1 - bottom, left, 1 - top, right, 1 - top);
      indices.push(first, first + 1, first + 2, first + 2, first + 1, first + 3);
      minPos.set(Math.min(minPos.x, x - half), Math.min(minPos.y, y), Math.min(minPos.z, z - half));
      maxPos.set(Math.max(maxPos.x, x + half), Math.max(maxPos.y, y + h), Math.max(maxPos.z, z + half));
    }
    const material = new Material();
    material.initialize({ effectAsset: effect });
    material.setProperty('atlasMap', atlas);
    const customAttributes = [{ attr: new gfx.Attribute('a_corner', gfx.Format.RGBA32F), values: corners }];
    this.draw({ positions, uvs, indices, customAttributes, minPos, maxPos }, material);
    this.lateUpdate();
  }

  protected lateUpdate() {
    if (!this.target || !this.material) return;
    const { x, y, z } = this.target.worldPosition;
    if (x === this.targetPosition.x && y === this.targetPosition.y && z === this.targetPosition.z) return;
    this.material.setProperty('viewerTarget', this.targetPosition.set(x, y, z, 1));
  }
}
