import { BOSS as B, ENEMIES as E, MOTOR } from './Constants';
import type { BossPattern } from './BossBrain';
import type { Position } from './Collision';
import type { EnemyCue } from './EnemyWorld';
import type { EnemyTerrain, EnemyElement } from './SpawnDirector';
import type { Pc } from './Pc';

type Body = Position & {
  radius: number;
  height: number;
  element: EnemyElement;
  faceX: number;
  faceZ: number;
  attackTime: number;
};
type Impacts = {
  cue: (event: EnemyCue) => void;
  shot: (angle: number, speed: number, power: number, life: number) => void;
  strike: (power: number) => void;
  poolHit: (fraction: number) => void;
};
type Rush = { dx: number; dz: number; left: number; hit: boolean };
type Leap = { start: Position; end: Position; age: number };
type Wave = { at: Position; radius: number; hit: boolean };
type Field = { at: Position; until: number };

/** Delays live on the fight clock. Nothing in a cast uses browser timers or survives its owner. */
export class BossAttacks {
  private body: Body;
  private terrain: EnemyTerrain;
  private rng: Pc;
  private impacts: Impacts;
  private target!: Position;
  private clock = 0;
  private holdUntil = 0;
  private queue: { at: number; fire: () => void }[] = [];
  private waves: Wave[] = [];
  private fields: Field[] = [];
  private nextFieldHit = 0;
  private rush?: Rush;
  private leap?: Leap;

  constructor(body: Body, terrain: EnemyTerrain, rng: Pc, impacts: Impacts) {
    this.body = body;
    this.terrain = terrain;
    this.rng = rng;
    this.impacts = impacts;
  }

  private floor(p: Position, dx = 0, dz = 0): Position {
    const x = this.terrain.clamp(p.x + dx),
      z = this.terrain.clamp(p.z + dz);
    return { x, z, y: this.terrain.height(x, z) };
  }
  private cue(kind: EnemyCue['kind'], p: Position, radius: number, duration: number, to?: Position) {
    this.impacts.cue({
      kind,
      at: { x: p.x, y: p.y, z: p.z },
      element: this.body.element,
      radius,
      duration,
      to,
    });
  }
  private later(delay: number, fire: () => void) {
    this.queue.push({ at: this.clock + delay, fire });
  }
  private angle() {
    return Math.atan2(this.target.z - this.body.z, this.target.x - this.body.x);
  }
  private groundHit(at: Position, radius: number, power: number) {
    if (Math.hypot(this.target.x - at.x, this.target.z - at.z) < radius && this.target.y - at.y < B.hitCeiling)
      this.impacts.strike(power);
  }
  private warnArea(at: Position, radius: number, wait: number, power: number, land?: () => void) {
    this.cue('telegraph', at, radius, wait);
    this.later(wait, () => {
      this.cue('impact', at, radius, E.shotPose);
      this.groundHit(at, radius, power);
      land?.();
    });
  }
  private scatter(count: number, offset: number, place: (at: Position, index: number) => void) {
    for (let i = 0; i < count; i++)
      place(
        this.floor(
          this.target,
          i ? this.rng.range(-offset, offset) : 0,
          i ? this.rng.range(-offset, offset) : 0,
        ),
        i,
      );
  }
  private rays(count: number, start: number, speed: number, power: number, life: number = B.shotLife) {
    this.body.attackTime = E.shotPose;
    for (let i = 0; i < count; i++) this.impacts.shot(start + (i * Math.PI * 2) / count, speed, power, life);
  }
  private charge(fury: boolean) {
    const p = B.rush,
      a = this.angle(),
      dx = Math.cos(a),
      dz = Math.sin(a);
    this.holdUntil = this.clock + p.warn + p.time;
    this.cue('line-warning', this.body, p.radius, p.warn, this.floor(this.body, dx * p.length, dz * p.length));
    this.later(p.warn, () => {
      this.rush = { dx, dz, left: p.time, hit: false };
    });
    if (fury) this.later(p.warn + p.time, () => this.charge(false));
    return fury ? p.furyCooldown : p.cooldown;
  }
  private wave(fury: boolean) {
    const p = B.wave,
      count = fury ? p.furyBursts : p.bursts;
    this.cue('telegraph', this.body, p.warnRadius, p.warn);
    this.holdUntil = this.clock + p.warn + (count - 1) * p.repeat;
    for (let i = 0; i < count; i++)
      this.later(p.warn + i * p.repeat, () => {
        const at = this.floor(this.body),
          radius = this.body.radius + MOTOR.radius;
        this.waves.push({ at, radius, hit: false });
        this.cue('shockwave', at, radius, (p.end - radius) / p.speed);
      });
    return p.cooldown + count * 0.3;
  }
  private signature(fury: boolean) {
    const p = B.signature,
      element = this.body.element;
    const target = this.floor(this.target),
      start = this.floor(this.body);
    const show = () => this.cue('signature', start, p.leapRadius, E.shotPose, target);
    if (element === '一般') {
      this.later(B.wave.warn, show);
      return this.wave(fury);
    }
    if (element === '土') {
      this.cue('telegraph', target, p.leapRadius, p.leapTime);
      this.leap = { start, end: target, age: 0 };
      this.later(p.leapTime, () => {
        show();
        this.groundHit(target, p.leapRadius, p.leapPower);
      });
    } else {
      const lines = element === '钢' ? (fury ? 3 : 2) : 1;
      const base = this.angle();
      for (let i = 0; i < lines; i++) {
        const a = base + (lines === 1 ? 0 : ((i + 0.5) * Math.PI) / lines);
        const dx = Math.cos(a),
          dz = Math.sin(a);
        const from = lines === 1 ? start : this.floor(target, -dx * p.line, -dz * p.line);
        const end = this.floor(target, dx * p.line, dz * p.line),
          wait = p.warn + i * p.stagger;
        this.cue('line-warning', from, p.width, wait, end);
        this.later(wait, () => {
          this.cue('signature', from, p.width, E.shotPose, end);
          const x = end.x - from.x,
            z = end.z - from.z;
          const f = Math.max(
            0,
            Math.min(1, ((this.target.x - from.x) * x + (this.target.z - from.z) * z) / (x * x + z * z || 1)),
          );
          this.groundHit(this.floor(from, x * f, z * f), p.width + MOTOR.radius, p.power);
        });
      }
    }
    return fury ? p.furyCooldown : p.cooldown;
  }

  cast(pattern: BossPattern, fury: boolean, player: Position): number {
    this.target = player;
    this.body.attackTime = E.shotPose;
    switch (pattern) {
      case 'signature':
        return this.signature(fury);
      case 'charge':
        return this.charge(fury);
      case 'wave':
        return this.wave(fury);
      case 'slams': {
        const p = B.slam;
        const burst = () =>
          this.scatter(p.count, p.scatter, (at) => this.warnArea(at, p.radius, p.warn, p.power));
        burst();
        if (fury) this.later(p.repeat, burst);
        return fury ? p.furyCooldown : p.cooldown;
      }
      case 'ring': {
        const p = B.ring,
          n = fury ? p.furyRays : p.rays,
          base = this.rng.range(0, Math.PI * 2);
        this.cue('telegraph', this.body, p.warnRadius, p.warn);
        for (let i = 0; i < (fury ? p.furyBursts : 1); i++)
          this.later(p.warn + i * p.repeat, () => {
            this.rays(n, base + (i * Math.PI) / n, p.speed, p.power);
            this.cue('pulse', this.body, B.signature.leapRadius, E.shotPose);
          });
        return p.cooldown + (fury ? 0.8 : 0);
      }
      case 'volley': {
        const p = B.volley,
          n = fury ? p.furyBursts : p.bursts;
        this.cue('pulse', this.body, this.body.radius * 2, p.warn);
        for (let i = 0; i < n; i++)
          this.later(p.warn + i * p.repeat, () => {
            const a = this.angle();
            for (let j = -p.halfFan; j <= p.halfFan; j++)
              this.impacts.shot(a + j * p.spread, p.speed, p.power, p.life);
          });
        return p.cooldown + n * 0.2;
      }
      case 'spiral': {
        const p = B.spiral,
          start = this.rng.range(0, Math.PI * 2),
          sign = this.rng.next() < 0.5 ? -1 : 1;
        this.holdUntil = this.clock + p.warn + p.duration;
        this.cue('telegraph', this.body, p.warnRadius, p.warn);
        for (let i = 1; i <= p.duration * p.rate; i++)
          this.later(p.warn + i / p.rate, () =>
            this.rays(p.arms, start + (sign * p.spin * i) / p.rate, p.speed, p.power, p.life),
          );
        return p.cooldown;
      }
      case 'meteor': {
        const p = B.meteor;
        for (let i = 0; i < p.count; i++)
          this.later(i * p.repeat, () => {
            const scatter = () => (i % 3 ? this.rng.range(-p.scatter, p.scatter) : 0);
            const at = this.floor(this.target, scatter(), scatter());
            this.cue('meteor', at, p.radius, p.warn);
            this.warnArea(at, p.radius, p.warn, p.power);
          });
        return p.cooldown;
      }
      case 'pools': {
        const p = B.pool;
        this.scatter(p.count, p.scatter, (at) =>
          this.warnArea(at, p.initial, p.warn, 1, () => {
            this.fields.push({ at, until: this.clock + p.life });
            this.cue('pool', at, p.radius, p.life);
          }),
        );
        return p.cooldown;
      }
    }
  }

  /** Returns true while a cast controls the guardian's position. */
  step(dt: number, player: Position) {
    this.clock += dt;
    this.target = player;
    for (let i = 0; i < this.queue.length;) {
      const action = this.queue[i];
      if (action.at > this.clock + 1e-9) {
        i++;
        continue;
      }
      this.queue.splice(i, 1);
      action.fire();
    }
    const p = B.pool;
    this.fields = this.fields.filter((field) => field.until > this.clock);
    if (
      this.fields.length &&
      this.clock >= this.nextFieldHit &&
      this.fields.some(
        ({ at }) => Math.hypot(at.x - player.x, at.z - player.z) < p.radius && player.y - at.y < p.ceiling,
      )
    ) {
      this.nextFieldHit = this.clock + p.tick;
      this.impacts.poolHit(p.healthFraction);
    }
    for (const w of this.waves) {
      const old = w.radius,
        d = Math.hypot(player.x - w.at.x, player.z - w.at.z);
      w.radius += B.wave.speed * dt;
      if (!w.hit && d >= old - B.wave.thickness && d <= Math.min(B.wave.end, w.radius) + B.wave.thickness) {
        w.hit = true;
        if (player.y - this.terrain.height(player.x, player.z) < B.wave.jump) this.impacts.strike(B.wave.power);
      }
    }
    this.waves = this.waves.filter((w) => w.radius < B.wave.end);
    const body = this.body,
      leap = this.leap,
      rush = this.rush;
    if (leap) {
      leap.age += dt;
      const f = Math.min(1, leap.age / B.signature.leapTime);
      body.x = leap.start.x + (leap.end.x - leap.start.x) * f;
      body.z = leap.start.z + (leap.end.z - leap.start.z) * f;
      body.y =
        this.terrain.height(body.x, body.z) + B.signature.leapHeight * B.signature.leapTime * f * (1 - f);
      if (f >= 1) this.leap = undefined;
      return true;
    }
    if (rush) {
      const step = Math.min(dt, rush.left) * B.rush.speed;
      const next = this.floor(body, rush.dx * step, rush.dz * step);
      if (!this.terrain.blocked(next.x, next.y, next.z, body.radius)) Object.assign(body, next);
      body.faceX = rush.dx;
      body.faceZ = rush.dz;
      if (
        !rush.hit &&
        Math.hypot(player.x - body.x, player.z - body.z) < body.radius + B.rush.radius &&
        player.y - body.y < B.hitCeiling
      ) {
        rush.hit = true;
        this.impacts.strike(B.rush.power);
      }
      rush.left -= dt;
      if (rush.left <= 1e-9) this.rush = undefined;
      return true;
    }
    return this.clock < this.holdUntil;
  }
}
