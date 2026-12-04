import { TERRAIN } from './Constants';
import { reconnectPlateaus, terrainComponents } from './TerrainConnectivity';

export type Point = [number, number];
type Position = { x: number; z: number };
type Circle = Position & { r: number };
type Pond = Circle & { level: number };
type Collider = Circle & { h: number };
type Landmark = Circle & { kind: string };
type Routes = { nodes: (Position & {id: string; name: string})[]; paths: Point[][] };
type Prop = Position & { kind: string; y: number; w: number; h: number; uv: number[] };
type PlacedProp = Prop & { visualH: number; colliderR: number; colliderTop: number; jumpable: boolean; landmark?: string };
type HeightRules = Record<string, { rule: 'height' | 'tall'; nominalVisualH: number }>;

type GridGeometry = { res: number; cell: number; origin: Point };
export type HeightGrid = GridGeometry & { heights: Float32Array };
type EncodedGrid = GridGeometry & { heights: string; pathMask: string };
export type ForestMap = Omit<ReturnType<typeof cropForest>, 'grid'> & { grid: EncodedGrid };
type Source = {
  biome: string; seed: number; world: number; res: number; cell: number; play: number; walkLim: number;
  heights: Float32Array; wallNoise: Float32Array; pathMask: Float32Array; spawn: [number, number, number];
  props: Prop[]; ponds: Pond[]; landmarks: Landmark[]; massifs: Circle[]; colliders: Collider[];
  educationAdventureRoutes: Routes; lighting: {sunDir: number[]; sunColor: string; fog: number[]};
};

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

export function decodeGrid(grid: EncodedGrid): HeightGrid & {pathMask: Uint8Array} {
  const bytes = (s: string) => Uint8Array.from(atob(s), ch => ch.charCodeAt(0));
  const count = (grid.res + 1) ** 2;
  const packed = bytes(grid.heights), pathMask = bytes(grid.pathMask);
  if (packed.length !== count * 4 || pathMask.length !== count) throw new Error('Invalid terrain array length');
  const view = new DataView(packed.buffer);
  const heights = Float32Array.from({ length: count }, (_, i) => view.getFloat32(i * 4, true));
  return { res: grid.res, origin: grid.origin, cell: grid.cell, heights, pathMask };
}

export function sampleHeight(grid: HeightGrid, x: number, z: number): number {
  const gx = clamp((x - grid.origin[0]) / grid.cell, 0, grid.res);
  const gz = clamp((z - grid.origin[1]) / grid.cell, 0, grid.res);
  const ix = Math.min(grid.res - 1, Math.floor(gx)), iz = Math.min(grid.res - 1, Math.floor(gz));
  const fx = gx - ix, fz = gz - iz, stride = grid.res + 1;
  const at = iz * stride + ix, h = grid.heights;
  return (h[at] * (1 - fx) + h[at + 1] * fx) * (1 - fz)
    + (h[at + stride] * (1 - fx) + h[at + stride + 1] * fx) * fz;
}

export function wallLift(distance: number, noise: number, ridgeMin: number, ridgeMax: number): number {
  const t = clamp((distance - TERRAIN.wallStart) / (TERRAIN.wallEnd - TERRAIN.wallStart), 0, 1);
  const n = ridgeMax > ridgeMin ? clamp((noise - ridgeMin) / (ridgeMax - ridgeMin), 0, 1) : 0.5;
  return t * t * (3 - 2 * t) * (TERRAIN.minWallLift + (TERRAIN.maxWallLift - TERRAIN.minWallLift) * n);
}

export function findCropCenter(spawn: Point, route: Point[], ponds: Circle[], sourceLimit: number): Point {
  // Valid centres form a rectangle for each required node or complete pond. Project
  // spawn onto their intersection for each pond pair to find the true minimum shift.
  const limit = TERRAIN.walkLimit, margin = sourceLimit - limit;
  const required = [spawn, ...route];
  const xmin = Math.max(-margin, ...required.map(p => p[0] - limit));
  const xmax = Math.min(margin, ...required.map(p => p[0] + limit));
  const zmin = Math.max(-margin, ...required.map(p => p[1] - limit));
  const zmax = Math.min(margin, ...required.map(p => p[1] + limit));
  let best: Point | undefined, distance = Infinity;
  for (let i = 0; i < ponds.length; i++) {
    for (const b of ponds.slice(i + 1)) {
      const a = ponds[i];
      const ra = limit - a.r * TERRAIN.pondExtent, rb = limit - b.r * TERRAIN.pondExtent;
      const xl = Math.max(xmin, a.x - ra, b.x - rb), xr = Math.min(xmax, a.x + ra, b.x + rb);
      const zl = Math.max(zmin, a.z - ra, b.z - rb), zr = Math.min(zmax, a.z + ra, b.z + rb);
      if (xl > xr || zl > zr) continue;
      const p: Point = [clamp(spawn[0], xl, xr), clamp(spawn[1], zl, zr)];
      const shift = Math.hypot(p[0] - spawn[0], p[1] - spawn[1]);
      if (shift < distance) { best = p; distance = shift; }
    }
  }
  if (!best || distance > TERRAIN.maxShift) throw new Error('Required routes and ponds exceed the crop shift limit');
  return best;
}

function cropGrid(raw: Source, center: Point, sourceGrid: HeightGrid, spawn: Point) {
  const { cell } = raw;
  const res = Math.ceil(TERRAIN.gridHalfSize * 2 / cell);
  const sourceStart: Point = [0, 0], origin: Point = [0, 0];
  for (const axis of [0, 1]) {
    sourceStart[axis] = Math.round((center[axis] + raw.world / 2) / cell - res / 2);
    origin[axis] = sourceStart[axis] * cell - raw.world / 2 - center[axis];
    if (sourceStart[axis] < 0 || sourceStart[axis] + res > raw.res) throw new Error('Crop exceeds source mesh');
  }
  const size = (res + 1) ** 2;
  const grid = { res, cell, origin, heights: new Float32Array(size), pathMask: new Uint8Array(size) };
  const sourceLabels = terrainComponents(sourceGrid, raw.walkLim, [raw.spawn[0], raw.spawn[2]]).labels;
  const originallyReachable = new Uint8Array(size);
  const sourceIndex = (x: number, z: number) => (sourceStart[1] + z) * (raw.res + 1) + sourceStart[0] + x;
  const distance = (x: number, z: number) => Math.max(Math.abs(origin[0] + x * cell), Math.abs(origin[1] + z * cell));
  let noiseMin = Infinity, noiseMax = -Infinity;
  for (let z = 0; z <= res; z++) {
    for (let x = 0; x <= res; x++) {
      if (distance(x, z) < TERRAIN.wallEnd) continue;
      const value = raw.wallNoise[sourceIndex(x, z)];
      noiseMin = Math.min(noiseMin, value);
      noiseMax = Math.max(noiseMax, value);
    }
  }
  if (!Number.isFinite(noiseMin + noiseMax)) throw new Error('No source noise on the outer rim');
  for (let z = 0; z <= res; z++) {
    for (let x = 0; x <= res; x++) {
      const src = sourceIndex(x, z), dest = z * (res + 1) + x;
      grid.heights[dest] = raw.heights[src] + wallLift(distance(x, z), raw.wallNoise[src], noiseMin, noiseMax);
      grid.pathMask[dest] = Math.round(clamp(raw.pathMask[src], 0, 1) * 255);
      originallyReachable[dest] = Number(sourceLabels[src] === 1);
    }
  }
  const connectivity = reconnectPlateaus(grid, TERRAIN.walkLimit, spawn, originallyReachable);
  const wall = { start: TERRAIN.wallStart, end: TERRAIN.wallEnd, minLift: TERRAIN.minWallLift,
    maxLift: TERRAIN.maxWallLift, noiseMin, noiseMax };
  return { grid, connectivity, sourceStart, wall };
}

function intersects(x: number, z: number, r: number, xmin: number, xmax: number, zmin: number, zmax: number) {
  return Math.hypot(x - clamp(x, xmin, xmax), z - clamp(z, zmin, zmax)) <= r;
}

function cropProps(raw: Source, rules: HeightRules, center: Point, grid: HeightGrid, original: HeightGrid) {
  // Render instances store float32 positions; native collision centres are doubles.
  const key = (p: Position) => Math.fround(p.x) + ',' + Math.fround(p.z);
  const circles = new Map(raw.colliders.map(p => [key(p), p]));
  const sites = new Map(raw.landmarks.filter(l => l.kind !== 'pond').map(l => [key(l), l.kind]));
  const props: PlacedProp[] = [];
  const colliders: (Collider & { propIndex?: number })[] = [];
  const width = grid.res * grid.cell;
  for (const source of raw.props) {
    const x = source.x - center[0], z = source.z - center[1];
    const native = circles.get(key(source));
    if (native) circles.delete(key(source));
    if (x < grid.origin[0] || x > grid.origin[0] + width || z < grid.origin[1] || z > grid.origin[1] + width) continue;
    const rule = rules[source.kind];
    if (!rule) throw new Error('Unclassified forest sprite: ' + source.kind);
    const landmark = sites.get(key(source));
    const ground = sampleHeight(grid, x, z);
    const visualH = source.h;
    const jumpable = !landmark && rule.rule === 'height' && visualH < TERRAIN.jumpableHeight;
    const colliderTop = ground + (jumpable ? visualH : (landmark ? TERRAIN.landmarkTop : TERRAIN.propTop));
    const colliderR = native?.r ?? 0;
    if (native) {
      colliders.push({ x, z, r: colliderR, h: colliderTop, propIndex: props.length });
    }
    props.push({ ...source, x, z, y: ground + source.y - sampleHeight(original, source.x, source.z),
      visualH, colliderR, colliderTop, jumpable, landmark });
  }
  // Preserve native stand-alone colliders if a future dump includes route markers.
  for (const native of circles.values()) {
    const x = native.x - center[0], z = native.z - center[1];
    if (!intersects(x, z, native.r, grid.origin[0], grid.origin[0] + width, grid.origin[1], grid.origin[1] + width)) continue;
    const h = native.h + sampleHeight(grid, x, z) - sampleHeight(original, native.x, native.z);
    colliders.push({ x, z, r: native.r, h });
  }
  return { props, colliders };
}

export function cropForest(raw: Source, rules: HeightRules) {
  const route = raw.educationAdventureRoutes;
  if (!route || !raw.pathMask.some(v => v > 0)) throw new Error('Missing education routes or path mask');
  const points: Point[] = route.nodes.map(n => [n.x, n.z]);
  const sourceSpawn: Point = [raw.spawn[0], raw.spawn[2]];
  const center = findCropCenter(sourceSpawn, points.concat(...route.paths), raw.ponds, raw.walkLim);
  const localPoint = ([x, z]: Point): Point => [x - center[0], z - center[1]];
  const local = <T extends Position>(p: T) => ({ ...p, x: p.x - center[0], z: p.z - center[1] });
  const spawn = localPoint(sourceSpawn);
  const original: HeightGrid = { res: raw.res, cell: raw.cell, origin: [-raw.world / 2, -raw.world / 2], heights: raw.heights };
  const { grid, connectivity, sourceStart, wall } = cropGrid(raw, center, original, spawn);
  const [xmin, zmin] = grid.origin, span = grid.cell * grid.res;
  const inMesh = (p: Circle, extent = 1) => intersects(p.x, p.z, p.r * extent, xmin, xmin + span, zmin, zmin + span);
  const lim = TERRAIN.walkLimit;
  const ponds = raw.ponds.map(local).filter(p => inMesh(p, TERRAIN.pondExtent)).map(p => {
    const radius = p.r * TERRAIN.pondExtent;
    const inside = Math.max(Math.abs(p.x), Math.abs(p.z)) + radius <= lim;
    const coverage = inside ? 'complete' : (intersects(p.x, p.z, radius, -lim, lim, -lim, lim) ? 'partial' : 'rim');
    return { ...p, coverage };
  });
  const { props, colliders } = cropProps(raw, rules, center, grid, original);
  return {
    version: 1, biome: raw.biome, seed: raw.seed,
    source: { world: raw.world, res: raw.res, cell: raw.cell, play: raw.play, walkLim: raw.walkLim },
    crop: { center, shift: [center[0] - sourceSpawn[0], center[1] - sourceSpawn[1]], play: TERRAIN.play,
      walkLim: lim, sourceStart, wall },
    grid, spawn: [spawn[0], sampleHeight(grid, ...spawn), spawn[1]], ponds, props, colliders,
    landmarks: raw.landmarks.map(local).filter(p => inMesh(p)), massifs: raw.massifs.map(local).filter(p => inMesh(p)),
    routes: { nodes: route.nodes.map(local), paths: route.paths.map(path => path.map(localPoint)) },
    lighting: raw.lighting, connectivity,
  };
}
