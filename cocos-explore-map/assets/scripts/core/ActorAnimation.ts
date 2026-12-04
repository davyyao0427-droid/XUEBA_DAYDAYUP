import { clipRate } from './Balance';
import { ACTOR } from './Constants';

const directions = ['S', 'SE', 'E', 'NE', 'N', 'NW', 'W', 'SW'] as const;
type Rect = [number, number, number, number];
type Pair = [number, number];
type Frame = { rect: Rect; endMs: number };
type Action = 'idle' | 'walk' | 'attack' | 'air';
type Row = { idle: Frame[]; walk: Frame[]; attack?: Frame[] };
export type ActorSheet = { frameSize: Pair; anchor: Pair; metresPerPixel: number; rows: Row[] };
type TrainerClip = { x: number; y: number; fw: number; fh: number; n: number; d: number[] };
export type TrainerManifest = { frameSize: Pair; directionOrder: string[]; characters: {
  id: string; atlas: string; unitsPerPixel: number; anchorPx: Pair; anims: { idle: TrainerClip; walk: TrainerClip };
}[] };
type ClipFrames = { frames: { atlas_rect: Rect; duration_ms: number }[] };
export type CompanionManifest = { frame_size: Pair; pivot_suggestion_normalized: Pair;
  directions: Record<string, { clips: { idle: ClipFrames; walk: ClipFrames; attack: ClipFrames } }> };

export function trainerSheet(manifest: TrainerManifest, id: string): ActorSheet & { atlas: string } {
  const actor = manifest.characters.find(c => c.id === id);
  if (!actor) throw new Error(`Unknown trainer ${id}`);
  function clip(data: TrainerClip, row: number, rate = 1): Frame[] {
    let endMs = 0;
    return Array.from({ length: data.n }, (_, i) => ({
      rect: [data.x + i * data.fw, data.y + row * data.fh, data.fw, data.fh],
      endMs: endMs += data.d[i] * 1000 / (ACTOR.trainerTicksPerSecond * rate),
    }));
  }
  return { atlas: actor.atlas, frameSize: manifest.frameSize, anchor: actor.anchorPx, metresPerPixel: actor.unitsPerPixel,
    rows: directions.map(d => {
      const row = manifest.directionOrder.indexOf(d);
      return { idle: clip(actor.anims.idle, row), walk: clip(actor.anims.walk, row, ACTOR.trainerWalkRate) };
    }) };
}

export function companionSheet(manifest: CompanionManifest, no?: number): ActorSheet {
  const idleRate = clipRate(no, 'idleRate'), walkRate = clipRate(no, 'walkRate'), attackRate = clipRate(no, 'attackRate');
  const [w, h] = manifest.frame_size, [px, py] = manifest.pivot_suggestion_normalized;
  function clip(data: ClipFrames, rate: number): Frame[] {
    let endMs = 0;
    return data.frames.map(f => ({ rect: f.atlas_rect, endMs: endMs += f.duration_ms / rate }));
  }
  return { frameSize: [w, h], anchor: [w * px, h * (1 - py)], metresPerPixel: ACTOR.companionMetresPerPixel,
    rows: directions.map(d => {
      const clips = manifest.directions[d].clips;
      return { idle: clip(clips.idle, idleRate), walk: clip(clips.walk, walkRate), attack: clip(clips.attack, attackRate) };
    }) };
}

export class ActorAnimation {
  private readonly sheet: ActorSheet;
  private action: Action = 'idle';
  private elapsedMs = 0;

  constructor(sheet: ActorSheet) { this.sheet = sheet; }

  get attacking() { return this.action === 'attack'; }

  attack() {
    if (!this.sheet.rows[0].attack || this.action === 'attack') return;
    this.action = 'attack';
    this.elapsedMs = 0;
  }

  update(dt: number, locomotion: Exclude<Action, 'attack'>, rate = 1) {
    if (this.action === 'attack') {
      const clip = this.sheet.rows[0].attack!;
      this.elapsedMs += dt * 1000;
      if (this.elapsedMs < clip[clip.length - 1].endMs) return;
      dt = (this.elapsedMs - clip[clip.length - 1].endMs) / 1000;
    }
    if (locomotion !== this.action) { this.action = locomotion; this.elapsedMs = 0; }
    this.elapsedMs += dt * 1000 * rate;
  }

  frame(row: number): Rect {
    const clips = this.sheet.rows[row];
    if (this.action === 'air') return clips.walk[ACTOR.airFrame].rect;
    const frames = clips[this.action]!;
    const time = this.elapsedMs % frames[frames.length - 1].endMs;
    return frames.find(f => time < f.endMs)!.rect;
  }
}
