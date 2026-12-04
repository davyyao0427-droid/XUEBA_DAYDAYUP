import { companionWeapon, percent } from './Balance';
import { TERRAIN, WEAPON as W, WEAPON_UPGRADES } from './Constants';
import { dealDamage, type DamageTarget } from './DamageTable';
import type { Inventory } from './Inventory';
import type { Pc } from './Pc';
import type { Skill } from './VfxMap';

export type Point = { x: number; y: number; z: number };
export type CombatTarget = Point &
  DamageTarget & { id: number; radius: number; height?: number; alive?: boolean; hp?: number };
export type CombatHit = { critical: boolean; effectiveness: number; dx: number; dz: number; knock: number };
export type CombatEvent = {
  kind: 'cast' | 'strike' | 'dash' | 'burst' | 'beam' | 'link' | 'warn' | 'impact' | 'trail';
  skill: Skill;
  from: Point;
  to: Point;
  radius: number;
  duration: number;
  targetId?: number;
};
export type CombatSink = {
  hit(id: number, damage: number, info: CombatHit): void;
  event(event: CombatEvent): void;
  pull?(id: number, dx: number, dz: number): void;
  surface?(x: number, z: number): number;
  blocked?(x: number, y: number, z: number, radius: number): boolean;
};
export type CombatUpgrade = { key: keyof typeof WEAPON_UPGRADES; name: string; description: string };

function alive(t: CombatTarget) {
  return t.alive !== false && (t.hp === undefined || t.hp > 0);
}
function height(t: CombatTarget) {
  return t.height ?? W.targetHeight;
}
function centre(t: CombatTarget): Point {
  return { x: t.x, y: t.y + height(t) * 0.5, z: t.z };
}
function distanceSq(a: Point, b: Point) {
  return (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
}
function along(p: Point, dx: number, dz: number, metres: number): Point {
  return { x: p.x + dx * metres, y: p.y, z: p.z + dz * metres };
}
function direction(from: Point, to: Point) {
  const x = to.x - from.x,
    z = to.z - from.z,
    length = Math.hypot(x, z);
  return length ? { x: x / length, z: z / length, length } : { x: 0, z: 1, length: 0 };
}
function rotated(dx: number, dz: number, angle: number) {
  const c = Math.cos(angle),
    s = Math.sin(angle);
  return { x: dx * c - dz * s, z: dx * s + dz * c };
}
function shape(
  sink: CombatSink,
  skill: Skill,
  kind: CombatEvent['kind'],
  from: Point,
  to: Point,
  radius: number,
  duration: number,
  targetId?: number,
) {
  // Copy endpoints. Enemies and projectile pool slots can move or be reused immediately after this call.
  sink.event({
    kind,
    skill,
    from: { x: from.x, y: from.y, z: from.z },
    to: { x: to.x, y: to.y, z: to.z },
    radius,
    duration,
    targetId,
  });
}

/** Centre-based cells and body-radius-aware disc queries. Rebuilt once per displayed simulation frame. */
class TargetGrid {
  readonly byId = new Map<number, CombatTarget>();
  private cells = new Map<number, CombatTarget[]>();
  private free: CombatTarget[][] = [];
  private scratch: CombatTarget[] = [];
  private largest = 0;

  build(targets: readonly CombatTarget[]) {
    this.cells.forEach((bucket) => {
      bucket.length = 0;
      this.free.push(bucket);
    });
    this.cells.clear();
    this.byId.clear();
    this.largest = 0;
    for (const t of targets) {
      if (!alive(t)) continue;
      const key = this.key(Math.floor(t.x / W.cellSize), Math.floor(t.z / W.cellSize));
      let bucket = this.cells.get(key);
      if (!bucket) {
        bucket = this.free.pop() ?? [];
        this.cells.set(key, bucket);
      }
      bucket.push(t);
      this.byId.set(t.id, t);
      this.largest = Math.max(this.largest, t.radius);
    }
  }
  private key(x: number, z: number) {
    return (x << 16) | (z & 0xffff);
  }

  disc(x: number, z: number, radius: number, out: CombatTarget[], bodies = true) {
    out.length = 0;
    if (!this.byId.size) return out;
    const bound = radius + (bodies ? this.largest : 0);
    const xmin = Math.floor((x - bound) / W.cellSize),
      xmax = Math.floor((x + bound) / W.cellSize);
    const zmin = Math.floor((z - bound) / W.cellSize),
      zmax = Math.floor((z + bound) / W.cellSize);
    for (let iz = zmin; iz <= zmax; iz++)
      for (let ix = xmin; ix <= xmax; ix++) {
        const bucket = this.cells.get(this.key(ix, iz));
        if (!bucket) continue;
        for (const t of bucket) {
          const r = radius + (bodies ? t.radius : 0);
          if (alive(t) && (t.x - x) ** 2 + (t.z - z) ** 2 <= r * r) out.push(t);
        }
      }
    return out;
  }
  nearest(p: Point, range: number, exclude?: ReadonlySet<number>, bodies = false) {
    let found: CombatTarget | undefined,
      best = Infinity;
    for (const t of this.disc(p.x, p.z, range, this.scratch, bodies)) {
      if (exclude?.has(t.id)) continue;
      const d = distanceSq(p, t);
      if (d < best || (d === best && found && t.id < found.id)) {
        found = t;
        best = d;
      }
    }
    return found;
  }
}

export type ProjectileShot = {
  skill: Skill;
  from: Point;
  dx: number;
  dy: number;
  dz: number;
  speed: number;
  life: number;
  radius: number;
  damage: number;
  pierce?: number;
  bounce?: number;
  homing?: boolean;
  explodeRadius?: number;
  pull?: boolean;
  targetId?: number;
  knock?: number;
};
export type Projectile = Point & {
  id: number;
  skill: Skill;
  vx: number;
  vy: number;
  vz: number;
  speed: number;
  radius: number;
  life: number;
  damage: number;
  pierce: number;
  bounce: number;
  homing: boolean;
  explodeRadius: number;
  pull: boolean;
  targetId: number;
  knock: number;
  trailTime: number;
  visited: Set<number>;
};
type ApplyHit = (
  target: CombatTarget,
  base: number,
  dx: number,
  dz: number,
  knock: number,
  source?: Skill,
) => void;

/** Drops excess shots at the original 3000-slot ceiling. Active slots and hit sets are recycled together. */
export class ProjectilePool {
  private live: Projectile[] = [];
  private free: Projectile[] = [];
  private serial = 0;
  private candidates: CombatTarget[] = [];
  private contacts: { t: CombatTarget; fraction: number }[] = [];
  private area: CombatTarget[] = [];
  get active(): readonly Projectile[] {
    return this.live;
  }
  clear() {
    this.free.push(...this.live);
    this.live.length = 0;
  }

  fire(shot: ProjectileShot): Projectile | null {
    if (this.live.length >= W.projectileSlots) return null;
    const p = this.free.pop() ?? ({ visited: new Set<number>() } as Projectile);
    const speedScale = shot.speed / (Math.hypot(shot.dx, shot.dy, shot.dz) || 1);
    p.visited.clear();
    Object.assign(p, {
      ...shot.from,
      id: ++this.serial,
      skill: shot.skill,
      vx: shot.dx * speedScale,
      vy: shot.dy * speedScale,
      vz: shot.dz * speedScale,
      speed: shot.speed,
      radius: shot.radius,
      life: shot.life,
      damage: shot.damage,
      pierce: shot.pierce ?? 0,
      bounce: shot.bounce ?? 0,
      homing: shot.homing ?? false,
      explodeRadius: shot.explodeRadius ?? 0,
      pull: shot.pull ?? false,
      targetId: shot.targetId ?? -1,
      knock: shot.knock ?? W.knock.projectile,
      trailTime: W.trailPeriod * ((this.serial * W.trailPhase) % 1),
    });
    this.live.push(p);
    return p;
  }

  step(dt: number, grid: TargetGrid, sink: CombatSink, hit: ApplyHit) {
    const trailRate = Math.min(1, W.trailReference / Math.max(1, this.live.length));
    for (let i = this.live.length - 1; i >= 0; i--) {
      if (this.advance(this.live[i], dt, grid, sink, hit, trailRate)) continue;
      this.free.push(this.live[i]);
      this.live[i] = this.live[this.live.length - 1];
      this.live.pop();
    }
  }
  private steer(p: Projectile, t: CombatTarget, fraction: number) {
    const dy = t.y + height(t) * 0.5 - p.y;
    const scale = p.speed / (Math.hypot(t.x - p.x, dy, t.z - p.z) || 1);
    p.vx += ((t.x - p.x) * scale - p.vx) * fraction;
    p.vy += (dy * scale - p.vy) * fraction;
    p.vz += ((t.z - p.z) * scale - p.vz) * fraction;
  }
  private explode(p: Projectile, grid: TargetGrid, sink: CombatSink, hit: ApplyHit) {
    if (!p.explodeRadius) return;
    shape(sink, p.skill, 'burst', p, p, p.explodeRadius, 0.4);
    for (const t of grid.disc(p.x, p.z, p.explodeRadius, this.area)) {
      const dir = direction(p, t);
      hit(t, p.damage * W.explosionPower, dir.x, dir.z, p.knock * 1.5, p.skill);
    }
  }
  private advance(
    p: Projectile,
    dt: number,
    grid: TargetGrid,
    sink: CombatSink,
    hit: ApplyHit,
    trailRate: number,
  ) {
    const moveTime = Math.min(p.life, dt);
    if (p.homing) {
      let t = grid.byId.get(p.targetId);
      if (!t || !alive(t)) t = grid.nearest(p, W.reacquire, p.visited);
      if (t) {
        p.targetId = t.id;
        this.steer(p, t, Math.min(1, W.homingRate * moveTime));
      }
    }
    const ox = p.x,
      oy = p.y,
      oz = p.z;
    const dx = p.vx * moveTime,
      dz = p.vz * moveTime;
    p.x += dx;
    p.y += p.vy * moveTime;
    p.z += dz;
    p.life -= dt;
    const stop = this.traceTerrain(p, ox, oy, oz, sink);
    p.trailTime -= moveTime * trailRate;
    if (p.trailTime <= 0) {
      shape(sink, p.skill, 'trail', { x: ox, y: oy, z: oz }, p, p.radius, W.trailPeriod);
      p.trailTime += W.trailPeriod;
    }
    if (p.pull && sink.pull) {
      for (const t of grid.disc(p.x, p.z, p.explodeRadius, this.area)) {
        const dir = direction(t, p),
          pull = (t.boss ? W.bossPullRate : W.pullRate) * moveTime;
        if (dir.length) sink.pull(t.id, dir.x * pull, dir.z * pull);
      }
    }
    if (grid.byId.size) {
      const contact = this.contactsAlong(p, ox, oy, oz, grid, sink, hit);
      if (contact === 'hit') return false;
      if (contact === 'bounce') return true;
    }
    if (stop === 'bounds') return false;
    if (stop === 'cover') shape(sink, p.skill, 'impact', p, p, p.radius, 0.2);
    if (!stop && p.life > 0) return true;
    this.explode(p, grid, sink, hit);
    return false;
  }

  /** Trace cover before sweeping targets, so a body in front of a trunk can still intercept the shot. */
  private traceTerrain(
    p: Projectile,
    ox: number,
    oy: number,
    oz: number,
    sink: CombatSink,
  ): 'bounds' | 'cover' | undefined {
    const ex = p.x,
      ey = p.y,
      ez = p.z;
    if (!sink.surface && !sink.blocked && Math.max(Math.abs(ex), Math.abs(ez)) <= TERRAIN.walkLimit) return;
    const dx = ex - ox,
      dy = ey - oy,
      dz = ez - oz,
      distance = Math.hypot(dx, dz);
    const steps = Math.max(1, Math.ceil(distance / W.terrainProbe)),
      stride = distance / steps;
    let priorGround: number | undefined;
    for (let i = 1; i <= steps; i++) {
      const f = i / steps,
        x = ox + dx * f,
        z = oz + dz * f;
      let y = oy + dy * f;
      if (Math.max(Math.abs(x), Math.abs(z)) > TERRAIN.walkLimit) {
        p.x = x;
        p.y = y;
        p.z = z;
        return 'bounds';
      }
      const ground = sink.surface?.(x, z);
      let stopped = false;
      if (ground !== undefined && y < ground + W.floorClearance) {
        const previous = priorGround ?? sink.surface!(ox, oz);
        stopped =
          p.explodeRadius > 0 ||
          (p.skill.archetype !== 'wave' && ground - previous > stride * W.slopeRatio + W.slopePadding);
        y = ground + W.floorClearance;
      }
      priorGround = ground;
      if (stopped || (p.skill.archetype !== 'wave' && sink.blocked?.(x, y, z, p.radius * W.propRadiusScale))) {
        p.x = x;
        p.y = y;
        p.z = z;
        return 'cover';
      }
      p.y = y;
    }
  }
  private contactsAlong(
    p: Projectile,
    ox: number,
    oy: number,
    oz: number,
    grid: TargetGrid,
    sink: CombatSink,
    hit: ApplyHit,
  ) {
    const ex = p.x,
      ey = p.y,
      ez = p.z,
      dx = ex - ox,
      dz = ez - oz,
      dy = ey - oy;
    const sq = dx * dx + dz * dz;
    this.contacts.length = 0;
    // Sweep the whole segment. Contact order matters for a fast nonpiercing shot and for redirects.
    for (const t of grid.disc(
      (ox + ex) * 0.5,
      (oz + ez) * 0.5,
      Math.sqrt(sq) * 0.5 + p.radius,
      this.candidates,
    )) {
      if (p.visited.has(t.id)) continue;
      const rx = t.x - ox,
        rz = t.z - oz,
        radius = p.radius + t.radius;
      const projection = sq ? (rx * dx + rz * dz) / sq : 0;
      const nearest = Math.max(0, Math.min(1, projection));
      if ((rx - dx * nearest) ** 2 + (rz - dz * nearest) ** 2 > radius * radius) continue;
      const perpendicularSq = (rx - dx * projection) ** 2 + (rz - dz * projection) ** 2;
      const reach = sq ? Math.sqrt(Math.max(0, radius * radius - perpendicularSq) / sq) : 0;
      let enter = sq ? Math.max(0, projection - reach) : 0;
      let leave = sq ? Math.min(1, projection + reach) : 1;
      const mid = t.y + height(t) * 0.5,
        vert = height(t) * 0.6 + p.radius + W.heightPadding;
      if (dy) {
        const a = (mid - vert - oy) / dy,
          b = (mid + vert - oy) / dy;
        enter = Math.max(enter, Math.min(a, b));
        leave = Math.min(leave, Math.max(a, b));
      } else if (Math.abs(mid - oy) > vert) continue;
      if (enter <= leave) this.contacts.push({ t, fraction: enter });
    }
    if (!this.contacts.length) return;
    this.contacts.sort((a, b) => a.fraction - b.fraction || a.t.id - b.t.id);
    const horizontal = Math.hypot(p.vx, p.vz) || 1;
    for (const { t, fraction } of this.contacts) {
      if (!alive(t)) continue;
      p.x = ox + dx * fraction;
      p.y = oy + dy * fraction;
      p.z = oz + dz * fraction;
      p.visited.add(t.id);
      hit(t, p.damage, p.vx / horizontal, p.vz / horizontal, p.knock, p.skill);
      shape(sink, p.skill, 'impact', p, p, p.radius, 0.2, t.id);
      if (p.explodeRadius) {
        this.explode(p, grid, sink, hit);
        return 'hit';
      }
      if (p.bounce > 0) {
        p.bounce--;
        const next = grid.nearest(p, W.reboundRange, p.visited);
        if (next) {
          this.steer(p, next, 1);
          p.targetId = next.id;
          p.life = Math.max(p.life, W.reboundLife);
          return 'bounce';
        }
      }
      if (p.pierce-- <= 0) return 'hit';
    }
    p.x = ex;
    p.y = ey;
    p.z = ez;
    return;
  }
}

type Parameters = { damage: number; area: number; count: number; duration: number; speed: number };
type Beam = {
  direction: { x: number; z: number };
  stats: Parameters;
  length: number;
  remaining: number;
  tick: number;
};
type Windup = { at: Point; radius: number; damage: number; remaining: number; sky: boolean };

function upgradeDescription(key: CombatUpgrade['key'], value: number): string {
  switch (key) {
    case 'damage': return '伤害加成 +' + percent(value);
    case 'cooldown': return '冷却时间缩短 ' + percent(value);
    case 'area': return '作用范围 +' + percent(value);
    case 'speed': return '弹道速度或冲刺距离 +' + percent(value);
    case 'duration': return '效果持续时间 +' + percent(value);
    case 'crit': return '暴击率 +' + Number((value * 100).toFixed(3)) + ' 个百分点';
    case 'count': return '每次施放额外增加 ' + value + ' 击';
    case 'pierce': return '弹道可多穿过 ' + value + ' 个目标';
    case 'bounce': return '命中后可多反弹 ' + value + ' 次';
  }
}

export class Combat {
  skill: Skill;
  readonly projectiles = new ProjectilePool();
  cooldown: number = W.warmup;
  level = 1;
  private readonly bag: Inventory;
  private readonly rng: Pc;
  private grid = new TargetGrid();
  private nearby: CombatTarget[] = [];
  private modifiers = {
    damage: 1,
    cooldown: 1,
    count: 0,
    area: 1,
    speed: 1,
    duration: 1,
    pierce: 0,
    crit: 0,
    bounce: 0,
  };
  private offered: CombatUpgrade[] | null = null;
  private windups: Windup[] = [];
  private beam?: Beam;
  private sink!: CombatSink; // Set by step() before resolving geometry or damage.

  readonly levelMultiplier: number;

  constructor(skill: Skill, inventory: Inventory, rng: Pc, levelMultiplier = 1) {
    this.levelMultiplier = levelMultiplier;
    this.skill = skill;
    this.bag = inventory;
    this.rng = rng;
  }
  equip(skill: Skill) {
    if (skill.no === this.skill.no) return;
    this.skill = skill;
    this.cooldown = W.warmup;
    this.projectiles.clear();
    this.beam = undefined;
    this.windups.length = 0;
    this.offered = null;
  }
  private get base() {
    return companionWeapon(this.skill);
  }
  get cooldownPeriod() {
    return Math.max(
      W.cooldownFloor,
      (this.base.cd * this.modifiers.cooldown) / this.bag.stat('attackSpeed', 1),
    );
  }

  draft(): CombatUpgrade[] {
    if (this.offered) return this.offered;
    const pool: CombatUpgrade['key'][] = [...this.base.upgrades];
    const cards: CombatUpgrade[] = [];
    while (cards.length < W.offers && pool.length) {
      const [key] = pool.splice(Math.floor(this.rng.next() * pool.length), 1);
      const { name, value } = WEAPON_UPGRADES[key];
      const description = upgradeDescription(key, value);
      cards.push({ key, name, description });
    }
    this.offered = cards;
    return cards;
  }
  upgrade(card: CombatUpgrade): boolean {
    if (!this.offered?.includes(card)) return false;
    const { key } = card,
      { value } = WEAPON_UPGRADES[key];
    this.offered = null;
    this.level++;
    this.modifiers.damage += W.upgradePower;
    if (key === 'cooldown') this.modifiers.cooldown *= 1 - value;
    else this.modifiers[key] += value;
    return true;
  }
  private parameters(): Parameters {
    const b = this.base,
      m = this.modifiers;
    const count = (b.upgrades as readonly string[]).includes('count') ? this.bag.stat('projectiles', 0) : 0;
    return {
      damage: this.levelMultiplier * b.damage * W.basePower * m.damage * (1 + (this.level - 1) * W.damagePerLevel),
      count: Math.max(1, Math.floor(b.count + m.count + count)),
      area: b.area * m.area * this.bag.stat('area', 1),
      duration: b.duration * m.duration * this.bag.stat('duration', 1),
      speed: b.speed * m.speed * this.bag.stat('projSpeed', 1),
    };
  }
  private apply: ApplyHit = (target, base, dx, dz, knock, source = this.skill) => {
    if (!alive(target)) return;
    const physical =
      source.archetype === 'strike' ||
      source.archetype === 'spin' ||
      source.archetype === 'dash' ||
      source.variant === 'heavy-fall' ||
      source.variant === 'falling-stone' ||
      source.variant === 'stone-shard' ||
      source.variant === 'skip-stone' ||
      source.variant === 'ground-slam';
    const result = dealDamage(
      base,
      {
        attacker: this.skill.element,
        element: source.element,
        damageClass: physical ? 'physical' : 'special',
        critBonus: this.modifiers.crit,
      },
      target,
      this.bag,
      this.rng.next(),
    );
    this.sink.hit(target.id, result.damage, {
      critical: result.critical,
      effectiveness: result.effectiveness,
      dx,
      dz,
      knock: knock * this.bag.stat('knockback', 1),
    });
  };

  step(dt: number, origin: Point, targets: readonly CombatTarget[], sink: CombatSink): void {
    if (!(dt > 0) || !Number.isFinite(dt)) return;
    // No attack can observe targets while the weapon is cooling and no pending geometry remains.
    if (!this.beam && !this.windups.length && !this.projectiles.active.length && this.cooldown > dt + 1e-9) {
      this.cooldown -= dt;
      return;
    }
    this.sink = sink;
    this.grid.build(targets);
    // Substeps preserve timer ordering on long frames. Projectiles also sweep to avoid tunnelling at high speed.
    for (let left = dt; left > 1e-9; left -= W.maxDt) {
      const delta = Math.min(left, W.maxDt);
      this.projectiles.step(delta, this.grid, sink, this.apply);
      this.releaseWindups(delta);
      if (this.beam) {
        this.advanceBeam(delta, origin, this.beam);
        continue;
      }
      this.cooldown -= delta;
      if (this.cooldown <= 1e-9) this.tryCast(origin);
    }
  }
  private tryCast(origin: Point) {
    const arch = this.skill.archetype,
      stats = this.parameters();
    const radial = arch === 'nova' || arch === 'spin';
    const range = radial
      ? stats.area
      : arch === 'strike'
        ? Math.max(this.base.range, stats.area + W.strikeMargin)
        : this.base.range;
    const target = this.grid.nearest(origin, range, undefined, radial);
    if (!target) {
      this.cooldown = arch === 'strike' ? W.strikeRetry : arch === 'smite' ? W.smiteRetry : W.retry;
      return;
    }
    const mouth = { x: origin.x, y: origin.y + W.originHeight, z: origin.z },
      aim = direction(origin, target);
    this.cooldown += this.cooldownPeriod;
    shape(this.sink, this.skill, 'cast', mouth, centre(target), stats.area, stats.duration, target.id);
    switch (arch) {
      case 'chain':
        this.chain(mouth, target, stats);
        break;
      case 'strike':
      case 'dash':
        this.melee(origin, mouth, target, stats);
        break;
      case 'spin':
      case 'nova':
        if (this.skill.variant === 'heavy-fall') this.warn(origin, stats, false);
        else this.burst(origin, stats.area, stats.damage, arch === 'spin' ? W.knock.spin : W.knock.nova);
        break;
      case 'smite':
        this.smite(origin, target, stats);
        break;
      case 'beam':
        this.beam = {
          direction: aim,
          stats,
          length:
            W.beamLength *
            Math.sqrt(this.bag.stat('area', 1)) *
            (1 + (this.modifiers.area - 1) * W.beamAreaGrowth),
          remaining: stats.duration,
          tick: 0,
        };
        break;
      case 'bolt':
      case 'homing':
      case 'wave':
      case 'vortex':
        this.shoot(origin, mouth, target, stats);
        break;
    }
  }
  private chain(from: Point, first: CombatTarget, stats: Parameters) {
    const seen = new Set<number>();
    let target: CombatTarget | undefined = first;
    for (let hop = 0; hop < stats.count + 1 && target; hop++) {
      seen.add(target.id);
      const to = centre(target),
        dir = direction(from, to);
      shape(this.sink, this.skill, 'link', from, to, stats.area, 0.18, target.id);
      this.apply(target, stats.damage * W.chainFalloff ** hop, dir.x, dir.z, W.knock.projectile);
      from = to;
      target = this.grid.nearest(from, stats.area, seen);
    }
  }
  private melee(origin: Point, mouth: Point, first: CombatTarget, stats: Parameters) {
    const strike = this.skill.archetype === 'strike',
      aim = direction(origin, first);
    const grouped = new Map<number, { target: CombatTarget; dx: number; dz: number; damage: number }>();
    const excluded = new Set([first.id]);
    for (let n = 0; n < stats.count; n++) {
      let targets: CombatTarget[], dir: { x: number; z: number };
      if (strike) {
        const reference =
          n === 0
            ? first
            : this.grid.nearest(
                along(origin, aim.x, aim.z, W.secondaryAim),
                stats.area + W.secondaryRange,
                excluded,
              );
        const slash = direction(origin, reference ?? first);
        dir = slash;
        const center = along(mouth, slash.x, slash.z, Math.min(slash.length, stats.area * W.strikeOffset));
        targets = this.grid.disc(center.x, center.z, stats.area * W.strikeRadius, this.nearby);
        shape(
          this.sink,
          this.skill,
          'strike',
          center,
          along(center, slash.x, slash.z, stats.area),
          stats.area,
          0.3,
          reference?.id,
        );
      } else {
        dir = rotated(aim.x, aim.z, (n - (stats.count - 1) / 2) * W.raySpread);
        targets = this.corridor(origin, dir, stats.speed, stats.area, W.dashBack);
        shape(
          this.sink,
          this.skill,
          'dash',
          origin,
          along(origin, dir.x, dir.z, stats.speed),
          stats.area,
          0.35,
          first.id,
        );
      }
      for (const target of targets) {
        const prev = grouped.get(target.id);
        if (prev) prev.damage += stats.damage;
        else grouped.set(target.id, { target, dx: dir.x, dz: dir.z, damage: stats.damage });
      }
    }
    grouped.forEach((g) => this.apply(g.target, g.damage, g.dx, g.dz, strike ? W.knock.strike : W.knock.dash));
  }
  private corridor(origin: Point, dir: { x: number; z: number }, length: number, width: number, back = 0) {
    const mid = along(origin, dir.x, dir.z, (length - back) * 0.5);
    const found = this.grid.disc(mid.x, mid.z, Math.hypot((length + back) * 0.5, width), this.nearby);
    let kept = 0;
    for (const t of found) {
      const dx = t.x - origin.x,
        dz = t.z - origin.z,
        projection = dx * dir.x + dz * dir.z;
      if (projection >= -back && projection <= length && Math.abs(dx * dir.z - dz * dir.x) < width + t.radius)
        found[kept++] = t;
    }
    found.length = kept;
    return found;
  }
  private advanceBeam(dt: number, origin: Point, beam: Beam) {
    const mouth = { x: origin.x, y: origin.y + W.originHeight, z: origin.z };
    beam.tick -= dt;
    beam.remaining -= dt;
    for (let n = 0; n < beam.stats.count; n++) {
      const dir = rotated(beam.direction.x, beam.direction.z, (n - (beam.stats.count - 1) / 2) * W.raySpread);
      shape(
        this.sink,
        this.skill,
        'beam',
        along(mouth, dir.x, dir.z, W.beamStart),
        along(mouth, dir.x, dir.z, beam.length),
        beam.stats.area,
        W.beamFlare,
      );
      if (beam.tick <= 1e-9)
        for (const t of this.corridor(mouth, dir, beam.length, beam.stats.area)) {
          this.apply(t, beam.stats.damage, dir.x, dir.z, W.knock.beam);
        }
    }
    if (beam.tick <= 1e-9) beam.tick = W.beamTick;
    if (beam.remaining <= 1e-9) this.beam = undefined;
  }
  private burst(center: Point, radius: number, damage: number, knock: number, sky = false) {
    shape(this.sink, this.skill, sky ? 'impact' : 'burst', center, center, radius, 0.4);
    for (const t of this.grid.disc(center.x, center.z, radius, this.nearby)) {
      const dir = direction(center, t);
      this.apply(t, damage, dir.x, dir.z, knock);
    }
  }
  private warn(at: Point, stats: Parameters, sky: boolean) {
    const center = { x: at.x, y: at.y, z: at.z };
    shape(this.sink, this.skill, 'warn', center, center, stats.area, W.skyWarning);
    this.windups.push({ at: center, radius: stats.area, damage: stats.damage, remaining: W.skyWarning, sky });
  }
  private smite(origin: Point, first: CombatTarget, stats: Parameters) {
    const chosen = new Set<number>();
    let target: CombatTarget | undefined = first;
    while (target && chosen.size < stats.count) {
      chosen.add(target.id);
      const x = target.x + this.rng.range(-W.smiteScatter, W.smiteScatter),
        z = target.z + this.rng.range(-W.smiteScatter, W.smiteScatter);
      this.warn({ x, z, y: this.sink.surface?.(x, z) ?? target.y }, stats, true);
      target = this.grid.nearest(origin, this.base.range, chosen);
    }
  }
  private releaseWindups(dt: number) {
    for (let i = this.windups.length - 1; i >= 0; i--) {
      const pending = this.windups[i];
      pending.remaining -= dt;
      if (pending.remaining > 1e-9) continue;
      this.windups.splice(i, 1);
      this.burst(
        pending.at,
        pending.radius,
        pending.damage,
        pending.sky ? W.knock.smite : W.knock.nova,
        pending.sky,
      );
    }
  }
  private shoot(feet: Point, mouth: Point, target: CombatTarget, stats: Parameters) {
    const skill = this.skill,
      arch = skill.archetype,
      aim = direction(feet, target);
    const dy = Math.max(
      -W.maxAimSlope,
      Math.min(W.maxAimSlope, (centre(target).y - mouth.y) / (aim.length || 1)),
    );
    const homing = arch === 'homing',
      vortex = arch === 'vortex',
      wave = arch === 'wave';
    const count = wave ? Math.min(W.waveLimit, stats.count) : stats.count;
    const spread = wave ? W.waveSpread : vortex ? W.vortexSpread : homing ? W.homingSpread : W.shotSpread;
    for (let n = 0; n < count; n++) {
      const dir = rotated(aim.x, aim.z, (n - (count - 1) / 2) * spread);
      const shot: ProjectileShot = {
        skill,
        from: mouth,
        dx: dir.x,
        dy: vortex || wave ? 0 : dy,
        dz: dir.z,
        speed: stats.speed,
        life: stats.duration,
        radius: stats.area,
        damage: stats.damage,
        targetId: target.id,
      };
      if (wave) {
        const desired = Math.max(W.minLanes, Math.round(stats.area * W.laneDensity)),
          lanes = Math.min(W.laneLimit, desired);
        const stride = ((desired - 1) * W.laneStep) / (lanes - 1);
        shot.radius = Math.max(W.laneStep, stride * W.laneOverlap);
        shot.knock = W.knock.wave;
        shot.pierce = Infinity;
        for (let i = 0; i < lanes; i++) {
          const offset = (i - (lanes - 1) / 2) * stride;
          shot.from = { x: feet.x - dir.z * offset, y: feet.y + W.waveLift, z: feet.z + dir.x * offset };
          this.projectiles.fire(shot);
        }
      } else {
        shot.homing = homing;
        shot.pierce = this.modifiers.pierce;
        if (vortex) {
          shot.pull = true;
          shot.explodeRadius = stats.area;
          shot.radius = W.vortexBody;
          shot.knock = W.knock.vortex;
        }
        if (arch === 'bolt') {
          shot.bounce =
            this.modifiers.bounce + this.bag.stat('bounces', 0) + (skill.variant === 'skip-stone' ? 1 : 0);
          if (skill.variant === 'charged-orb')
            shot.explodeRadius = W.explosiveOrbRadius * this.modifiers.area * this.bag.stat('area', 1);
        }
        this.projectiles.fire(shot);
      }
    }
  }
}
