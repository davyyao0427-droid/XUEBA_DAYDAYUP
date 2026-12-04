import { XP_ORBS as X } from './Constants';
import type { Inventory } from './Inventory';
import type { Position } from './Collision';
import type { Pc } from './Pc';

type Orb = Position & {
  vx: number;
  vy: number;
  vz: number;
  value: number;
  age: number;
  attracted: boolean;
  resting: boolean;
};

export class ExperienceOrbs {
  readonly active: Orb[] = [];
  private free: Orb[] = [];
  private readonly surface: (x: number, z: number) => number;
  private readonly rng: Pc;

  constructor(surface: (x: number, z: number) => number, rng: Pc) {
    this.surface = surface;
    this.rng = rng;
  }

  spawn(x: number, y: number, z: number, value: number) {
    if (value <= 0) return;
    if (this.active.length > X.mergeAfter) {
      let best: Orb | undefined;
      let nearest = this.active.length === X.capacity ? Infinity : X.mergeRadius ** 2;
      for (let i = 0; i < X.mergeSamples; i++) {
        const orb = this.active[Math.floor(this.rng.next() * this.active.length)];
        const d = (orb.x - x) ** 2 + (orb.z - z) ** 2;
        if (!orb.attracted && d < nearest) {
          best = orb;
          nearest = d;
        }
      }
      if (best || this.active.length === X.capacity) {
        (best ?? this.active[0]).value += value;
        return;
      }
    }
    const angle = this.rng.range(0, Math.PI * 2),
      drift = this.rng.range(X.driftMin, X.driftMax);
    const orb = this.free.pop() ?? ({} as Orb);
    Object.assign(orb, {
      x,
      y: y + X.lift,
      z,
      vx: Math.cos(angle) * drift,
      vz: Math.sin(angle) * drift,
      vy: this.rng.range(X.launchMin, X.launchMax),
      value,
      age: 0,
      attracted: false,
      resting: false,
    });
    this.active.push(orb);
  }

  step(dt: number, player: Position, bag: Inventory) {
    const range = bag.stat('pickupRange', X.pickupRange),
      drag = Math.exp(-X.drag * dt);
    for (let i = this.active.length - 1; i >= 0; i--) {
      const p = this.active[i];
      p.age += dt;
      const dx = player.x - p.x,
        dy = player.y + X.targetLift - p.y,
        dz = player.z - p.z;
      const d = Math.hypot(dx, dy, dz);
      if (p.age > X.magnetDelay && d < range) p.attracted = true;
      if (p.attracted) {
        if (d < X.collectRange) {
          bag.addXp(p.value);
          this.free.push(p);
          this.active[i] = this.active[this.active.length - 1];
          this.active.pop();
          continue;
        }
        const speed = (X.magnetSpeed + p.age * X.magnetGain) / d;
        const response = Math.min(1, X.velocityResponse * dt);
        p.vx += (dx * speed - p.vx) * response;
        p.vy += (dy * speed - p.vy) * response;
        p.vz += (dz * speed - p.vz) * response;
      } else {
        if (p.resting) continue;
        p.vy -= X.gravity * dt;
        p.vx *= drag;
        p.vz *= drag;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (!p.attracted) {
        const floor = this.surface(p.x, p.z) + X.groundClearance;
        if (p.y < floor) {
          p.y = floor;
          p.vy = Math.abs(p.vy) * X.bounce;
          p.resting = p.vy < X.restSpeed && p.vx * p.vx + p.vz * p.vz < X.restHorizontalSq;
        }
      }
    }
  }
}
