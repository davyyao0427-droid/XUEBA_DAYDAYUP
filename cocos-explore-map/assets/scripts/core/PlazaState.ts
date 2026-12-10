import { dirRow } from './Direction';
import type { Skin, Trainer } from './Loadout';

// Protocol positions are centimetres. The world renderer converts them to metres once.
export const PLAZA = {
  capacity: 20,
  halfSizeCm: 2000,
  interpolationMs: 150,
  fadeMs: 300,
  tickHz: 10,
} as const;

const maxGapMs = 1000;
const sampleLimit = 16;

export type PlazaPose = { x: number; z: number; d: number; m: number };
export type PlazaPlayer = PlazaPose & {
  slot: number; nickname: string; trainer: Trainer; skin: Skin; companion: number; level: number;
};
type Sample = PlazaPose & { time: number };

export function clampPlaza(cm: number) {
  return Math.max(-PLAZA.halfSizeCm, Math.min(PLAZA.halfSizeCm, cm));
}

export function plazaSpawn(slot: number, capacity: number = PLAZA.capacity): PlazaPose {
  // Same slot ordering and radius as plazaRoom.admit in the Go service.
  const angle = 2 * Math.PI * slot / capacity;
  const radius = PLAZA.halfSizeCm / 2;
  return { x: Math.round(radius * Math.cos(angle)) || 0, z: Math.round(radius * Math.sin(angle)) || 0, d: 0, m: 0 };
}

export function plazaDirection(fx: number, fz: number) {
  return dirRow(fx, fz, 0);
}

const diagonal = Math.SQRT1_2;
const facings = [
  { x: 0, z: 1 }, { x: diagonal, z: diagonal }, { x: 1, z: 0 }, { x: diagonal, z: -diagonal },
  { x: 0, z: -1 }, { x: -diagonal, z: -diagonal }, { x: -1, z: 0 }, { x: -diagonal, z: diagonal },
] as const;

export function plazaFacing(direction: number) {
  return facings[direction];
}

export class PlazaState {
  private readonly members = new Map<number, PlazaPlayer>();
  private readonly history = new Map<number, Sample[]>();

  get players(): ReadonlyMap<number, PlazaPlayer> { return this.members; }

  join(player: PlazaPlayer, nowMs: number) {
    this.members.set(player.slot, { ...player });
    this.history.set(player.slot, []);
    this.sample(player.slot, player, nowMs);
  }

  leave(slot: number) {
    this.members.delete(slot);
    this.history.delete(slot);
  }

  clear() {
    this.members.clear();
    this.history.clear();
  }

  sample(slot: number, pose: PlazaPose, nowMs: number) {
    const history = this.history.get(slot);
    const member = this.members.get(slot);
    if (!history || !member) return;
    const last = history[history.length - 1];
    if (last && nowMs < last.time) return;
    // Drop the stale path immediately when a stalled player next reports a position.
    if (last && nowMs - last.time > maxGapMs) history.length = 0;
    else if (last && nowMs === last.time) history.pop();

    const point = { x: clampPlaza(pose.x), z: clampPlaza(pose.z), d: pose.d, m: pose.m };
    Object.assign(member, point);
    history.push({ ...point, time: nowMs });
    if (history.length > sampleLimit) history.shift();
  }

  pose(slot: number, nowMs: number): PlazaPose | undefined {
    const history = this.history.get(slot);
    if (!history?.length) return undefined;
    const playback = nowMs - PLAZA.interpolationMs;
    const first = history[0];
    if (playback <= first.time) return first;
    for (let i = 1; i < history.length; i++) {
      const next = history[i];
      if (playback >= next.time) continue;
      const prev = history[i - 1];
      const t = (playback - prev.time) / (next.time - prev.time);
      return { x: prev.x + (next.x - prev.x) * t, z: prev.z + (next.z - prev.z) * t, d: prev.d, m: prev.m };
    }
    return history[history.length - 1];
  }
}
