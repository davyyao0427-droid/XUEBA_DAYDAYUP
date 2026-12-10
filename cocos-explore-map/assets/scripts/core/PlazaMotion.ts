import { clampPlaza, type PlazaPose } from './PlazaState';

const reportIntervalMs = 100; // G45: at most one move per 100 ms.
// The node counts arrivals in a sliding second. Keep a small margin once every
// ten sends so normal frame/network jitter does not put eleven into that window.
const moveLimit = 10;
const arrivalWindowMs = 1020;
const correctionMs = 150; // Client scheme §2.4.

export class PlazaMotion {
  private last?: PlazaPose;
  private nextReportAt = 0;
  private readonly sentAt: number[] = [];
  private correction?: { dx: number; dz: number; end: number };

  reset(spawn: PlazaPose, now: number) {
    this.last = { ...spawn };
    this.sentAt.length = 0;
    this.nextReportAt = now + reportIntervalMs;
    this.correction = undefined;
  }

  nextMove(pose: PlazaPose, now: number): PlazaPose | undefined {
    const previous = this.last;
    if (!previous || now < this.nextReportAt) return;
    if (pose.x === previous.x && pose.z === previous.z && pose.d === previous.d) return;
    if (this.sentAt.length === moveLimit) {
      if (now - this.sentAt[0] < arrivalWindowMs) return;
      this.sentAt.shift();
    }
    this.sentAt.push(now);
    this.nextReportAt = now + reportIntervalMs;
    this.last = { ...pose };
    return pose;
  }

  // The motor immediately adopts the authoritative point, so ongoing input and
  // subsequent reports start there. Only the rendering/camera offset decays.
  correct(displayed: PlazaPose, x: number, z: number, now: number) {
    this.correction = { dx: displayed.x - x, dz: displayed.z - z, end: now + correctionMs };
    if (this.last) {
      this.last.x = x;
      this.last.z = z;
    }
  }

  display(pose: PlazaPose, now: number): PlazaPose {
    const correction = this.correction;
    if (!correction) return pose;
    if (now >= correction.end) {
      this.correction = undefined;
      return pose;
    }
    const remaining = (correction.end - now) / correctionMs;
    return { ...pose, x: clampPlaza(pose.x + correction.dx * remaining),
      z: clampPlaza(pose.z + correction.dz * remaining) };
  }
}
