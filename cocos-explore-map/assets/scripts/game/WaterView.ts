import { _decorator, EffectAsset, Material } from 'cc';
import { TERRAIN } from '../core/Constants';
import type { ForestMap, HeightGrid } from '../core/TerrainData';
import { ForestMeshView } from './ForestMeshView';

const { ccclass } = _decorator;

@ccclass('WaterView')
export class WaterView extends ForestMeshView {
  build(grid: HeightGrid, ponds: ForestMap['ponds'], effect: EffectAsset) {
    const { origin, cell, res, heights } = grid;
    const positions: number[] = [], uvs: number[] = [], colors: number[] = [], indices: number[] = [];
    for (const pond of ponds) {
      // Use the terrain's own triangles. Interpolated depth is zero on the
      // shoreline, even for a pond cut by the crop or buried by its raised rim.
      const radius = pond.r * TERRAIN.pondExtent;
      const minCol = Math.max(0, Math.floor((pond.x - radius - origin[0]) / cell));
      const maxCol = Math.min(res, Math.ceil((pond.x + radius - origin[0]) / cell));
      const minRow = Math.max(0, Math.floor((pond.z - radius - origin[1]) / cell));
      const maxRow = Math.min(res, Math.ceil((pond.z + radius - origin[1]) / cell));
      const first = positions.length / 3, stride = maxCol - minCol + 1;
      for (let row = minRow; row <= maxRow; row++) {
        for (let col = minCol; col <= maxCol; col++) {
          const x = origin[0] + col * cell, z = origin[1] + row * cell;
          const depth = pond.level - heights[row * (res + 1) + col];
          positions.push(x, pond.level, z);
          uvs.push((x - pond.x) / radius, (z - pond.z) / radius);
          colors.push(depth, 0, 0, 1);
          if (row < maxRow && col < maxCol) {
            const at = first + (row - minRow) * stride + col - minCol;
            indices.push(at, at + stride, at + 1, at + 1, at + stride, at + stride + 1);
          }
        }
      }
    }
    if (!indices.length) return;
    const material = new Material();
    material.initialize({ effectAsset: effect });
    this.draw({ positions, uvs, colors, indices }, material);
  }
}
