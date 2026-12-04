import { MOTOR, PAD } from './Constants';
import { Collision, type Position, type Water } from './Collision';

export type MotorInput = { x: number; z: number; run?: boolean; jump?: boolean; speedScale?: number };

export class PlayerMotor {
  x = 0; y = 0; z = 0;
  fx = 0; fz = 1;
  grounded = true;
  verticalSpeed = 0;
  speed = 0;
  water: Water = 'dry';
  shadowY = 0;
  private jumpBuffer = 0;
  private stuck = 0;
  private shoveX = 0;
  private shoveZ = 0;
  private flight?: { start: Position; end: Position; time: number };
  private readonly world: Collision;

  constructor(world: Collision, x: number, z: number) {
    this.world = world;
    this.teleport(x, z);
  }

  teleport(x: number, z: number) {
    this.flight = undefined;
    this.x = this.world.clamp(x);
    this.z = this.world.clamp(z);
    const surface = this.world.surface(this.x, this.z);
    this.y = surface.floor;
    this.water = surface.water;
    this.shadowY = Math.max(surface.ground, surface.level);
    this.grounded = true;
    this.speed = this.verticalSpeed = this.jumpBuffer = this.stuck = 0;
    this.shoveX = this.shoveZ = 0;
  }

  knockAway(from: { x: number; z: number }, force: number) {
    const dx = this.x - from.x, dz = this.z - from.z, d = Math.hypot(dx, dz);
    this.shoveX += (d ? dx / d : -this.fx) * force;
    this.shoveZ += (d ? dz / d : -this.fz) * force;
    const scale = Math.min(1, MOTOR.shoveLimit / (Math.hypot(this.shoveX, this.shoveZ) || 1));
    this.shoveX *= scale; this.shoveZ *= scale;
  }

  launch(end: Position) {
    if (!this.grounded || this.flight) return false;
    this.flight = { start: { x: this.x, y: this.y, z: this.z }, end, time: 0 };
    this.grounded = false;
    this.jumpBuffer = this.stuck = 0;
    return true;
  }

  private fly(dt: number) {
    const flight = this.flight!;
    const elapsed = Math.min(dt, PAD.duration - flight.time);
    flight.time += elapsed;
    const { start, end } = flight;
    const t = flight.time / PAD.duration, u = 1 - t;
    const controlY = 2 * (Math.max(start.y, end.y) + PAD.arcHeight) - (start.y + end.y) / 2;
    this.x = u * start.x + t * end.x;
    this.z = u * start.z + t * end.z;
    this.y = u * u * start.y + 2 * u * t * controlY + t * t * end.y;
    this.verticalSpeed = (2 * u * (controlY - start.y) + 2 * t * (end.y - controlY)) / PAD.duration;
    const surface = this.world.surface(this.x, this.z);
    this.water = surface.water;
    this.shadowY = Math.max(surface.ground, surface.level);
    if (t >= 1) {
      this.flight = undefined;
      this.verticalSpeed = PAD.landingSpeed;
    }
    return dt - elapsed;
  }

  update(dt: number, input: MotorInput) {
    if (!(dt > 0)) return;
    if (this.flight) {
      dt = this.fly(dt);
      this.speed = 0;
      if (!(dt > 0)) return;
    }
    if (input.jump) this.jumpBuffer = MOTOR.buffer;
    const length = Math.hypot(input.x, input.z);
    if (length) { this.fx = input.x / length; this.fz = input.z / length; }
    const requested = length ? (input.run ? MOTOR.run : MOTOR.walk) * (input.speedScale ?? 1) : 0;
    const steps = Math.ceil(dt / MOTOR.maxStepTime);
    let distance = 0;
    for (let i = 0; i < steps; i++) distance += this.step(dt / steps, requested);
    this.speed = distance / dt;
  }

  private step(dt: number, requested: number) {
    const start = this.world.surface(this.x, this.z);
    if (this.jumpBuffer > 0 && this.grounded && start.water !== 'deep') {
      this.verticalSpeed = MOTOR.jump;
      this.grounded = false;
      this.jumpBuffer = 0;
    }
    const stride = requested * start.speedScale * dt;
    const decay = Math.exp(-MOTOR.shoveDecay * dt);
    this.shoveX *= decay; this.shoveZ *= decay;
    const next = this.world.move(this, this.fx * stride + this.shoveX * dt, this.fz * stride + this.shoveZ * dt);
    const moved = Math.hypot(next.x - this.x, next.z - this.z);
    this.x = next.x; this.z = next.z;
    const surface = this.world.surface(this.x, this.z);
    this.water = surface.water;
    this.shadowY = Math.max(surface.ground, surface.level);
    if (this.grounded && this.y - surface.floor > MOTOR.snap) this.grounded = false;
    if (this.grounded) this.y = surface.floor;
    else this.fall(dt, surface.floor);
    this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    if (this.grounded && moved < stride * MOTOR.stuckRatio) {
      this.stuck += dt;
      if (this.stuck >= MOTOR.stuckTime) {
        this.stuck = MOTOR.retryTime;
        const spot = this.world.freeSpot(this);
        if (spot) this.teleport(spot.x, spot.z);
      }
    } else this.stuck = Math.max(0, this.stuck - MOTOR.recoveryRate * dt);
    return moved;
  }

  private fall(dt: number, floor: number) {
    const height = this.y - floor, v = this.verticalSpeed, g = MOTOR.gravity;
    this.y += v * dt - g * dt * dt / 2;
    this.verticalSpeed -= g * dt;
    if (this.y > floor) return;

    // The foot can touch down before the buffer expires partway through this step.
    const hitTime = height > 0 ? (v + Math.sqrt(v * v + 2 * g * height)) / g : 0;
    if (this.water !== 'deep' && this.jumpBuffer > 0 && hitTime <= this.jumpBuffer) {
      const rest = Math.max(0, dt - hitTime);
      this.y = floor + MOTOR.jump * rest - g * rest * rest / 2;
      this.verticalSpeed = MOTOR.jump - g * rest;
      this.jumpBuffer = 0;
    } else {
      this.y = floor;
      this.verticalSpeed = 0;
      this.grounded = true;
      this.jumpBuffer = 0;
    }
  }
}
