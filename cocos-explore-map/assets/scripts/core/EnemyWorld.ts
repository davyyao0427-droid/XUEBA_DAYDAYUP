import { BOSS as B, ENEMIES as E, MOTOR } from './Constants';
import { BossBrain, guardianNumber } from './BossBrain';
import { BossAttacks } from './BossAttacks';
import type { Position } from './Collision';
import type { BattleEvent } from './InteractionRun';
import { Pc } from './Pc';
import {
  EnemyTerrain,
  type SpawnDirector,
  type Encounter,
  type EnemyElement,
  type EnemyGround,
  type EnemyRole,
  type SpawnMods,
  type Species,
} from './SpawnDirector';

export type EnemyKind =
  | 'wild'
  | 'guardian'
  | 'alpha'
  | 'totem'
  | 'summoner'
  | 'elitewave'
  | 'swarm'
  | 'stampede'
  | 'escort'
  | 'challenge'
  | 'altar-wave'
  | 'ambush'
  | 'weather';
type MiniKind = 'totem' | 'summoner';
type WaveKind = 'challenge' | 'altar-wave' | 'ambush';
type XZ = Pick<Position, 'x' | 'z'>;
type WeatherKind = (typeof E.weatherKinds)[number];
type MiniMotion = {
  type: 'leap' | 'rush';
  start: Position;
  end: Position;
  age: number;
  duration: number;
  hit: boolean;
};
type Mini = {
  kind: MiniKind;
  call: number;
  life: number;
  step: number;
  enraged: boolean;
  moved: boolean;
  motion?: MiniMotion;
};
export type Enemy = Position & {
  id: number;
  no: number;
  attribute: EnemyElement;
  element: EnemyElement;
  role: EnemyRole;
  kind: EnemyKind;
  elite: boolean;
  boss?: boolean;
  alive: boolean;
  hp: number;
  maxHp: number;
  damage: number;
  xp: number;
  speed: number;
  scale: number;
  height: number;
  radius: number;
  dying: number;
  flash: number;
  squash: number;
  stun: number;
  shield: number;
  faceX: number;
  faceZ: number;
  attackTime: number;
  cooldown: number;
  supportTime: number;
  vx: number;
  vz: number;
  knockX: number;
  knockZ: number;
  nextKnock: number;
  nextAid: number;
  dirX: number;
  dirZ: number;
  sepX: number;
  sepZ: number;
  deferred: number;
  hover: boolean;
  siteId?: number;
  parentId?: number;
  tint?: string;
  mini?: Mini;
};
export type EnemyAttackSource = Position & {
  id: number;
  kind: EnemyKind | 'storm';
  element: EnemyElement;
  attribute: EnemyElement;
  radius: number;
  elite: boolean;
};
export type EnemyCue = {
  kind: 'telegraph' | 'shot' | 'heal' | 'shield' | 'pulse' | 'event' | 'impact'
    | 'line-warning' | 'shockwave' | 'pool' | 'meteor' | 'signature' | 'intro' | 'arrival' | 'fury';
  at: Position;
  to?: Position;
  radius: number;
  duration: number;
  element: EnemyElement;
  label?: string;
};
export type EnemyHooks = {
  onAttack?: (
    source: EnemyAttackSource,
    damage: number,
    mode: 'contact' | 'projectile' | 'event' | 'pool',
  ) => boolean | void;
  onDeath?: (enemy: Enemy) => void;
  onChallengeClear?: (id: number) => void;
  onCue?: (cue: EnemyCue) => void;
};
export type EnemySpawn = {
  kind?: EnemyKind;
  role?: EnemyRole;
  elite?: boolean;
  tint?: string;
  siteId?: number;
  parentId?: number;
  hpScale?: number;
  damageScale?: number;
  hover?: boolean;
};
export type WildProjectile = Position & {
  id: number;
  owner: number;
  source: Enemy;
  element: EnemyElement;
  radius: number;
  damage: number;
  life: number;
  vx: number;
  vy: number;
  vz: number;
};
type Mark = {
  at: Position;
  radius: number;
  left: number;
  mode: 'storm' | 'slam' | 'ring';
  source?: Enemy;
  damage: number;
};
type WaveSpawn = { event: BattleEvent; kind: WaveKind; index: number; at: number };
type Weather = {
  kind: WeatherKind;
  duration: number;
  left: number;
  spawnTime: number;
  boltTime: number;
  spawned: number;
  pool: Species[];
};
const copy = (p: Position): Position => ({ x: p.x, y: p.y, z: p.z });
const pick = <T>(list: readonly T[], rng: Pc) => list[Math.floor(rng.next() * list.length)];
const major = (kind: EnemyKind) => kind === 'alpha' || kind === 'totem' || kind === 'summoner' || kind === 'guardian';
const eventNames: Partial<Record<Encounter, string>> = {
  alpha: '巨型精英出现',
  swarm: '虫潮来袭',
  stampede: '兽群奔袭',
  totem: '图腾守卫出现',
  summoner: '召唤者出现',
  elitewave: '精英波次',
};
const weatherNames: Record<WeatherKind, string> = { fog: '林间浓雾', storm: '雷暴来临', eclipse: '日蚀降临' };

/** Fixed 3 m cells, matching the native separation grid. Indices last for one physics step only. */
class EnemyGrid {
  private readonly stride: number;
  private readonly offset: number;
  private readonly heads: Int32Array;
  private readonly next = new Int32Array(E.slots);
  constructor(limit: number) {
    this.offset = Math.ceil(limit / E.gridCell) + 2;
    this.stride = this.offset * 2 + 1;
    this.heads = new Int32Array(this.stride ** 2);
  }
  private cell(x: number, z: number) {
    return (Math.floor(z / E.gridCell) + this.offset) * this.stride + Math.floor(x / E.gridCell) + this.offset;
  }
  rebuild(enemies: readonly Enemy[]) {
    this.heads.fill(-1);
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (!e.alive) continue;
      const key = this.cell(e.x, e.z);
      this.next[i] = this.heads[key];
      this.heads[key] = i;
    }
  }
  separate(e: Enemy, enemies: readonly Enemy[]) {
    const center = this.cell(e.x, e.z);
    let dx = 0,
      dz = 0;
    for (let row = -1; row <= 1; row++)
      for (let col = -1; col <= 1; col++) {
        for (let i = this.heads[center + row * this.stride + col]; i >= 0; i = this.next[i]) {
          const other = enemies[i],
            x = e.x - other.x,
            z = e.z - other.z,
            r = e.radius + other.radius,
            d2 = x * x + z * z;
          if (d2 >= r * r || d2 < 1e-5) continue;
          const d = Math.sqrt(d2),
            push = (r - d) / (r * d);
          dx += x * push;
          dz += z * push;
        }
      }
    e.sepX = dx;
    e.sepZ = dz;
  }
}

export class EnemyWorld {
  readonly boss: BossBrain;
  readonly guardianNo: number;
  guardian?: Enemy;
  private altarRequest?: XZ;
  private retryAt = 0;
  private guardianAttacks?: BossAttacks;
  readonly director: SpawnDirector;
  readonly terrain: EnemyTerrain;
  readonly enemies: Enemy[] = [];
  readonly projectiles: WildProjectile[] = [];
  ambient = true;
  weather?: Weather;
  private readonly hooks: EnemyHooks;
  private readonly rng: Pc;
  private readonly grid: EnemyGrid;
  private readonly byId = new Map<number, Enemy>();
  private readonly received = new Set<string>();
  private readonly challenges = new Map<number, { pending: number; alive: number }>();
  private waves: WaveSpawn[] = [];
  private marks: Mark[] = [];
  private readonly retries = new Map<MiniKind, number>();
  private nextId = 1;
  private nextShot = 1;
  private population = 0;
  private frame = 0;
  private elapsed = 0;
  private player?: Position;
  private mods: SpawnMods = {};

  constructor(director: SpawnDirector, seed: number, ground: EnemyGround, hooks: EnemyHooks = {}) {
    this.director = director;
    this.boss = new BossBrain(seed);
    this.guardianNo = guardianNumber(director.unlocked(Infinity), seed);
    this.terrain = new EnemyTerrain(ground);
    this.rng = new Pc(seed ^ E.worldSeedXor);
    this.grid = new EnemyGrid(ground.limit);
    this.hooks = hooks;
  }
  get count() {
    return this.population;
  }
  get targets() {
    return this.enemies.filter((e) => e.alive);
  }
  get(id: number) {
    return this.byId.get(id);
  }
  setTime(seconds: number) {
    this.director.setTime(seconds);
  }
  wakeBoss(origin: XZ) {
    if (this.boss.state !== 'exploring' || this.altarRequest) return false;
    this.altarRequest = { x: origin.x, z: origin.z };
    this.tryGuardian(origin);
    return true;
  }
  private tryGuardian(player: XZ) {
    const origin = this.altarRequest!;
    const radius = E.bodyWidth * B.scale * E.bodyRadius;
    const spot = this.terrain.ring(origin, this.rng, ...B.spawnRing, radius)
      ?? this.terrain.ring(player, this.rng, B.spawnRing[1], E.ringMin, radius);
    const e = spot && this.spawn(this.guardianNo, spot.x, spot.z, { kind: 'guardian', role: 'melee' });
    if (!e) {
      this.retryAt = this.elapsed + E.waveRetry;
      return;
    }
    this.guardian = e;
    this.altarRequest = undefined;
    this.boss.wake();
    this.guardianAttacks = new BossAttacks(e, this.terrain, this.rng, {
      cue: cue => this.hooks.onCue?.(cue),
      shot: (angle, speed, power, life) => {
        const target = this.player ?? e;
        const distance = Math.max(E.retreatRadius, Math.hypot(e.x-target.x, e.z-target.z));
        this.shoot(e, { x: e.x, y: e.y + e.height*E.enemyMuzzle, z: e.z },
          { x: e.x + Math.cos(angle)*distance, y: target.y + E.targetChest, z: e.z + Math.sin(angle)*distance },
          speed, life, B.shotRadius, power);
      },
      strike: power => this.hooks.onAttack?.(e, e.damage * power, 'event'),
      poolHit: fraction => this.hooks.onAttack?.(e, fraction, 'pool'),
    });
    this.cue('intro', e, e.radius, B.intro, e.element);
  }
  private guardianEscorts(e: Enemy) {
    const living = this.enemies.filter(other => other.alive && other.parentId === e.id).length;
    const count = Math.min(B.escortCount, B.escortCap - living);
    const matching = this.director.cards.filter(c => c.attribute === e.element);
    const pool = matching.length ? matching : this.director.cards;
    for (let i = 0; i < count; i++) {
      this.around(pick(pool, this.rng).no, e, e.radius + B.escortRing[0], e.radius + B.escortRing[1],
        { kind: 'escort', parentId: e.id, elite: i < B.eliteEscorts });
    }
    if (count > 0) this.cue('pulse', e, B.escortRing[1], E.shotPose, e.element);
  }
  private cue(
    kind: EnemyCue['kind'],
    at: Position,
    radius: number,
    duration: number,
    element: EnemyElement,
    to?: Position,
    label?: string,
  ) {
    if (this.hooks.onCue)
      this.hooks.onCue({ kind, at: copy(at), to: to && copy(to), radius, duration, element, label });
  }
  spawn(no: number, x: number, z: number, options: EnemySpawn = {}) {
    const kind = options.kind ?? 'wild';
    const s = this.director.profile(no, kind === 'guardian');
    const capacity = kind !== 'guardian' && this.boss.state === 'exploring' ? E.slots - 1 : E.slots;
    if (!s || this.enemies.length >= capacity) return;
    if ((kind === 'swarm' || kind === 'stampede') && this.enemies.length >= E.cap + E.hordeOverflow) return;
    const rank =
      kind === 'alpha' || kind === 'totem' || kind === 'summoner' ? kind : options.elite ? 'elite' : 'wild';
    const [scale, hpFactor, damageFactor, xpFactor, speedFactor] = kind === 'guardian'
      ? [B.scale, B.rankHp * B.zoneHp, B.rankDamage, B.rankXp, B.baseSpeed] : E.ranks[rank];
    const radius = Math.max(E.minRadius, Math.min(E.maxRadius, E.bodyWidth * scale * E.bodyRadius));
    if (!this.terrain.clear(x, z, radius)) return;
    const toughness = major(kind) ? 1 : this.director.toughness;
    const maxHp =
      (E.hpBase + s.bst * E.hpBst) *
      this.director.hpMultiplier(this.mods.difficulty, kind === 'guardian' ? B.hpMinimumMinutes : 0) *
      toughness *
      hpFactor *
      (options.hpScale ?? 1);
    const speed =
      Math.min(E.speedLimit, E.speedBase + s.spe / E.speedStatDivisor) *
      this.director.speedMultiplier *
      speedFactor;
    const damage =
      (E.damageBase + s.atk / E.attackDivisor + s.spa / E.specialDivisor) *
      this.director.damageMultiplier *
      damageFactor *
      (options.damageScale ?? 1);
    const xp =
      (1 + s.bst / E.xpDivisor) * (1 + (toughness - 1) * E.xpToughness) * xpFactor * (options.hover ? 2 : 1);
    const e: Enemy = {
      id: this.nextId++,
      no,
      x,
      y: this.terrain.height(x, z),
      z,
      attribute: s.attribute,
      element: s.attribute,
      role: options.role ?? s.role,
      kind,
      elite: rank !== 'wild',
      boss: kind === 'guardian',
      alive: true,
      hp: maxHp,
      maxHp,
      damage,
      xp,
      speed,
      scale,
      height: E.bodyHeight * scale,
      radius,
      flash: 0,
      squash: 0,
      stun: 0,
      dying: 0,
      shield: 0,
      faceX: 0,
      faceZ: 1,
      attackTime: 0,
      cooldown: this.rng.range(...E.firstAttack),
      supportTime: this.rng.range(...E.firstSupport),
      vx: 0,
      vz: 0,
      knockX: 0,
      knockZ: 0,
      nextKnock: 0,
      nextAid: 0,
      dirX: 0,
      dirZ: 0,
      sepX: 0,
      sepZ: 0,
      deferred: 0,
      hover: options.hover ?? false,
      tint: options.tint,
      siteId: options.siteId,
      parentId: options.parentId,
    };
    if (kind === 'totem' || kind === 'summoner') {
      e.mini = {
        kind,
        call: E.miniFirstCall[kind],
        life: E.summonerLife,
        step: 0,
        enraged: false,
        moved: false,
      };
      e.cooldown = E.miniFirstAttack;
    }
    this.byId.set(e.id, e);
    this.enemies.push(e);
    this.population++;
    return e;
  }
  hit(id: number, damage: number, from: XZ, knockback: number = E.knock) {
    const e = this.byId.get(id);
    if (!e?.alive || !(damage > 0)) return 0;
    if (this.boss.state === 'victory' || this.boss.state === 'defeat' || this.boss.state === 'intro') return 0;
    if (e.boss) damage *= this.boss.damageTaken;
    const absorbed = Math.min(e.shield, damage),
      removed = Math.min(e.hp, damage - absorbed);
    e.shield -= absorbed;
    e.hp -= removed;
    e.flash = 1;
    e.squash = E.squash;
    if (e.hp <= 0) {
      if (e.boss) {
        this.boss.killed();
        this.guardianAttacks = undefined;
        this.projectiles.length = 0;
      }
      this.retire(e, true);
      return removed;
    }
    if (e.boss) {
      const wasEnraged = this.boss.enraged;
      this.boss.health(e.hp, e.maxHp);
      if (!wasEnraged && this.boss.enraged) this.cue('fury', e, B.escortRing[1], E.shotPose, e.element);
    }
    if (this.elapsed >= e.nextKnock) {
      e.nextKnock = this.elapsed + E.knockEvery;
      const resistance =
        e.kind === 'summoner' ? E.fixedKnock : major(e.kind) ? E.heavyKnock : e.elite ? E.eliteKnock : 1;
      e.stun = Math.max(e.stun, E.hitStun * resistance);
      const x = e.x - from.x,
        z = e.z - from.z,
        length = Math.hypot(x, z) || 1;
      const force = Math.max(
        0,
        Math.min(knockback * E.knockSpeed * resistance, Math.max(E.speedBase, e.speed) * E.knockSpeedCap),
      );
      e.knockX += (x / length) * force;
      e.knockZ += (z / length) * force;
    }
    return removed;
  }
  pull(id: number, dx: number, dz: number) {
    const e = this.byId.get(id);
    if (!e?.alive || !Number.isFinite(dx + dz)) return;
    e.x = this.terrain.clamp(e.x + dx);
    e.z = this.terrain.clamp(e.z + dz);
    e.y = this.terrain.height(e.x, e.z);
  }
  private retire(e: Enemy, drop: boolean) {
    if (!e.alive) return;
    e.alive = false;
    e.hp = 0;
    e.dying = E.deathTime;
    this.population--;
    if (drop) this.hooks.onDeath?.(e);
    if (e.kind === 'challenge' && e.siteId !== undefined) {
      const wave = this.challenges.get(e.siteId);
      if (wave) {
        wave.alive--;
        this.finish(e.siteId);
      }
    }
  }
  private finish(siteId: number) {
    const wave = this.challenges.get(siteId);
    if (wave && wave.pending === 0 && wave.alive === 0) {
      this.challenges.delete(siteId);
      this.hooks.onChallengeClear?.(siteId);
    }
  }
  handleBattle(event: BattleEvent) {
    const kind = event.type;
    if (kind !== 'challenge' && kind !== 'ambush' && kind !== 'altar-wave') return false;
    const key = kind + '/' + event.siteId;
    if (
      this.received.has(key) ||
      !event.species.length ||
      event.species.some((no) => !this.director.profile(no))
    )
      return false;
    this.received.add(key);
    if (kind === 'challenge') this.challenges.set(event.siteId, { pending: event.species.length, alive: 0 });
    for (let i = 0; i < event.species.length; i++) {
      const delay = kind === 'ambush' ? 0 : (kind === 'challenge' ? E.challengeLead : 0) + i * E.waveStep;
      this.waves.push({ event, index: i, kind, at: this.elapsed + delay });
    }
    this.advanceWaves();
    return true;
  }
  private advanceWaves() {
    let keep = 0;
    for (const entry of this.waves) {
      if (entry.at > this.elapsed) {
        this.waves[keep++] = entry;
        continue;
      }
      const { event, index, kind } = entry,
        origin = kind === 'ambush' ? (this.player ?? event) : event;
      const [min, max] =
        kind === 'ambush' ? E.ambushRing : kind === 'challenge' ? E.challengeRing : E.altarRing;
      const elite = index < (event.eliteCount ?? (kind === 'ambush' ? 1 : 0));
      const p = this.terrain.ring(
        origin,
        this.rng,
        min,
        max,
        E.bodyWidth * E.bodyRadius * (elite ? E.ranks.elite[0] : 1),
        (index / event.species.length) * Math.PI * 2,
      );
      const e =
        p &&
        this.spawn(event.species[index], p.x, p.z, { kind, siteId: event.siteId, tint: event.tint, elite });
      if (!e) {
        entry.at = this.elapsed + E.waveRetry;
        this.waves[keep++] = entry;
        continue;
      }
      if (kind === 'challenge') {
        const wave = this.challenges.get(event.siteId)!;
        wave.pending--;
        wave.alive++;
      }
    }
    this.waves.length = keep;
  }
  tick(dt: number, player: Position, mods: SpawnMods = {}) {
    if (!Number.isFinite(dt) || dt < 0) return;
    this.player = player;
    this.mods = mods;
    if (dt === 0) {
      this.step(0, player);
      return;
    }
    while (dt > 1e-9) {
      const h = Math.min(dt, E.tick);
      this.step(h, player);
      dt -= h;
    }
  }
  private step(dt: number, player: Position) {
    if (this.boss.state === 'victory' || this.boss.state === 'defeat') return;
    if (this.boss.state === 'intro') {
      const before = this.boss.introTime;
      this.boss.advanceIntro(dt);
      if (before < B.intro * B.introBurst && this.boss.introTime >= B.intro * B.introBurst)
        this.cue('arrival', this.guardian!, B.escortRing[1], E.shotPose, this.guardian!.element);
      return;
    }
    this.elapsed += dt;
    this.director.advance(
      dt,
      () => this.enemies.length, // Native count keeps a dying actor's slot until the animation ends.
      (c) => this.ambientSpawn(c.no, player),
      (kind, time) => { if (this.boss.state !== 'portal') this.encounter(kind, time, player); },
      this.mods,
      this.ambient && this.boss.state !== 'portal',
    );
    if (this.boss.state === 'exploring') {
      if (this.altarRequest && this.elapsed >= this.retryAt) this.tryGuardian(player);
      else if (!this.altarRequest && this.director.time >= B.deadline - 1e-9) this.wakeBoss(player);
      if (this.guardian) return;
    }
    for (const [kind, time] of this.retries)
      if (this.director.time >= time) {
        this.retries.delete(kind);
        this.encounter(kind, this.director.time, player);
      }
    this.advanceWaves();
    if (!dt) return;
    this.advanceWeather(dt, player);
    this.grid.rebuild(this.enemies);
    this.frame++;
    // Mid-step summons join on the next update and keep their full first attack timer.
    const n = this.enemies.length;
    for (let i = 0; i < n; i++) {
      const e = this.enemies[i];
      if (!e.alive) {
        e.dying = Math.max(0, e.dying - dt);
        continue;
      }
      const d2 = (e.x - player.x) ** 2 + (e.z - player.z) ** 2;
      const lod = major(e.kind) || e.elite || d2 < E.nearLod ** 2 ? 1 : d2 < E.middleLod ** 2 ? 2 : 3;
      const step = e.deferred + dt;
      if ((e.id + this.frame) % lod && step < E.lodStep) {
        e.deferred = step;
        continue;
      }
      e.deferred = 0;
      if (lod > 1 || (this.frame + e.id) % 2 === 0) this.grid.separate(e, this.enemies);
      this.move(e, step, player);
    }
    this.advanceShots(dt, player);
    this.advanceMarks(dt, player);
    let keep = 0;
    for (const e of this.enemies) {
      if (e.alive || e.dying > 0) this.enemies[keep++] = e;
      else this.byId.delete(e.id);
    }
    this.enemies.length = keep;
  }
  ambientSpawn(no: number, player: Position, forcedElite = false) {
    const t = this.director.time;
    const odds =
      (E.eliteChance +
        (t / E.secondsPerMinute) * E.elitePerMinute +
        ((this.mods.difficulty ?? 1) - 1) * E.eliteDifficulty +
        (this.weather?.kind === 'eclipse' ? E.weatherElite : 0)) *
      (this.mods.eliteSpawn ?? 1);
    const elite = forcedElite || (t >= E.noElitesUntil && this.rng.next() < odds);
    return !!this.around(no, player, E.ringMin, E.ringMax, { elite, kind: forcedElite ? 'elitewave' : 'wild' });
  }
  private around(no: number, origin: XZ, min: number, max: number, opts: EnemySpawn, angle?: number) {
    const k = opts.kind,
      rank = k === 'alpha' || k === 'totem' || k === 'summoner' ? k : opts.elite ? 'elite' : 'wild';
    const radius = E.bodyWidth * E.ranks[rank][0] * E.bodyRadius;
    const p = this.terrain.ring(origin, this.rng, min, max, radius, angle);
    if (p) return this.spawn(no, p.x, p.z, opts);
  }
  private encounter(kind: Encounter, time: number, player: Position) {
    if (kind === 'card') return;
    if (kind === 'event') {
      const weather = pick(E.weatherKinds, this.rng),
        duration = E.weatherLength[weather];
      const elements: readonly EnemyElement[] =
        weather === 'storm' ? ['雷'] : weather === 'fog' ? ['水', '一般'] : ['钢', '土'];
      const unlocked = this.director.unlocked(time),
        pool = unlocked.filter((p) => elements.includes(p.attribute));
      this.weather = {
        kind: weather,
        duration,
        left: duration,
        spawnTime: E.weatherFirst,
        boltTime: E.stormFirst,
        spawned: 0,
        pool: pool.length ? pool : unlocked,
      };
      this.cue(
        'event',
        player,
        0,
        duration,
        weather === 'storm' ? '雷' : '一般',
        undefined,
        weatherNames[weather],
      );
      return;
    }
    const card = pick(this.director.cards, this.rng);
    if (kind === 'alpha' || kind === 'totem' || kind === 'summoner') {
      // Local evolved counterparts are the strongest unlocked members of the card's attribute.
      const members = this.director
        .unlocked(time)
        .filter((p) => p.attribute === card.attribute)
        .sort((a, b) => b.bst - a.bst);
      const no = members[0]?.no ?? card.no,
        range = kind === 'summoner' ? E.summonerRing : E.alphaRing;
      const busy = kind !== 'alpha' && this.enemies.some((e) => e.alive && e.kind === kind);
      const e = !busy && this.around(no, player, range[0], range[1], { kind });
      if (!e) {
        if (kind !== 'alpha' && this.director.time + E.miniRetry < E.miniUntil)
          this.retries.set(kind, this.director.time + E.miniRetry);
        return;
      }
      this.cue('event', e, e.radius, E.shotPose, e.element, undefined, eventNames[kind]);
      this.cue('pulse', e, E.supportRadius, E.shotPose, e.element);
      return;
    }
    if (kind === 'elitewave') {
      for (let i = 0; i < E.eliteWaveCount; i++)
        this.ambientSpawn(pick(this.director.cards, this.rng).no, player, true);
    } else if (kind === 'swarm') {
      const n = E.swarms[+(time >= E.earlyHordeEnd)];
      for (let i = 0; i < n; i++)
        this.around(
          card.no,
          player,
          E.swarmRing[0],
          E.swarmRing[1],
          { kind, hpScale: E.swarmHp },
          (i / n) * Math.PI * 2,
        );
    } else this.stampede(card.no, E.stampedes[+(time >= E.earlyHordeEnd)], player);
    this.cue('event', player, 0, E.shotPose, card.attribute, undefined, eventNames[kind]);
  }

  private stampede(no: number, count: number, player: Position) {
    const firstAngle = this.rng.range(0, Math.PI * 2);
    let best: XZ[] = [],
      heading = firstAngle;
    // Preserve a full-width herd at the crop edge by rotating the original formation around the player.
    for (let attempt = 0; attempt < E.samples; attempt++) {
      const angle = firstAngle + (attempt * Math.PI * 2) / E.samples;
      const dx = Math.cos(angle),
        dz = Math.sin(angle),
        free: XZ[] = [];
      for (let i = 0; i < count; i++) {
        const across = ((i % E.stampedeWidth) - Math.floor(E.stampedeWidth / 2)) * E.stampedeSpacing;
        const back = E.stampedeBack + Math.floor(i / E.stampedeWidth) * E.stampedeDepth + this.rng.range(0, 2);
        const x = player.x - dx * back - dz * across,
          z = player.z - dz * back + dx * across;
        if (this.terrain.clear(x, z, E.bodyWidth * E.bodyRadius)) free.push({ x, z });
      }
      if (free.length > best.length) {
        best = free;
        heading = angle;
      }
      if (best.length === count) break;
    }
    for (const p of best) {
      const e = this.spawn(no, p.x, p.z, {
        kind: 'stampede',
        hpScale: E.stampedeHp,
        damageScale: E.stampedeDamage,
      });
      if (e) {
        e.dirX = Math.cos(heading);
        e.dirZ = Math.sin(heading);
      }
    }
  }
  private advanceWeather(dt: number, player: Position) {
    const w = this.weather;
    if (!w) return;
    w.left -= dt;
    if (w.left <= 0) {
      this.weather = undefined;
      return;
    }
    w.spawnTime -= dt;
    if (w.spawnTime <= 0 && w.spawned < E.weatherLimit && w.left >= E.weatherStop) {
      w.spawnTime = E.weatherEvery;
      for (let i = 0; i < E.weatherBatch && w.spawned < E.weatherLimit; i++) {
        const p = pick(w.pool, this.rng);
        if (
          this.around(p.no, player, E.weatherRing[0], E.weatherRing[1], {
            kind: 'weather',
            hover: w.kind === 'fog',
            elite: w.kind === 'eclipse' && i === 0,
          })
        )
          w.spawned++;
      }
    }
    w.boltTime -= dt;
    if (w.kind !== 'storm' || w.boltTime > 0) return;
    w.boltTime = this.rng.range(...E.stormEvery);
    const near = this.rng.next() < E.stormNearChance;
    const candidates = near
      ? []
      : this.enemies.filter((e) => e.alive && Math.hypot(e.x - player.x, e.z - player.z) < E.stormSearch);
    const target = candidates.length ? pick(candidates, this.rng) : player;
    const distance = near
      ? this.rng.range(0, E.stormRadius)
      : candidates.length
        ? 0
        : this.rng.range(0, E.rangedRadius);
    const a = this.rng.range(0, Math.PI * 2),
      x = target.x + Math.cos(a) * distance,
      z = target.z + Math.sin(a) * distance;
    this.warn({
      at: { x, y: this.terrain.height(x, z), z },
      radius: E.stormRadius,
      mode: 'storm',
      left: near ? E.stormNearWarn : E.stormFarWarn,
      damage: E.stormDamage * this.director.damageMultiplier,
    });
  }
  private move(e: Enemy, dt: number, player: Position) {
    e.flash = Math.max(0, e.flash - dt * E.flashFade);
    e.squash *= Math.exp(-dt * E.squashFade);
    e.attackTime = Math.max(0, e.attackTime - dt);
    e.cooldown -= dt;
    const stunned = e.stun > 0;
    e.stun = Math.max(0, e.stun - dt);
    const ox = player.x - e.x,
      oz = player.z - e.z,
      d = Math.hypot(ox, oz),
      dx = ox / (d || 1),
      dz = oz / (d || 1);
    if (e.mini && !stunned && this.miniStep(e, e.mini, dt, player, d)) return;
    if (e.boss && this.guardianAttacks) {
      const casts = this.guardianAttacks;
      this.boss.health(e.hp, e.maxHp);
      this.boss.advanceFight(dt, p => casts.cast(p, this.boss.enraged, player), () => this.guardianEscorts(e));
      if (casts.step(dt, player)) { e.vx = e.vz = 0; return; }
    }
    let sx = dx,
      sz = dz,
      speed = e.speed * (e.boss ? this.boss.moveMultiplier(d) : 1);
    if (e.kind === 'stampede') {
      sx = e.dirX;
      sz = e.dirZ;
      speed *= E.stampedeSpeed;
    } else if (!e.mini && e.role === 'ranged') {
      if (d < E.retreatRadius) {
        sx = -dx;
        sz = -dz;
      } else if (d < E.strafeRadius) {
        sx = dz * E.strafeFactor;
        sz = -dx * E.strafeFactor;
      }
    } else if (!e.mini && e.role === 'charger') {
      if (
        e.cooldown > E.chargeTime &&
        e.cooldown <= E.chargeTime + E.chargeWarn &&
        d < E.chargeRadius &&
        !stunned
      ) {
        if (!e.dirX && !e.dirZ) {
          e.dirX = dx;
          e.dirZ = dz;
          e.attackTime = E.chargeWarn;
          this.cue('telegraph', e, e.radius * 2, E.chargeWarn, e.element, player);
        }
        speed *= E.chargeWindSpeed;
      } else if (e.cooldown > 0 && e.cooldown <= E.chargeTime && (e.dirX || e.dirZ)) {
        sx = e.dirX;
        sz = e.dirZ;
        speed *= E.chargeSpeed;
      } else if (e.cooldown <= -E.chargeRecovery) {
        e.cooldown = this.rng.range(...E.chargeNext);
        e.dirX = 0;
        e.dirZ = 0;
      }
    }
    const level = this.terrain.waterLevel(e.x, e.z),
      floor = this.terrain.height(e.x, e.z);
    if (!e.hover && floor < level - MOTOR.deepDepth) speed *= e.element === '水' ? E.waterFast : E.waterSlow;
    const gain = Math.min(1, E.acceleration * dt),
      drag = Math.exp(-E.knockDrag * dt);
    e.vx += ((stunned ? 0 : sx * speed) - e.vx) * gain;
    e.vz += ((stunned ? 0 : sz * speed) - e.vz) * gain;
    e.knockX *= drag;
    e.knockZ *= drag;
    const push = e.kind === 'summoner' ? 0 : E.separation;
    const mx = (e.vx + e.knockX + e.sepX * push) * dt,
      mz = (e.vz + e.knockZ + e.sepZ * push) * dt;
    const x = this.terrain.clamp(e.x + mx),
      z = this.terrain.clamp(e.z + mz);
    if (e.kind === 'stampede' && (x !== e.x + mx || z !== e.z + mz)) {
      this.retire(e, false);
      return;
    }
    if (!this.terrain.blocked(x, e.y, z, e.radius) || e.hover) {
      e.x = x;
      e.z = z;
    } else if (!this.terrain.blocked(x, e.y, e.z, e.radius)) e.x = x;
    else if (!this.terrain.blocked(e.x, e.y, z, e.radius)) e.z = z;
    const ground = this.terrain.height(e.x, e.z),
      water = this.terrain.waterLevel(e.x, e.z);
    if (e.hover)
      e.y +=
        (Math.max(ground, water) + E.hovering + Math.sin(this.elapsed * 2 + e.id) * 0.2 - e.y) *
        Math.min(1, dt * 6);
    else if (ground < water - MOTOR.deepDepth)
      e.y = water - (e.element === '水' ? E.swimDepth : Math.min(E.wadeDepth, e.height * E.wetHeight));
    else e.y = ground;
    const v = Math.hypot(e.vx, e.vz);
    if (!stunned && v > 0.2) {
      e.faceX = e.vx / v;
      e.faceZ = e.vz / v;
    }
    if (!e.mini && e.role === 'ranged' && d < E.rangedRadius) {
      e.faceX = dx;
      e.faceZ = dz;
    }
    if (stunned) return;
    if (!e.mini && e.kind !== 'stampede') {
      if (e.role === 'ranged' && e.cooldown <= 0 && d < E.rangedRadius) this.tryShot(e, player);
      if (e.role === 'healer' || e.role === 'shielder') {
        e.supportTime -= dt;
        if (e.supportTime <= 0) {
          e.supportTime = E.supportEvery;
          this.support(e);
        }
      }
    }
    const range = e.radius + MOTOR.radius;
    if (
      (e.x - player.x) ** 2 + (e.z - player.z) ** 2 < range * range &&
      Math.abs(e.y - player.y) < e.height + E.targetChest
    ) {
      if (this.hooks.onAttack?.(e, e.damage, 'contact') !== false) e.attackTime = E.contactPose;
    }
  }
  private support(e: Enemy) {
    const heal = e.role === 'healer';
    let affected = 0;
    for (const other of this.enemies) {
      if (!other.alive || (e.x - other.x) ** 2 + (e.z - other.z) ** 2 >= E.supportRadius ** 2) continue;
      const protectedRank = major(other.kind);
      if (protectedRank && this.elapsed < other.nextAid) continue;
      if (heal) {
        if (other.hp >= other.maxHp) continue;
        other.hp = Math.min(other.maxHp, other.hp + other.maxHp * (protectedRank ? E.specialHeal : E.heal));
      } else {
        const cap = other.maxHp * (protectedRank ? E.specialShieldCap : E.shieldCap);
        if (other.shield >= cap) continue;
        other.shield = Math.min(cap, other.shield + other.maxHp * (protectedRank ? E.specialShield : E.shield));
      }
      if (protectedRank) other.nextAid = this.elapsed + E.specialAidWait;
      if (++affected >= E.supportCount) break;
    }
    this.cue(heal ? 'heal' : 'shield', e, E.supportRadius, E.supportEvery / 8, e.element);
  }
  private tryShot(e: Enemy, player: Position) {
    const from = { x: e.x, y: e.y + e.height * E.enemyMuzzle, z: e.z },
      to = { x: player.x, y: player.y + E.targetChest, z: player.z };
    if (!this.terrain.lineClear(from, to)) {
      e.cooldown = E.blockedRetry;
      return;
    }
    e.cooldown = this.rng.range(...E.rangedCooldown);
    e.attackTime = E.shotPose;
    this.shoot(e, from, to, E.shotSpeed, E.shotLife, E.shotRadius, E.shotDamage);
  }
  private shoot(
    e: Enemy,
    from: Position,
    to: Position,
    speed: number,
    life: number,
    radius: number,
    mul: number,
  ) {
    const x = to.x - from.x,
      y = to.y - from.y,
      z = to.z - from.z,
      d = Math.hypot(x, y, z);
    if (d < 1e-6 || this.projectiles.length >= E.shotCap) return;
    this.projectiles.push({
      ...from,
      id: this.nextShot++,
      owner: e.id,
      source: e,
      element: e.element,
      radius,
      life,
      damage: e.damage * mul,
      vx: (x * speed) / d,
      vy: (y * speed) / d,
      vz: (z * speed) / d,
    });
    this.cue('shot', from, radius, Math.min(life, d / speed), e.element, to);
  }
  private advanceShots(dt: number, player: Position) {
    let keep = 0;
    for (const shot of this.projectiles) {
      const h = Math.min(dt, shot.life),
        mx = shot.vx * h,
        mz = shot.vz * h,
        my = shot.vy * h;
      const fraction = Math.max(
        0,
        Math.min(1, ((player.x - shot.x) * mx + (player.z - shot.z) * mz) / (mx * mx + mz * mz || 1)),
      );
      const closest = { x: shot.x + mx * fraction, y: shot.y + my * fraction, z: shot.z + mz * fraction };
      const touches =
        (closest.x - player.x) ** 2 + (closest.z - player.z) ** 2 < (MOTOR.radius + shot.radius) ** 2 &&
        Math.abs(closest.y - player.y - E.targetChest) < E.shotHeight;
      if (touches && this.terrain.lineClear(shot, closest)) {
        this.hooks.onAttack?.(shot.source, shot.damage, 'projectile');
        // Reflected damage can kill the guardian and empty the whole hostile pool inside onAttack.
        if (!this.projectiles.length) return;
        continue;
      }
      const to = { x: shot.x + mx, y: shot.y + my, z: shot.z + mz };
      shot.life -= dt;
      if (shot.life <= 0 || !this.terrain.lineClear(shot, to)) continue;
      shot.x = to.x;
      shot.y = to.y;
      shot.z = to.z;
      this.projectiles[keep++] = shot;
    }
    this.projectiles.length = keep;
  }
  private miniStep(e: Enemy, m: Mini, dt: number, player: Position, distance: number) {
    if (m.kind === 'summoner') {
      m.life -= dt;
      if (m.life <= 0) {
        this.cue('pulse', e, E.supportRadius, E.shotPose, e.element);
        this.retire(e, false);
        return true;
      }
      if (!m.moved && e.hp < e.maxHp * E.totemFury) {
        const p = this.terrain.ring(player, this.rng, E.relocateRing[0], E.relocateRing[1], e.radius);
        if (p) {
          m.moved = true;
          e.x = p.x;
          e.y = p.y;
          e.z = p.z;
          this.escort(e, m.kind);
          m.call = E.miniCall.summoner;
        }
      }
    } else if (!m.enraged && e.hp < e.maxHp * E.totemFury) {
      m.enraged = true;
      e.speed *= E.totemFurySpeed;
      this.cue('pulse', e, E.supportRadius, E.shotPose, e.element);
    }
    m.call -= dt * (m.enraged ? E.totemFuryTempo : 1);
    if (m.call <= 0) {
      m.call = E.miniCall[m.kind];
      this.escort(e, m.kind);
    }
    if (m.motion) return this.advanceMotion(e, m, dt, player);
    if (e.cooldown > 0 || (m.kind === 'summoner' && distance >= E.miniRingRange)) return false;
    e.attackTime = E.shotPose;
    e.cooldown =
      (m.kind === 'summoner' ? E.summonerRingEvery : E.miniRingEvery) / (m.enraged ? E.totemFuryTempo : 1);
    const phase = m.kind === 'summoner' ? 1 : m.step++ % 3;
    if (phase === 1)
      this.warn({
        at: copy(e),
        left: E.miniRingWarn,
        mode: 'ring',
        source: e,
        radius: E.stormRadius,
        damage: E.miniShotDamage,
      });
    else if (phase === 2) {
      const n = m.enraged ? 4 : 3;
      for (let i = 0; i < n; i++) {
        const x = player.x + (i ? this.rng.range(-6, 6) : 0),
          z = player.z + (i ? this.rng.range(-6, 6) : 0);
        this.warn({
          at: { x, y: this.terrain.height(x, z), z },
          left: E.totemSlamWait + i * 0.1,
          mode: 'slam',
          source: e,
          radius: E.totemSlamRadius,
          damage: e.damage * E.totemSlamDamage,
        });
      }
    } else {
      const rush = this.director.profile(e.no)!.spe >= 80 && distance > 0;
      const reach = rush ? Math.min(E.totemRushLimit, distance + E.totemRushBeyond) : distance;
      const x = this.terrain.clamp(e.x + ((player.x - e.x) / (distance || 1)) * reach),
        z = this.terrain.clamp(e.z + ((player.z - e.z) / (distance || 1)) * reach);
      const end = { x, y: this.terrain.height(x, z), z };
      m.motion = {
        type: rush ? 'rush' : 'leap',
        start: copy(e),
        end,
        age: rush ? -E.totemRushTime : 0,
        duration: rush ? reach / E.totemRushSpeed : E.totemLeapTime,
        hit: false,
      };
      this.cue(
        'telegraph',
        end,
        rush ? e.radius * 2 : E.totemLeapRadius,
        rush ? E.totemRushTime : E.totemLeapTime,
        e.element,
      );
    }
    return false;
  }
  private advanceMotion(e: Enemy, m: Mini, dt: number, player: Position) {
    const motion = m.motion!;
    motion.age += dt;
    if (motion.age <= 0) return true;
    const f = Math.min(1, motion.age / motion.duration);
    e.x = motion.start.x + (motion.end.x - motion.start.x) * f;
    e.z = motion.start.z + (motion.end.z - motion.start.z) * f;
    e.y =
      this.terrain.height(e.x, e.z) +
      (motion.type === 'leap' ? E.totemLeapSpeed * motion.duration * f * (1 - f) : 0);
    const distance = Math.hypot(e.x - player.x, e.z - player.z);
    if (
      motion.type === 'rush' &&
      !motion.hit &&
      distance < e.radius + MOTOR.radius &&
      player.y < e.y + E.aoeCeiling
    ) {
      motion.hit = true;
      this.hooks.onAttack?.(e, e.damage * E.totemRushDamage, 'event');
    }
    if (f === 1) {
      if (motion.type === 'leap') {
        this.cue('impact', e, E.totemLeapRadius, E.shotPose, e.element);
        if (distance < E.totemLeapRadius && player.y < e.y + E.aoeCeiling)
          this.hooks.onAttack?.(e, e.damage * E.totemLeapDamage, 'event');
        this.radial(e, 8, 0.6, player);
      }
      m.motion = undefined;
    }
    return true;
  }
  private escort(owner: Enemy, kind: MiniKind) {
    const existing = this.enemies.reduce((n, e) => n + Number(e.alive && e.parentId === owner.id), 0);
    const available = this.director.unlocked(this.director.time).filter((p) => p.attribute === owner.attribute);
    const count = Math.min(E.miniCallCount, E.miniCap[kind] - existing);
    if (count <= 0) return;
    for (let i = 0; i < count; i++) {
      const no = available.length ? pick(available, this.rng).no : owner.no;
      this.around(no, owner, E.escortRing[0] + owner.radius, E.escortRing[1] + owner.radius, {
        kind: 'escort',
        parentId: owner.id,
        hpScale: kind === 'totem' ? E.totemMinionHp : 1,
      });
    }
    owner.attackTime = E.shotPose;
    this.cue('pulse', owner, E.supportRadius, E.shotPose, owner.element);
  }
  private warn(mark: Mark) {
    this.marks.push(mark);
    this.cue('telegraph', mark.at, mark.radius, mark.left, mark.source?.element ?? '雷');
  }
  private radial(e: Enemy, count: number, mul: number, player: Position) {
    const origin = { x: e.x, y: e.y + e.height * E.enemyMuzzle, z: e.z };
    const distance = Math.max(E.retreatRadius / 2, Math.hypot(player.x - e.x, player.z - e.z));
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      this.shoot(
        e,
        origin,
        { x: e.x + Math.cos(a) * distance, y: player.y + E.targetChest, z: e.z + Math.sin(a) * distance },
        E.miniShotSpeed,
        E.miniShotLife,
        E.miniShotRadius,
        mul,
      );
    }
  }
  private advanceMarks(dt: number, player: Position) {
    let keep = 0;
    for (const mark of this.marks) {
      if (mark.source && !mark.source.alive) continue;
      mark.left -= dt;
      if (mark.left > 0) {
        this.marks[keep++] = mark;
        continue;
      }
      const { source, at, radius, mode } = mark;
      this.cue('impact', at, radius, E.shotPose, source?.element ?? '雷');
      if (mode === 'ring' && source) {
        this.radial(source, source.mini?.enraged ? E.miniEnragedShots : E.miniRingCount, mark.damage, player);
        continue;
      }
      if ((at.x - player.x) ** 2 + (at.z - player.z) ** 2 < radius ** 2 && player.y < at.y + E.aoeCeiling) {
        const attacker: EnemyAttackSource = source ?? {
          ...at,
          id: 0,
          kind: 'storm',
          radius,
          element: '雷',
          attribute: '雷',
          elite: false,
        };
        this.hooks.onAttack?.(attacker, mark.damage, 'event');
      }
      if (mode === 'storm')
        for (const other of this.enemies) {
          if (other.alive && (other.x - at.x) ** 2 + (other.z - at.z) ** 2 < (radius + other.radius) ** 2)
            this.hit(other.id, other.maxHp * (major(other.kind) ? E.stormMajorHp : E.stormNormalHp), at, 0);
        }
    }
    this.marks.length = keep;
  }
}
