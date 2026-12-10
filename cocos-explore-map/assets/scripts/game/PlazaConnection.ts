import { FunHttpError } from '../net/FunApi';
import { RealPlazaLink, type PlazaEvent, type PlazaKickReason, type PlazaLink } from '../net/PlazaLink';
import type { PlazaApi } from '../net/PlazaApi';
import { PlazaOffline } from '../net/PlazaOffline';
import type { PlazaDenial, PlazaDialogKind } from './PlazaDialog';

type Clock = { now(): number; after(ms: number, fn: () => void): () => void };
const wallClock: Clock = {
  now: () => Date.now(),
  after: (ms, fn) => { const id = setTimeout(fn, ms); return () => clearTimeout(id); },
};
type Mode = 'entering' | 'online' | 'reconnecting' | 'draining' | 'dialog' | 'away' | 'closed';
type LeaveMethod = 'return' | 'match' | 'idle' | 'time_up' | 'disconnect' | 'replaced';
type JoinReason = Exclude<PlazaDenial, 'needLogin' | 'denied'> | 'NONE' | 'SESSION_INVALID' | 'OTHER' | 'PLAZA_UNAVAILABLE';
type RoomEvent = Exclude<PlazaEvent, { t: 'disconnect' | 'kick' }>;
type View = {
  mode(mode: Mode): void;
  room(event: RoomEvent): void;
  dialog(kind: PlazaDialogKind, reason?: PlazaDenial): void;
  timeWarning(): void;
  reportEvent?(name: string, fields: Record<string, unknown>): void;
};
type Acquire = (room: string | undefined, emit: (event: PlazaEvent) => void) => Promise<PlazaLink>;
export async function joinPlaza(api: PlazaApi, room: string | undefined, emit: (event: PlazaEvent) => void) {
  const admission = await api.join(room);
  return 'offline' in admission ? new PlazaOffline(emit) : new RealPlazaLink(admission, emit);
}

const delays = [1000, 2000, 4000];
const denials: Exclude<PlazaDenial, 'needLogin' | 'denied'>[] = ['STRICT_DAY', 'STUDY_FIRST', 'FUN_TIME_USED_UP', 'OUT_OF_WINDOW',
  'BANNED', 'FEATURE_NOT_AVAILABLE'];
const kickMethods: Record<PlazaKickReason, LeaveMethod> = {
  IDLE: 'idle', REPLACED: 'replaced', FUN_TIME_USED_UP: 'time_up', OUT_OF_WINDOW: 'time_up',
  DRAINING: 'disconnect', TOKEN_INVALID: 'disconnect', BAD_MESSAGE: 'disconnect',
};

// Each admission owns one transport. Old HTTP completions and socket callbacks
// can arrive after a retry, background timeout, or a transition into the forest.
export class PlazaConnection {
  private readonly acquire: Acquire;
  private readonly view: View;
  private readonly clock: Clock;
  private mode: Mode = 'entering';
  private epoch = 0;
  private roomId?: string;
  private link?: PlazaLink;
  private failures = 0;
  private hiddenAt?: number;
  private backgroundMs = 30_000;
  private cancelBackground?: () => void;
  private cancelRetry?: () => void;
  private cancelWarning?: () => void;
  private enteredAt?: number;
  private entryPending = false;
  private reconnectPending = false;
  private skipReason?: 'unavailable' | 'disconnected';

  constructor(acquire: Acquire, view: View, clock: Clock = wallClock) {
    this.acquire = acquire;
    this.view = view;
    this.clock = clock;
  }

  get movementLink() { return this.hiddenAt === undefined && this.mode === 'online' ? this.link : undefined; }

  start(fromPreparation = false) {
    if (this.mode === 'closed') return;
    if (fromPreparation) this.report('plaza_join_request', {});
    this.entryPending = true;
    this.skipReason = undefined;
    this.failures = 0;
    void this.enter('entering');
  }

  private report(name: string, fields: Record<string, unknown>) {
    // Losing the host's telemetry sink must not interrupt navigation or reconnects.
    try { this.view.reportEvent?.(name, fields); } catch { /* host disconnected */ }
  }

  private elapsedMs() {
    return this.enteredAt === undefined ? 0 : Math.max(0, Math.round(this.clock.now() - this.enteredAt));
  }

  match(count: number) {
    this.report('plaza_match', { elapsedMs: this.elapsedMs(), count });
  }

  skip() {
    if (this.skipReason) this.report('plaza_skip', { reason: this.skipReason });
    this.skipReason = undefined;
  }

  private left(method: LeaveMethod) {
    if (this.enteredAt === undefined) return;
    this.report('plaza_leave', { elapsedMs: this.elapsedMs(), method });
    this.enteredAt = undefined;
  }

  private entryResult(result: 'success' | 'denied' | 'unavailable', reason: JoinReason, count = 0) {
    if (!this.entryPending) return;
    this.entryPending = false;
    this.report('plaza_join_result', { result, reason, count });
  }

  private reconnectResult(success: 0 | 1) {
    if (!this.reconnectPending) return;
    this.reconnectPending = false;
    this.report('plaza_reconnect', { success });
  }

  private setMode(mode: Mode) {
    this.mode = mode;
    this.view.mode(mode);
  }

  private release() {
    this.reconnectResult(0);
    this.epoch++;
    this.cancelRetry?.();
    this.cancelRetry = undefined;
    this.cancelWarning?.();
    this.cancelWarning = undefined;
    const previous = this.link;
    this.link = undefined;
    previous?.leave();
  }

  private async enter(mode: 'entering' | 'reconnecting' | 'draining') {
    this.release();
    if (this.hiddenAt !== undefined) { this.setMode('away'); return; }
    this.reconnectPending = mode === 'reconnecting';
    this.setMode(mode);
    const epoch = this.epoch;
    try {
      const link = await this.acquire(this.roomId, event => {
        if (epoch === this.epoch) this.receive(event);
      });
      if (epoch !== this.epoch) { link.leave(); return; }
      // Prefer the last room actually entered, even if a failed handshake reserved another.
      this.roomId ??= link.roomId;
      this.link = link;
      link.connect();
    } catch (error) {
      if (epoch !== this.epoch) return;
      if (error instanceof FunHttpError && (error.status === 401 || error.status === 403)) {
        const reason = denials.find(value => value === error.code);
        this.entryResult('denied', error.status === 401 ? 'SESSION_INVALID' : reason ?? 'OTHER');
        this.show('entryDenied', error.status === 401 ? 'needLogin' : reason ?? 'denied');
      } else if (mode === 'entering') {
        this.show('unavailable');
      } else {
        this.retry();
      }
    }
  }

  private receive(event: PlazaEvent) {
    if (event.t === 'disconnect') {
      this.left('disconnect');
      if (this.mode === 'entering') this.show('unavailable');
      else this.retry();
    } else if (event.t === 'kick') {
      this.left(kickMethods[event.reason]);
      if (event.reason === 'FUN_TIME_USED_UP' || event.reason === 'OUT_OF_WINDOW') {
        this.entryResult('denied', event.reason);
      }
      switch (event.reason) {
        case 'DRAINING': void this.enter('draining'); break;
        case 'TOKEN_INVALID': this.retry(); break;
        case 'BAD_MESSAGE': this.show('disconnected'); break;
        case 'IDLE': this.show('idle'); break;
        case 'REPLACED': this.show('replaced'); break;
        case 'FUN_TIME_USED_UP': this.show('timeUp'); break;
        case 'OUT_OF_WINDOW': this.show('outOfWindow'); break;
      }
    } else if (event.t === 'welcome') {
      this.reconnectResult(1);
      this.entryResult('success', 'NONE', 1 + event.players.length);
      this.enteredAt = this.clock.now();
      this.roomId = event.room;
      this.failures = 0;
      this.setMode('online');
      this.view.room(event);
      if (event.stayMs > 0) {
        this.cancelWarning = this.clock.after(Math.max(0, event.stayMs - 60_000), () => this.view.timeWarning());
      }
    } else if (this.mode === 'online') {
      this.view.room(event);
    }
  }

  private retry() {
    this.release();
    if (this.hiddenAt !== undefined) { this.setMode('away'); return; }
    if (this.failures === delays.length) { this.show('disconnected'); return; }
    const delay = delays[this.failures++];
    this.setMode('reconnecting');
    this.cancelRetry = this.clock.after(delay, () => { void this.enter('reconnecting'); });
  }

  private show(kind: PlazaDialogKind, reason?: PlazaDenial) {
    this.skipReason = kind === 'unavailable' || kind === 'disconnected' ? kind : undefined;
    // Explicit denials were settled at their source. Any other failed handshake is unavailable.
    this.entryResult('unavailable', 'PLAZA_UNAVAILABLE');
    this.release();
    this.setMode('dialog');
    this.view.dialog(kind, reason);
  }

  setBackgroundSeconds(seconds: number) {
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    this.backgroundMs = seconds * 1000;
    if (this.hiddenAt !== undefined) this.armBackground();
  }

  hide() {
    if (this.mode === 'closed' || this.hiddenAt !== undefined) return;
    this.hiddenAt = this.clock.now();
    if (this.mode === 'reconnecting' || this.mode === 'draining') this.leaveInBackground();
    this.armBackground();
  }

  private armBackground() {
    this.cancelBackground?.();
    const remaining = this.backgroundMs - (this.clock.now() - this.hiddenAt!);
    if (remaining <= 0) this.leaveInBackground();
    else this.cancelBackground = this.clock.after(remaining, () => this.leaveInBackground());
  }

  private leaveInBackground() {
    if (this.mode === 'closed' || this.mode === 'dialog' || this.mode === 'away') return;
    this.left('disconnect');
    this.release();
    this.setMode('away');
  }

  foreground() {
    if (this.hiddenAt === undefined || this.mode === 'closed') return;
    // JS timers can be suspended with the Android renderer.
    if (this.clock.now() - this.hiddenAt >= this.backgroundMs) this.leaveInBackground();
    this.hiddenAt = undefined;
    this.cancelBackground?.();
    this.cancelBackground = undefined;
    if (this.mode === 'away') this.start();
  }

  dispose(method: 'return' | 'match' | 'disconnect' = 'disconnect') {
    if (this.mode === 'closed') return;
    this.cancelBackground?.();
    this.left(method);
    this.release();
    this.setMode('closed');
  }
}
