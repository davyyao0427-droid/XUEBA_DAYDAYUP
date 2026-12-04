import { Collision, type Position, type Water } from './Collision';
import { FOLLOW } from './Constants';
import { Pc } from './Pc';

type Leader = Position & { fx: number; fz: number; speed: number; grounded: boolean };
type Target = { x: number; z: number };


export class FollowBrain {
  x: number; y: number; z: number;
  fx: number; fz: number;
  speed = 0;
  shadowY = 0;
  water: Water = 'dry';
  mode: 'idle' | 'follow' | 'wander' = 'idle';
  private readonly cos = Math.cos(FOLLOW.angle);
  private readonly sin = Math.sin(FOLLOW.angle);
  private readonly world: Collision;
  private readonly random: Pc;
  private idleTime = 0;
  private nextTrip: number = FOLLOW.idleDelay;
  private trip: Target | null = null;

  constructor(world: Collision, player: Leader, seed: number) {
    this.world = world;
    this.random = new Pc(seed);
    const slot = this.slot(player);
    this.x = slot.x; this.z = slot.z;
    this.fx = player.fx; this.fz = player.fz;
    const surface = world.surface(this.x, this.z);
    this.y = surface.floor;
    this.shadowY = Math.max(surface.ground, surface.level);
    this.water = surface.water;
  }

  private slot(p: Leader) {
    // The rendered rim extends past the trainer's walk limit, including the rear slot.
    return { x: p.x - FOLLOW.slot * (p.fx * this.cos - p.fz * this.sin),
      z: p.z - FOLLOW.slot * (p.fx * this.sin + p.fz * this.cos) };
  }

  private startTrip(p: Leader, slot: Target) {
    const angle = this.random.range(0, Math.PI * 2);
    const radius = this.random.range(FOLLOW.arrive, FOLLOW.roamRadius);
    const dx = slot.x + radius * Math.cos(angle) - p.x, dz = slot.z + radius * Math.sin(angle) - p.z;
    const scale = Math.min(1, FOLLOW.maxIdleDistance / Math.hypot(dx, dz));
    const stepX = p.x + dx * scale - this.x, stepZ = p.z + dz * scale - this.z;
    const stepScale = Math.min(1, FOLLOW.roamRadius / Math.hypot(stepX, stepZ));
    this.trip = { x: this.x + stepX * stepScale, z: this.z + stepZ * stepScale };
    this.nextTrip = this.idleTime + this.random.range(FOLLOW.minWait, FOLLOW.maxWait);
  }

  update(dt: number, player: Leader) {
    if (!(dt > 0)) return;
    const slot = this.slot(player);
    const warp = Math.hypot(slot.x - this.x, slot.z - this.z) > FOLLOW.warpDistance || Math.abs(player.y - this.y) > FOLLOW.warpHeight;
    if (warp || player.speed > 1e-5 || !player.grounded) {
      this.idleTime = 0;
      this.nextTrip = FOLLOW.idleDelay;
      this.trip = null;
    } else {
      this.idleTime += dt;
      if (this.idleTime >= this.nextTrip) this.startTrip(player, slot);
    }
    const target = this.trip ?? slot;
    const dx = target.x - this.x, dz = target.z - this.z, distance = Math.hypot(dx, dz);
    this.mode = 'idle';
    this.speed = 0;
    if (warp) {
      this.x = slot.x; this.z = slot.z;
      this.fx = player.fx; this.fz = player.fz;
    } else if (distance > (this.trip ? FOLLOW.roamArrive : FOLLOW.arrive)) {
      const speed = this.trip ? FOLLOW.roamSpeed
        : Math.min(distance * FOLLOW.gain, Math.max(FOLLOW.speed, player.speed * FOLLOW.sprint));
      const factor = this.world.surface(this.x, this.z).speedScale;
      this.speed = Math.min(distance / dt, speed * factor);
      this.fx = dx / distance; this.fz = dz / distance;
      this.x += this.fx * this.speed * dt;
      this.z += this.fz * this.speed * dt;
      this.mode = this.trip ? 'wander' : 'follow';
    }
    const surface = this.world.surface(this.x, this.z);
    this.water = surface.water;
    this.shadowY = Math.max(surface.ground, surface.level);
    this.y += (surface.floor - this.y) * (warp ? 1 : 1 - Math.exp(-FOLLOW.groundRate * dt));
  }
}
