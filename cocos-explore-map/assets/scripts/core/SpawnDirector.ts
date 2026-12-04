import { ENEMIES as E, TERRAIN } from './Constants';
import { speciesBase, wildProfile } from './Balance';
import type { Position } from './Collision';
import { Pc } from './Pc';

export type EnemyElement = keyof typeof E.bands;
export type EnemyRole = keyof typeof E.roleStats;
export type RosterEntry = { no: number; attribute: string };
export type Species = {
  no: number;
  attribute: EnemyElement;
  bst: number;
  atk: number;
  spa: number;
  spe: number;
  role: EnemyRole;
  unlockAt: number;
};
export type SpawnCard = { no: number; attribute: EnemyElement; cost: number; weight: number };
export type SpawnMods = { difficulty?: number; enemyAmount?: number; eliteSpawn?: number };
export type Encounter = 'card' | 'alpha' | 'swarm' | 'stampede' | 'totem' | 'summoner' | 'elitewave' | 'event';
export type ScheduledEncounter = { time: number; kind: Encounter };
type XZ = Pick<Position, 'x' | 'z'>;
type Prop = XZ & { r: number; h: number };
export type EnemyGround = {
  height: (x: number, z: number) => number;
  limit: number;
  colliders: readonly Prop[];
  ponds?: readonly (XZ & { r: number; level: number })[];
};

function shuffle<T>(array: T[], rng: Pc) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

export class SpawnDirector {
  readonly cards: SpawnCard[] = [];
  readonly timeline: ScheduledEncounter[] = [];
  private readonly guardianBases = new Map<number, Species>();
  private readonly roster = new Map<number, Species>();
  private readonly pool: Species[];
  private readonly residents: Species[];
  private readonly rng: Pc;
  private nextEvent = 0;
  private allowance = 0;
  time = 0;
  rate: number = E.rateBase;
  credits = 0;
  target: number = E.baseTarget;

  constructor(entries: readonly RosterEntry[], seed: number) {
    this.rng = new Pc(seed ^ E.seedXor);
    const residents: Species[] = [];
    for (const attribute of Object.keys(E.bands) as EnemyElement[]) {
      const group = entries.filter((e) => e.attribute === attribute).sort((a, b) => a.no - b.no);
      for (let i = 0; i < group.length; i++) {
        const no = group[i].no;
        const base = speciesBase(no, attribute, i, group.length);
        this.guardianBases.set(no, base);
        const profile = wildProfile(base);
        this.roster.set(no, profile);
        if (i % E.residentInterval === 0) residents.push(profile);
      }
    }
    if (!this.roster.size || this.roster.size !== entries.length)
      throw new Error('野怪目录需要唯一编号和有效属性');
    this.pool = shuffle(Array.from(this.roster.values()), this.rng);
    this.residents = shuffle(residents, this.rng);
    for (let i = 0; i < E.initialCards; i++) this.draw(0);
    for (let time = E.secondsPerMinute; time < E.lastCard; time += this.rng.range(...E.cardPeriod))
      this.timeline.push({ time, kind: 'card' });
    for (const time of E.alphaAt) this.timeline.push({ time, kind: 'alpha' });
    const firstHorde = this.rng.next() < 0.5 ? 'swarm' : 'stampede';
    this.timeline.push(
      { time: E.hordesAt[0], kind: firstHorde },
      { time: E.hordesAt[1], kind: 'swarm' },
      { time: E.hordesAt[2], kind: 'stampede' },
    );
    for (const time of E.elitesAt) this.timeline.push({ time, kind: 'elitewave' });
    for (const time of E.totemsAt) this.timeline.push({ time, kind: 'totem' });
    this.timeline.push(
      { time: E.summonerAt, kind: 'summoner' },
      { time: this.rng.range(...E.randomBetween), kind: 'event' },
    );
    this.timeline.sort((a, b) => a.time - b.time);
  }
  profile(no: number, guardian = false) {
    return (guardian ? this.guardianBases : this.roster).get(no);
  }
  unlocked(time: number) {
    return this.pool.filter((p) => p.unlockAt <= time);
  }
  setTime(seconds: number) {
    if (Number.isFinite(seconds)) this.time = Math.max(0, seconds);
  }
  // A mock clock jump keeps the current card pool up to date without spawning ten minutes of missed waves.
  seekTime(seconds: number) {
    this.setTime(seconds);
    while (this.nextEvent < this.timeline.length && this.timeline[this.nextEvent].time <= this.time) {
      const mark = this.timeline[this.nextEvent++];
      if (mark.kind === 'card') this.draw(mark.time);
    }
  }
  hpMultiplier(difficulty = 1, minimumMinutes = 0) {
    const min = Math.max(minimumMinutes, this.time / E.secondsPerMinute);
    return (1 + E.hpLinear * min + E.hpCurve * Math.max(0, min - E.hpKnee) ** 2) * difficulty;
  }
  get toughness() {
    return E.toughnessBase + E.toughnessEarly * Math.max(0, 1 - this.time / E.toughnessEnd);
  }
  get damageMultiplier() {
    return 1 + (E.damageGrowth * this.time) / E.secondsPerMinute;
  }
  get speedMultiplier() {
    return Math.min(E.speedCap, 1 + (E.speedGrowth * this.time) / E.secondsPerMinute);
  }
  private draw(time: number) {
    const known = new Set(this.cards.map((c) => c.no));
    const local = this.cards.length % E.residentInterval === E.residentIndex;
    const late = !local && time > E.latePoolAt && this.rng.next() < E.lateChance;
    const pool = local ? this.residents : this.pool;
    // Main cards introduce the middle tier once unlocked; late cards draw directly from the strongest third.
    const preferred = late ? E.unlockAt[2] : time >= E.unlockAt[1] ? E.unlockAt[1] : 0;
    const pick =
      pool.find((p) => p.unlockAt === preferred && !known.has(p.no)) ??
      pool.find((p) => p.unlockAt <= time && !known.has(p.no)) ??
      this.unlocked(time).find((p) => !known.has(p.no)) ??
      this.pool.find((p) => p.unlockAt <= time)!;
    for (const card of this.cards) card.weight *= E.oldWeight;
    this.cards.push({
      no: pick.no,
      attribute: pick.attribute,
      cost: 1 + pick.bst / E.bstCost,
      weight: E.newWeight,
    });
  }
  private weightedCard() {
    let draw = this.rng.next() * this.cards.reduce((sum, c) => sum + c.weight, 0);
    for (const c of this.cards) {
      draw -= c.weight;
      if (draw <= 0) return c;
    }
    return this.cards[this.cards.length - 1];
  }
  advance(
    dt: number,
    count: () => number,
    spawn: (card: SpawnCard) => boolean,
    event: (kind: Encounter, time: number) => void,
    mods: SpawnMods = {},
    ambient = true,
  ) {
    if (!Number.isFinite(dt) || dt < 0) return;
    this.time += dt;
    while (this.nextEvent < this.timeline.length && this.timeline[this.nextEvent].time <= this.time) {
      const mark = this.timeline[this.nextEvent++];
      if (mark.kind === 'card') this.draw(mark.time);
      event(mark.kind, mark.time);
    }
    const t = this.time,
      minutes = t / E.secondsPerMinute;
    this.target = Math.min(
      E.cap,
      Math.round(E.baseTarget + t * E.targetLinear + minutes ** 2 * E.targetQuadratic),
    );
    this.rate =
      (E.rateBase + E.rateLinear * t + E.rateCurve * minutes ** E.ratePower) *
      (mods.difficulty ?? 1) *
      (mods.enemyAmount ?? 1);
    if (!ambient) return;
    this.credits = Math.min(this.credits + this.rate * dt, this.rate * E.bankSeconds + E.bankFloor);
    this.allowance = Math.min(E.spawnRateLimit * E.allowanceSeconds, this.allowance + E.spawnRateLimit * dt);
    if (count() >= this.target) {
      this.credits = Math.min(this.credits, E.bankFloor);
      return;
    }
    while (this.credits > 0 && this.allowance >= 1 && count() < this.target) {
      const card = this.weightedCard();
      if (this.credits < card.cost || !spawn(card)) break;
      this.credits -= card.cost;
      this.allowance--;
    }
  }
}

export class EnemyTerrain {
  readonly height: EnemyGround['height'];
  readonly limit: number;
  private readonly ponds: NonNullable<EnemyGround['ponds']>;
  private readonly cells = new Map<number, Prop[]>();
  constructor(ground: EnemyGround) {
    this.height = ground.height;
    this.limit = ground.limit;
    this.ponds = ground.ponds ?? [];
    for (const prop of ground.colliders) {
      const pad = prop.r + E.maxRadius;
      for (let z = Math.floor((prop.z - pad) / E.propCell); z <= Math.floor((prop.z + pad) / E.propCell); z++) {
        for (
          let x = Math.floor((prop.x - pad) / E.propCell);
          x <= Math.floor((prop.x + pad) / E.propCell);
          x++
        ) {
          const key = z * 65536 + x;
          let cell = this.cells.get(key);
          if (!cell) this.cells.set(key, (cell = []));
          cell.push(prop);
        }
      }
    }
  }
  clamp(value: number) {
    return Math.max(-this.limit, Math.min(this.limit, value));
  }
  blocked(x: number, y: number, z: number, radius: number) {
    const props = this.cells.get(Math.floor(z / E.propCell) * 65536 + Math.floor(x / E.propCell));
    return props?.some((p) => y <= p.h && (x - p.x) ** 2 + (z - p.z) ** 2 < (p.r + radius) ** 2) ?? false;
  }
  waterLevel(x: number, z: number) {
    return (
      this.ponds.find((p) => (x - p.x) ** 2 + (z - p.z) ** 2 < (p.r * TERRAIN.pondExtent) ** 2)?.level ??
      -Infinity
    );
  }
  clear(x: number, z: number, radius: number) {
    if (!Number.isFinite(x + z) || Math.max(Math.abs(x), Math.abs(z)) + radius > this.limit) return false;
    const h = this.height(x, z),
      s = E.probe;
    if (!Number.isFinite(h) || this.blocked(x, h, z, radius)) return false;
    const normal =
      (2 * s) /
      Math.hypot(
        this.height(x - s, z) - this.height(x + s, z),
        2 * s,
        this.height(x, z - s) - this.height(x, z + s),
      );
    return normal >= E.normalY;
  }
  ring(origin: XZ, rng: Pc, min: number, max: number, radius: number, angle?: number) {
    const candidate = (a: number, d: number) => {
      const x = origin.x + Math.cos(a) * d,
        z = origin.z + Math.sin(a) * d;
      if (Math.max(Math.abs(x), Math.abs(z)) <= this.limit - E.spawnInset && this.clear(x, z, radius))
        return { x, y: this.height(x, z), z };
    };
    const start = angle ?? rng.range(0, 2 * Math.PI);
    for (let i = 0; i < E.samples; i++) {
      const p = candidate(i ? rng.range(0, 2 * Math.PI) : start, rng.range(min, max));
      if (p) return p;
    }
    // A sweep still finds valid portions of a ring along the truncated square's edges.
    for (let i = 0; i < E.samples; i++) {
      const p = candidate(start + (i * 2 * Math.PI) / E.samples, (min + max) / 2);
      if (p) return p;
    }
  }
  lineClear(from: Position, to: Position) {
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / E.losStep));
    for (let i = 1; i <= steps; i++) {
      const f = i / steps,
        x = from.x + (to.x - from.x) * f,
        z = from.z + (to.z - from.z) * f,
        y = from.y + (to.y - from.y) * f;
      if (this.height(x, z) > y - E.losMargin || this.blocked(x, y, z, 0)) return false;
    }
    return true;
  }
}
