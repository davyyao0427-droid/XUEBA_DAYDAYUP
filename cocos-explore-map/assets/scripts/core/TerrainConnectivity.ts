import { TERRAIN } from './Constants';
import type { HeightGrid, Point } from './TerrainData';

export function nearestVertex(grid: HeightGrid, [x, z]: Point): number {
  const index = (value: number, origin: number) =>
    Math.min(grid.res, Math.max(0, Math.round((value - origin) / grid.cell)));
  return index(z, grid.origin[1]) * (grid.res + 1) + index(x, grid.origin[0]);
}

function bounds(grid: HeightGrid, limit: number) {
  const lo = grid.origin.map(v => Math.max(0, Math.ceil((-limit - v) / grid.cell)));
  const hi = grid.origin.map(v => Math.min(grid.res, Math.floor((limit - v) / grid.cell)));
  return { xmin: lo[0], xmax: hi[0], zmin: lo[1], zmax: hi[1] };
}

const DIRECTIONS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

export function terrainComponents(grid: HeightGrid, limit: number, spawn: Point) {
  const { xmin, xmax, zmin, zmax } = bounds(grid, limit);
  const stride = grid.res + 1;
  const labels = new Int32Array(stride * stride);
  const components: number[][] = [];
  function flood(start: number) {
    if (labels[start]) return;
    const vertices = [start];
    const label = components.push(vertices);
    labels[start] = label;
    for (let cursor = 0; cursor < vertices.length; cursor++) {
      const current = vertices[cursor];
      const x = current % stride;
      const z = Math.floor(current / stride);
      for (const [dx, dz] of DIRECTIONS) {
        const nx = x + dx, nz = z + dz;
        if (nx < xmin || nx > xmax || nz < zmin || nz > zmax) continue;
        const next = nz * stride + nx;
        if (labels[next] || Math.abs(grid.heights[next] - grid.heights[current]) > TERRAIN.maxStep) continue;
        labels[next] = label;
        vertices.push(next);
      }
    }
  }
  flood(nearestVertex(grid, spawn));
  for (let z = zmin; z <= zmax; z++) {
    for (let x = xmin; x <= xmax; x++) flood(z * stride + x);
  }
  return { components, labels, total: (xmax - xmin + 1) * (zmax - zmin + 1) };
}

function rampEndpoints(grid: HeightGrid, limit: number, plateau: number[], labels: Int32Array) {
  const { xmin, xmax, zmin, zmax } = bounds(grid, limit);
  const stride = grid.res + 1;
  const radius = Math.ceil(TERRAIN.rampSearch / grid.cell);
  let best = Infinity;
  let pair: [number, number] | undefined;
  // Preserve the source generator's candidate strides and score.
  for (let i = 0; i < plateau.length; i += 3) {
    const from = plateau[i];
    const x = from % stride, z = Math.floor(from / stride);
    for (let dz = -radius; dz <= radius; dz += 2) {
      for (let dx = -radius; dx <= radius; dx += 2) {
        const nx = x + dx, nz = z + dz;
        if (nx < xmin || nx > xmax || nz < zmin || nz > zmax) continue;
        const to = nz * stride + nx;
        if (labels[to] !== 1) continue;
        const run = Math.hypot(dx, dz) * grid.cell;
        const required = Math.abs(grid.heights[from] - grid.heights[to]) / TERRAIN.rampSlope;
        if (run < required || run < TERRAIN.minRampRun) continue;
        const score = run + (run - required) * 0.5;
        if (score < best) {
          best = score;
          pair = [from, to];
        }
      }
    }
  }
  return pair;
}

function carveRamp(grid: HeightGrid, from: number, to: number, limit: number) {
  const { xmin, xmax, zmin, zmax } = bounds(grid, limit);
  const stride = grid.res + 1;
  const ax = from % stride, az = Math.floor(from / stride);
  const bx = to % stride, bz = Math.floor(to / stride);
  const dx = bx - ax, dz = bz - az, lengthSquared = dx * dx + dz * dz;
  const h0 = grid.heights[from], dh = grid.heights[to] - h0;
  const width = TERRAIN.rampWidth / grid.cell, feather = TERRAIN.rampFeather / grid.cell;
  const margin = TERRAIN.rampMarginCells;
  for (let z = Math.max(zmin, Math.min(az, bz) - margin); z <= Math.min(zmax, Math.max(az, bz) + margin); z++) {
    for (let x = Math.max(xmin, Math.min(ax, bx) - margin); x <= Math.min(xmax, Math.max(ax, bx) + margin); x++) {
      const t = Math.max(-TERRAIN.rampOverhang, Math.min(1 + TERRAIN.rampOverhang,
        ((x - ax) * dx + (z - az) * dz) / lengthSquared));
      const distance = Math.hypot(ax + dx * t - x, az + dz * t - z);
      if (distance > width + feather) continue;
      const mix = 1 - Math.max(0, distance - width) / feather;
      const target = h0 + dh * Math.max(0, Math.min(1, t));
      const at = z * stride + x;
      grid.heights[at] += (target - grid.heights[at]) * mix;
    }
  }
}

export function reconnectPlateaus(grid: HeightGrid, limit: number, spawn: Point, originallyReachable: Uint8Array) {
  let result = terrainComponents(grid, limit, spawn);
  const reachableBefore = result.components[0].length;
  const ramps: {from: Point; to: Point; plateauCells: number; sourceReachableCells: number}[] = [];
  const point = (index: number): Point => [
    grid.origin[0] + (index % (grid.res + 1)) * grid.cell,
    grid.origin[1] + Math.floor(index / (grid.res + 1)) * grid.cell,
  ];
  for (;;) {
    const cut = result.components.slice(1)
      .filter(c => c.length >= TERRAIN.minPlateau && c.some(i => originallyReachable[i]))
      .sort((a, b) => b.length - a.length)[0];
    if (!cut) break;
    const endpoints = rampEndpoints(grid, limit, cut, result.labels);
    if (!endpoints || ramps.length >= TERRAIN.rampPasses) throw new Error('No valid ramp to a cut-off plateau');
    const [from, to] = endpoints;
    carveRamp(grid, from, to, limit);
    const next = terrainComponents(grid, limit, spawn);
    if (next.labels[from] !== 1 || next.components[0].length <= result.components[0].length) {
      throw new Error('Carved ramp did not reconnect its plateau');
    }
    ramps.push({ from: point(from), to: point(to), plateauCells: cut.length,
      sourceReachableCells: cut.filter(i => originallyReachable[i]).length });
    result = next;
  }
  return { total: result.total, reachableBefore, reachableAfter: result.components[0].length,
    largestRemaining: Math.max(0, ...result.components.slice(1).map(c => c.length)), ramps };
}
