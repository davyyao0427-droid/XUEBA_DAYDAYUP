import { MOTOR, PAD, SITES, TERRAIN } from './Constants';
import { Pc } from './Pc';
import { sampleHeight, type HeightGrid, type ForestMap } from './TerrainData';
import type { Position } from './Collision';

export type Kind =
  | 'chest'
  | 'freechest'
  | 'cursedchest'
  | 'altar'
  | 'greed'
  | 'cursed'
  | 'challenge'
  | 'rock'
  | 'cage'
  | 'berry'
  | 'boss'
  | 'shroom'
  | 'portal'
  | 'pickup';
type Circle = { x: number; z: number; r: number };
export type Site = Position &
  Circle & {
    id: number;
    kind: Kind;
    tier: number;
    used: boolean;
    species?: number;
    landing?: Position;
    cooldown: number;
    itemId?: string;
  };

const radii: Partial<Record<Kind, () => number>> = {
  boss: () => SITES.bossRadius,
  rock: () => SITES.rockRadius,
  cursed: () => SITES.curseRadius,
  challenge: () => SITES.challengeRadius,
  portal: () => SITES.portalRadius,
  shroom: () => PAD.radius,
  pickup: () => SITES.pickupRadius,
};
const group = new Set<Kind>(['altar', 'greed', 'challenge', 'cursed', 'boss']);
const boosted = new Set<Kind>(['altar', 'chest', 'freechest', 'cursedchest']);
export function makeSite(id: number, kind: Kind, x: number, y: number, z: number, tier = 0): Site {
  const r = kind === 'altar' ? SITES.altars[tier] : (radii[kind]?.() ?? SITES.defaultRadius);
  return { id, kind, x, y, z, r, tier, used: false, cooldown: 0 };
}

export function nearestSite(sites: readonly Site[], x: number, z: number) {
  let nearest: Site | undefined,
    best = Infinity;
  for (const site of sites) {
    if (site.used || site.kind === 'shroom' || site.kind === 'pickup') continue;
    const d = Math.hypot(x - site.x, z - site.z);
    if (d <= site.r + SITES.reach && d < best) {
      nearest = site;
      best = d;
    }
  }
  return nearest;
}

export function populate(map: ForestMap, grid: HeightGrid, roster: readonly number[]): Site[] {
  if (!roster.length) throw new Error('森林精灵目录为空');
  const rng = new Pc(map.seed ^ SITES.seedXor),
    sites: Site[] = [];
  const play = map.crop.play,
    height = (x: number, z: number) => sampleHeight(grid, x, z);
  const areaMul = (((play + SITES.worldInset) * 2) / SITES.referenceWorld) ** 2;
  const zones: Circle[] = [...map.colliders, ...map.landmarks];
  const clear = (x: number, z: number, r: number) =>
    zones.every((c) => (x - c.x) ** 2 + (z - c.z) ** 2 >= (r + c.r) ** 2);
  const reserve = (p: Circle) => zones.push({ x: p.x, z: p.z, r: p.r + SITES.clearance });
  const normal = (x: number, z: number) => {
    const d = SITES.normalProbe;
    return (
      (2 * d) / Math.hypot(height(x - d, z) - height(x + d, z), 2 * d, height(x, z - d) - height(x, z + d))
    );
  };
  const inBounds = (x: number, z: number) => Math.max(Math.abs(x), Math.abs(z)) < play - SITES.boundsMargin;
  const flat = (x: number, z: number) =>
    normal(x, z) > SITES.flat &&
    map.ponds.every(
      (p) =>
        (x - p.x) ** 2 + (z - p.z) ** 2 >= (p.r * TERRAIN.pondExtent) ** 2 ||
        height(x, z) >= p.level + SITES.dryMargin,
    );
  function randomPoint(random: Pc, min: number, max: number, allowed?: (x: number, z: number) => boolean) {
    for (let i = 0; i < SITES.probes; i++) {
      const angle = random.range(0, Math.PI * 2),
        distance = random.range(min, max);
      const x = Math.cos(angle) * distance,
        z = Math.sin(angle) * distance,
        s = SITES.sideProbe;
      if (
        inBounds(x, z) &&
        flat(x, z) &&
        Math.min(normal(x + s, z), normal(x - s, z), normal(x, z + s), normal(x, z - s)) >= SITES.sideNormal &&
        (!allowed || allowed(x, z))
      )
        return { x, y: height(x, z), z };
    }
  }
  function place(kind: Kind, tier = 0) {
    const site = makeSite(sites.length, kind, 0, 0, 0, tier),
      boss = kind === 'boss',
      d = SITES.challengeOffset;
    const allowed = (x: number, z: number) =>
      clear(x, z, site.r + SITES.clearance) &&
      (kind !== 'challenge' ||
        (flat(x + d, z + d) &&
          inBounds(x + d, z + d) &&
          clear(x + d, z + d, SITES.defaultRadius + SITES.clearance)));
    let best = -Infinity,
      point: Position | undefined;
    for (let i = 0; i < SITES.candidates; i++) {
      const p = randomPoint(
        rng,
        boss ? play * SITES.bossMin : SITES.inner,
        boss ? play * SITES.bossMax : play - SITES.outerMargin,
        allowed,
      );
      if (!p) continue;
      let score = Infinity;
      for (const l of map.landmarks)
        score = Math.min(score, Math.hypot(p.x - l.x, p.z - l.z) - l.r - SITES.landmarkMargin);
      for (const other of sites) {
        let gap = Math.hypot(p.x - other.x, p.z - other.z) - Math.max(0, other.r - SITES.defaultRadius);
        if (other.kind === kind) gap *= SITES.same;
        else if (group.has(kind) && group.has(other.kind)) gap *= SITES.group;
        score = Math.min(score, gap);
      }
      if (score > best || !point) {
        point = p;
        best = score;
      }
    }
    if (!point) throw new Error('森林没有合格位置：' + kind);
    Object.assign(site, point);
    reserve(site);
    if (kind === 'challenge') reserve({ x: site.x + d, z: site.z + d, r: SITES.defaultRadius });
    sites.push(site);
  }
  place('boss');
  for (const [kind, base] of SITES.normalPopulation) {
    const scaled = Math.round(base * (0.5 + 0.5 * areaMul));
    const count = boosted.has(kind)
      ? Math.round(scaled * SITES.educationFactor) * SITES.educationCopies
      : scaled;
    for (let i = 0; i < count; i++) place(kind, kind === 'altar' ? i % SITES.altars.length : 0);
  }
  for (const site of sites)
    if (site.kind === 'cage') site.species = roster[Math.floor(rng.next() * roster.length)];

  // placeShrooms has its own seeded stream and the original 400-attempt budget.
  const padRandom = new Pc(map.seed);
  for (let i = 0; i < PAD.attempts; i++) {
    const p = randomPoint(padRandom, PAD.inner, play - PAD.margin);
    if (
      !p ||
      !clear(p.x, p.z, PAD.clear) ||
      sites.some((q) => q.kind === 'shroom' && Math.hypot(q.x - p.x, q.z - p.z) < PAD.spacing)
    )
      continue;
    let nearest = Infinity,
      landing: Position | undefined;
    for (let spoke = 0; spoke < PAD.directions; spoke++) {
      const angle = (spoke / PAD.directions) * Math.PI * 2,
        dx = Math.cos(angle),
        dz = Math.sin(angle);
      if (height(p.x + dx * PAD.approach, p.z + dz * PAD.approach) > p.y + PAD.lip) continue;
      for (let d: number = PAD.near; d <= PAD.far && d < nearest; d++) {
        const x = p.x + dx * d,
          z = p.z + dz * d,
          rise = height(x, z) - p.y;
        if (
          rise < PAD.minRise ||
          rise > PAD.maxRise ||
          !inBounds(x, z) ||
          !flat(x, z) ||
          normal(x + dx * PAD.approach, z + dz * PAD.approach) < SITES.sideNormal
        )
          continue;
        const tx = x + dx * PAD.inset,
          tz = z + dz * PAD.inset;
        if (!inBounds(tx, tz) || !flat(tx, tz) || !clear(tx, tz, MOTOR.radius)) continue;
        nearest = d;
        landing = { x: tx, y: height(tx, tz), z: tz };
        break;
      }
    }
    if (landing) {
      const pad = makeSite(sites.length, 'shroom', p.x, p.y, p.z);
      pad.landing = landing;
      reserve(pad);
      reserve({ ...landing, r: MOTOR.radius });
      sites.push(pad);
    }
  }
  return sites;
}
