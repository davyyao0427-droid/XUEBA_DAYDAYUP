import { _decorator, EffectAsset, Material, Texture2D, Vec4 } from 'cc';
import { FOREST_VIEW } from '../core/Constants';
import type { decodeGrid } from '../core/TerrainData';
import { ForestMeshView } from './ForestMeshView';

const { ccclass } = _decorator;

@ccclass('TerrainView')
export class TerrainView extends ForestMeshView {
  build(grid: ReturnType<typeof decodeGrid>, effect: EffectAsset, ground: Texture2D, cliff: Texture2D, path: Texture2D) {
    const { res, origin, cell, heights, pathMask } = grid;
    const positions: number[] = [], normals: number[] = [], uvs: number[] = [], colors: number[] = [], indices: number[] = [];
    const stride = res + 1;
    for (let row = 0; row <= res; row++) {
      const z = origin[1] + row * cell;
      for (let col = 0; col <= res; col++) {
        const x = origin[0] + col * cell, at = row * stride + col;
        const left = Math.max(0, col - 1), right = Math.min(res, col + 1);
        const back = Math.max(0, row - 1), front = Math.min(res, row + 1);
        const nx = (heights[row * stride + left] - heights[row * stride + right]) / ((right - left) * cell);
        const nz = (heights[back * stride + col] - heights[front * stride + col]) / ((front - back) * cell);
        const length = Math.hypot(nx, 1, nz);
        positions.push(x, heights[at], z);
        normals.push(nx / length, 1 / length, nz / length);
        uvs.push(x, z);
        colors.push(pathMask[at] / 255, 0, 0, 1);
        if (col < res && row < res) indices.push(at, at + stride, at + 1, at + 1, at + stride, at + stride + 1);
      }
    }
    const material = new Material();
    material.initialize({ effectAsset: effect });
    material.setProperty('groundMap', ground);
    material.setProperty('cliffMap', cliff);
    material.setProperty('pathMap', path);
    const density = FOREST_VIEW.texelsPerMetre;
    material.setProperty('uvScale', new Vec4(density / ground.width, density / cliff.width, density / path.width, density));
    this.draw({ positions, normals, uvs, colors, indices }, material);
  }
}
