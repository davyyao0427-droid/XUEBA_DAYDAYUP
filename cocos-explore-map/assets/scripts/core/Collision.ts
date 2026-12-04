import { FREE_SPOT, MOTOR, TERRAIN } from './Constants';

export type Water = 'dry' | 'shallow' | 'deep';
type Circle = { x: number; z: number; r: number };
type Collider = Circle & { h: number };
type Pond = Circle & { level: number };
export type Position = { x: number; y: number; z: number };

export class Collision {
  readonly height: (x: number, z: number) => number;
  private readonly ponds: readonly Pond[];
  private readonly circles: readonly Collider[];
  private readonly limit: number;

  constructor(height: (x: number, z: number) => number, ponds: readonly Pond[], circles: readonly Collider[], limit: number) {
    this.height = height;
    this.ponds = ponds;
    this.circles = circles;
    this.limit = limit;
  }

  clamp(value: number) { return Math.min(this.limit, Math.max(-this.limit, value)); }

  surface(x: number, z: number) {
    const ground = this.height(x, z);
    const pond = this.ponds.find(p => (x - p.x) ** 2 + (z - p.z) ** 2 < (p.r * TERRAIN.pondExtent) ** 2);
    const level = pond?.level ?? -Infinity;
    const depth = level - ground;
    const water: Water = depth > MOTOR.deepDepth ? 'deep' : depth > MOTOR.shallowDepth ? 'shallow' : 'dry';
    return { water, level, ground, floor: water === 'deep' ? level - MOTOR.sink : ground,
      speedScale: water === 'deep' ? MOTOR.deepSpeed : water === 'shallow' ? MOTOR.shallowSpeed : 1 };
  }

  move(pos: Position, dx: number, dz: number) {
    const probe = MOTOR.radius * MOTOR.probe;
    const ceiling = pos.y + MOTOR.step + 1e-6; // Float32 terrain can round an exact 0.6 m step up.
    let x = this.clamp(pos.x + dx), z = this.clamp(pos.z + dz);
    if (this.height(x + Math.sign(dx) * probe, pos.z) > ceiling || this.height(x, pos.z) > ceiling) x = pos.x;
    if (this.height(x, z + Math.sign(dz) * probe) > ceiling || this.height(x, z) > ceiling) z = pos.z;
    for (const circle of this.circles) {
      if (pos.y > circle.h) continue;
      const rx = x - circle.x, rz = z - circle.z, min = circle.r + MOTOR.radius;
      const squared = rx * rx + rz * rz;
      if (squared >= min * min) continue;
      const length = Math.sqrt(squared);
      // An exact centre can occur on a warp or on descent. Use the entry side in that case.
      const angle = length ? Math.atan2(rz, rx) : Math.atan2(pos.z - circle.z, pos.x - circle.x);
      x = this.clamp(circle.x + Math.cos(angle) * min);
      z = this.clamp(circle.z + Math.sin(angle) * min);
    }
    if (this.height(x, z) <= ceiling) return { x, z };
    return { x: pos.x, z: pos.z };
  }

  private hitProp(x: number, y: number, z: number, radius: number) {
    return this.circles.some(c => y <= c.h && (x - c.x) ** 2 + (z - c.z) ** 2 < (c.r + radius) ** 2);
  }

  private walkClear(pos: Position, dx: number, dz: number, length: number) {
    let previous = this.height(pos.x, pos.z);
    for (let d: number = FREE_SPOT.stride; d <= length; d += FREE_SPOT.stride) {
      const x = pos.x + d * dx, z = pos.z + d * dz, h = this.height(x, z);
      if (Math.max(Math.abs(x), Math.abs(z)) > this.limit || h > previous + MOTOR.step ||
          this.hitProp(x, h + FREE_SPOT.clearance, z, MOTOR.radius * FREE_SPOT.probeRadius)) return false;
      previous = h;
    }
    return true;
  }

  freeSpot(pos: Position) {
    for (let i = 0; i < FREE_SPOT.exits; i++) {
      const angle = i * 2 * Math.PI / FREE_SPOT.exits;
      if (this.walkClear(pos, Math.cos(angle), Math.sin(angle), FREE_SPOT.exitLength)) return null;
    }
    for (let r: number = FREE_SPOT.from; r <= FREE_SPOT.to; r += FREE_SPOT.ringStep) {
      for (let i = 0; i < FREE_SPOT.spokes; i++) {
        const angle = i * 2 * Math.PI / FREE_SPOT.spokes + r * FREE_SPOT.twist;
        const dx = Math.cos(angle), dz = Math.sin(angle), x = pos.x + r * dx, z = pos.z + r * dz;
        if (Math.max(Math.abs(x), Math.abs(z)) >= this.limit) continue;
        const { ground, level } = this.surface(x, z);
        if (ground > pos.y + FREE_SPOT.maxRise || ground < level + FREE_SPOT.waterMargin) continue;
        const s = FREE_SPOT.stride;
        const normalY = 2 * s / Math.hypot(this.height(x - s, z) - this.height(x + s, z), 2 * s,
          this.height(x, z - s) - this.height(x, z + s));
        if (normalY > FREE_SPOT.flatNormalY && !this.hitProp(x, ground + FREE_SPOT.clearance, z, MOTOR.radius + FREE_SPOT.extraRadius) &&
            !this.walkClear(pos, dx, dz, r)) return { x, z };
      }
    }
    return null;
  }
}
