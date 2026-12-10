import { TRAINERS, defaultSelection, type Trainer } from '../core/Loadout';
import type { PlazaAdmission } from './PlazaApi';
import type { PlazaPlayer, PlazaPose } from '../core/PlazaState';

export type PlazaKickReason = 'REPLACED' | 'IDLE' | 'FUN_TIME_USED_UP' | 'OUT_OF_WINDOW' | 'DRAINING' | 'BAD_MESSAGE' | 'TOKEN_INVALID';
export type PlazaMovement = PlazaPose & { slot: number };

// Both transports deliver ordered events. Timestamps for playback come from the
// receiving client's monotonic clock; tick numbers are not wall-clock times.
export type PlazaEvent =
  | { t: 'welcome'; room: string; slot: number; capacity: number; hz: number; stayMs: number; showNick: boolean; you: PlazaPose; players: PlazaPlayer[] }
  | { t: 'join'; player: PlazaPlayer }
  | { t: 'left'; slot: number }
  | { t: 'snap'; tick: number; full: boolean; players: PlazaMovement[] }
  | { t: 'fix'; x: number; z: number }
  | { t: 'kick'; reason: PlazaKickReason }
  | { t: 'disconnect' };

export interface PlazaLink {
  readonly roomId?: string;
  connect(): void;
  sendMove(x: number, z: number, d: number, m: number): void;
  leave(): void;
}

const welcomeTimeoutMs = 5_000;
const heartbeatMs = 5_000;
const silenceTimeoutMs = 15_000;
const kickReasons: ReadonlyArray<PlazaKickReason> = [
  'REPLACED', 'IDLE', 'FUN_TIME_USED_UP', 'OUT_OF_WINDOW', 'DRAINING', 'BAD_MESSAGE', 'TOKEN_INVALID',
];

function requireFrame(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid plaza frame');
}
function integer(value: unknown, min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER): number {
  requireFrame(typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max);
  return value;
}

function pose(x: unknown, z: unknown, d: unknown, m: unknown): PlazaPose {
  return { x: integer(x), z: integer(z), d: integer(d, 0, 7), m: integer(m, 0, 1) };
}
function movement(row: unknown): PlazaMovement {
  requireFrame(Array.isArray(row) && row.length === 5);
  return { slot: integer(row[0], 0), ...pose(row[1], row[2], row[3], row[4]) };
}
function player(row: unknown): PlazaPlayer {
  requireFrame(Array.isArray(row) && row.length === 10);
  const [slot, nickname, trainer, skin, companion, level, x, z, d, m] = row;
  requireFrame(typeof nickname === 'string' && typeof trainer === 'string' && typeof skin === 'string');
  // Older profiles can have an empty avatar field. They still occupy a real seat.
  return { slot: integer(slot, 0), nickname,
    trainer: Object.prototype.hasOwnProperty.call(TRAINERS, trainer) ? trainer as Trainer : defaultSelection.trainer,
    skin: skin === 'knight' ? skin : defaultSelection.skin,
    companion: integer(companion, 1), level: integer(level, 1), ...pose(x, z, d, m) };
}

type ServerFrame = Exclude<PlazaEvent, { t: 'disconnect' }> | { t: 'pong' };
function decodeFrame(raw: unknown): ServerFrame {
  requireFrame(typeof raw === 'string');
  const frame = JSON.parse(raw);
  requireFrame(frame && typeof frame === 'object');
  switch (frame.t) {
    case 'welcome': {
      const capacity = integer(frame.cap, 1);
      requireFrame(typeof frame.room === 'string' && frame.room.length && typeof frame.showNick === 'boolean' &&
        Array.isArray(frame.you) && frame.you.length === 3 && Array.isArray(frame.ps));
      return { t: 'welcome', room: frame.room, slot: integer(frame.slot, 0, capacity - 1), capacity,
        hz: integer(frame.hz, 1), stayMs: integer(frame.stayMs, 0), showNick: frame.showNick,
        you: pose(frame.you[0], frame.you[1], frame.you[2], 0), players: frame.ps.map(player) };
    }
    case 'join': return { t: 'join', player: player(frame.p) };
    case 'left': return { t: 'left', slot: integer(frame.s, 0) };
    case 'fix': return { t: 'fix', x: integer(frame.x), z: integer(frame.z) };
    case 'snap':
      requireFrame(Array.isArray(frame.ps));
      return { t: 'snap', tick: integer(frame.n, 0), full: integer(frame.f, 0, 1) === 1, players: frame.ps.map(movement) };
    case 'kick':
      requireFrame(kickReasons.includes(frame.r));
      return { t: 'kick', reason: frame.r };
    case 'pong':
      integer(frame.c, 0);
      return { t: 'pong' };
    default: throw new Error('Unknown plaza frame');
  }
}

type SocketFactory = (url: string) => WebSocket;

// A link consumes one admission. The owner requests a new admission for each retry.
export class RealPlazaLink implements PlazaLink {
  private readonly admission: PlazaAdmission;
  private readonly emit: (event: PlazaEvent) => void;
  private readonly openSocket: SocketFactory;
  private phase: 'new' | 'connecting' | 'waiting' | 'ready' | 'closed' = 'new';
  private socket?: WebSocket;
  private deadline?: ReturnType<typeof setTimeout>;
  private heartbeat?: ReturnType<typeof setInterval>;
  private lastFrameAt = 0;
  private sequence = 0;

  constructor(admission: PlazaAdmission, emit: (event: PlazaEvent) => void,
    openSocket: SocketFactory = url => new WebSocket(url)) {
    this.admission = admission;
    this.emit = emit;
    this.openSocket = openSocket;
  }

  get roomId() { return this.admission.roomId; }

  connect() {
    if (this.phase !== 'new') return;
    this.phase = 'connecting';
    try {
      const socket = this.openSocket(this.admission.wsUrl);
      this.socket = socket;
      this.deadline = setTimeout(() => this.finish({ t: 'disconnect' }), welcomeTimeoutMs);
      socket.onopen = () => {
        if (this.phase !== 'connecting') return;
        this.phase = 'waiting';
        this.send({ t: 'hello', token: this.admission.token, v: 1 });
      };
      socket.onmessage = event => this.receive(event.data);
      socket.onerror = socket.onclose = () => this.finish({ t: 'disconnect' });
    } catch {
      this.finish({ t: 'disconnect' });
    }
  }

  private receive(raw: unknown) {
    if (this.phase === 'closed') return;
    let frame: ServerFrame;
    try {
      frame = decodeFrame(raw);
      if (frame.t !== 'kick') requireFrame(frame.t === 'welcome' ? this.phase === 'waiting' : this.phase === 'ready');
    } catch {
      this.finish({ t: 'disconnect' });
      return;
    }
    this.lastFrameAt = Date.now();
    if (frame.t === 'kick') {
      this.finish(frame);
      return;
    }
    if (frame.t === 'welcome') {
      clearTimeout(this.deadline);
      this.phase = 'ready';
      this.heartbeat = setInterval(() => {
        if (Date.now() - this.lastFrameAt >= silenceTimeoutMs) this.finish({ t: 'disconnect' });
        else this.send({ t: 'ping', c: ++this.sequence });
      }, heartbeatMs);
    }
    if (frame.t !== 'pong') this.emit(frame);
  }

  private send(message: object) {
    try { this.socket?.send(JSON.stringify(message)); }
    catch { this.finish({ t: 'disconnect' }); }
  }

  sendMove(x: number, z: number, d: number, m: number) {
    if (this.phase === 'ready') this.send({ t: 'move', x, z, d, m });
  }

  leave() { this.finish(); }

  private finish(event?: Extract<PlazaEvent, { t: 'kick' | 'disconnect' }>) {
    if (this.phase === 'closed') return;
    const notifyLeave = !event && this.phase === 'ready';
    this.phase = 'closed'; // Native can report both error and close on a deliberate leave.
    clearTimeout(this.deadline);
    clearInterval(this.heartbeat);
    const socket = this.socket;
    this.socket = undefined;
    if (socket) {
      // The JSB binding still invokes these handlers while closing.
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = () => {};
      if (notifyLeave) {
        try { socket.send(JSON.stringify({ t: 'leave' })); } catch { /* Link already lost. */ }
      }
      try { if (socket.readyState !== 3) socket.close(); } catch { /* Native may have already closed it. */ }
    }
    if (event) this.emit(event);
  }
}
