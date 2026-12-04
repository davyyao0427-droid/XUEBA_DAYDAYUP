import { MOTOR, TERRAIN } from './Constants';
import type { ForestMap, HeightGrid } from './TerrainData';

export function minimapHeading(yaw: number, northUp: boolean) {
  // Yaw zero looks towards −Z. Cocos UI has +Y up, the source canvas has +Y down.
  const angle = northUp ? 0 : -yaw;
  return { cos: Math.cos(angle), sin: Math.sin(angle), degrees: angle * 180 / Math.PI,
    arrowDegrees: northUp ? yaw * 180 / Math.PI : 0 };
}

export function minimapOffset(dx: number, dz: number, h: ReturnType<typeof minimapHeading>, scale = 1, out = { x: 0, y: 0 }) {
  out.x = (dx * h.cos + dz * h.sin) * scale;
  out.y = (dx * h.sin - dz * h.cos) * scale;
  return out;
}

export type MinimapGrid = HeightGrid & { pathMask: Uint8Array };

// Sample once at the original grid vertices. Rows run from north (−Z) to south (+Z),
// matching SpriteFrame's top-to-bottom image rows. Native qM also shades from local gradients.
export function minimapTerrain(grid: MinimapGrid, ponds: ForestMap['ponds'], walkLimit: number) {
  const { res, cell, origin, heights, pathMask } = grid;
  const stride = res + 1, pixels = new Uint8Array(stride * stride * 4);
  const wet = ponds.map(p => ({ ...p, radius2: (p.r * TERRAIN.pondExtent) ** 2 }));
  let low = Infinity, high = -Infinity;
  for (let row = 0; row < stride; row++) {
    if (Math.abs(origin[1] + row * cell) > walkLimit) continue;
    for (let col = 0; col < stride; col++) {
      if (Math.abs(origin[0] + col * cell) > walkLimit) continue;
      const height = heights[row * stride + col];
      low = Math.min(low, height); high = Math.max(high, height);
    }
  }
  for (let row = 0; row < stride; row++) {
    const z = origin[1] + row * cell;
    for (let col = 0; col < stride; col++) {
      const x = origin[0] + col * cell, at = row * stride + col, height = heights[at];
      const dx = heights[row * stride + Math.min(res, col + 1)] - heights[row * stride + Math.max(0, col - 1)];
      const dz = heights[Math.min(res, row + 1) * stride + col] - heights[Math.max(0, row - 1) * stride + col];
      const band = Math.min(1, Math.max(0, (height - low) / Math.max(1, high - low)));
      const cliff = Math.min(1, Math.max(0, Math.hypot(dx, dz) / (cell * 1.6) - .45));
      const shade = Math.max(.63, Math.min(1.26, 1 - (dx + dz) * .12 / cell));
      let r = (57 + 53 * band + 22 * cliff) * shade;
      let g = (88 + 37 * band - 15 * cliff) * shade;
      let b = (74 + 12 * band + 3 * cliff) * shade;
      const path = Math.min(1, pathMask[at] / 255); // Same path mask as TerrainView.
      r += (173 - r) * path; g += (150 - g) * path; b += (103 - b) * path;
      for (const pond of wet) {
        const depth = pond.level - height;
        if (depth <= MOTOR.shallowDepth || (x - pond.x) ** 2 + (z - pond.z) ** 2 >= pond.radius2) continue;
        const shallows = Math.max(0, 1 - depth / MOTOR.deepDepth);
        r = 47 + 46 * shallows; g = 112 + 38 * shallows; b = 131 + 22 * shallows;
        break;
      }
      const outside = Math.max(Math.abs(x), Math.abs(z)) > walkLimit ? .68 : 1;
      pixels[at * 4] = Math.round(r * outside); pixels[at * 4 + 1] = Math.round(g * outside);
      pixels[at * 4 + 2] = Math.round(b * outside); pixels[at * 4 + 3] = 255;
    }
  }
  return pixels;
}
