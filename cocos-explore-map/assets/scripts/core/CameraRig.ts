import { CAMERA } from './Constants';

type Position = { x: number; y: number; z: number };
type GroundHeight = (x: number, z: number) => number;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const follow = (from: number, to: number, rate: number, dt: number) =>
  to + (from - to) * Math.exp(-rate * dt);

export class CameraRig {
  yaw = 0;
  pitch: number = CAMERA.pitch;
  distance: number = CAMERA.distance;
  private target: Position;
  private lift = 0;

  constructor(start: Position) {
    this.target = { x: start.x, y: start.y, z: start.z };
  }

  drag(dx: number, dy: number) {
    this.yaw -= dx * CAMERA.dragSensitivity;
    this.pitch = clamp(this.pitch + dy * CAMERA.dragSensitivity, CAMERA.minPitch, CAMERA.maxPitch);
  }

  zoom(steps: number) {
    this.distance = clamp(this.distance + steps, CAMERA.minDistance, CAMERA.maxDistance);
  }

  update(target: Position, dt: number, height: GroundHeight) {
    const t = this.target;
    t.x = follow(t.x, target.x, CAMERA.horizontalRate, dt);
    t.z = follow(t.z, target.z, CAMERA.horizontalRate, dt);
    t.y = follow(t.y, target.y, CAMERA.verticalRate, dt);
    const pivot = t.y + CAMERA.pivotHeight;
    const radius = Math.cos(this.pitch) * this.distance;
    const dx = Math.sin(this.yaw) * radius, dz = Math.cos(this.yaw) * radius;
    const orbitY = pivot + Math.sin(this.pitch) * this.distance + CAMERA.eyeOffset;
    let clearY = orbitY;
    for (let i = 1; i <= CAMERA.probes; i++) {
      const k = i / CAMERA.probes;
      const ground = height(t.x + dx * k, t.z + dz * k);
      clearY += Math.max(0, ground + CAMERA.clearance - (pivot + (clearY - pivot) * k));
    }
    const lift = clearY - orbitY;
    this.lift = follow(this.lift, lift, lift > this.lift ? CAMERA.riseRate : CAMERA.fallRate, dt);
    if (Math.abs(this.lift - lift) < CAMERA.liftEpsilon) this.lift = lift;
    return {
      eye: { x: t.x + dx, y: orbitY + this.lift, z: t.z + dz },
      look: { x: t.x, y: pivot + CAMERA.lookOffset, z: t.z },
    };
  }
}
