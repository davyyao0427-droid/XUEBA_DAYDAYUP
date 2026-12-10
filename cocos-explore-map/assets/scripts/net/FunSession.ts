import type { ForestLaunch } from './ForestBridge';
import { FunApi, FunHttpError, type BallKind, type Balls, type CaptureReceipt, type DexCard,
  type Encounter, type FinishReceipt, type FunTransport } from './FunApi';
export { FunHttpError, type BallKind, type Encounter, type CaptureReceipt, type FinishReceipt } from './FunApi';

// C69: the service only accepts a throw 30 seconds after opening the run.
const captureDelayMs = 30_000;

export class FunSession {
  runId: string | null = null;
  levelMultiplier = 1;
  encounters: Encounter[] = [];
  pityThreshold = 0;
  ballMultipliers: Record<BallKind, number> = { normal: 1, advanced: 1, master: 1 };
  balls: Balls = { advanced: 0, master: 0 };
  private readonly api: FunApi;
  private readonly now: () => number;
  private readonly report: (name: string, fields: Record<string, unknown>) => void;
  private openedAt = 0;
  private readonly cards = new Map<number, DexCard>();
  private readonly receipts = new Map<number, CaptureReceipt>();
  private readonly requests = new Map<number, Promise<CaptureReceipt>>();
  private readonly selections = new Map<number, BallKind>();
  private starting?: Promise<void>;
  private ready = false;
  private outcome: boolean | null | undefined;
  private ending?: Promise<FinishReceipt>;
  private settlement?: FinishReceipt;

  constructor(launch: ForestLaunch, refresh: () => string, transport?: FunTransport,
    now = () => performance.now(), report?: (name: string, fields: Record<string, unknown>) => void) {
    this.report = (name, fields) => {
      // Telemetry can disappear with the host. A receipt must still reach the player.
      try { report?.(name, fields); } catch { /* host disconnected */ }
    };
    this.api = new FunApi(launch, refresh, transport);
    this.now = now;
    if (launch.balls) this.balls = { ...launch.balls };
  }

  get tutorial() { return this.encounters.some(e => e.slot === 0 && e.guaranteed); }
  get remainingMs() { return this.runId ? Math.max(0, captureDelayMs - (this.now() - this.openedAt)) : captureDelayMs; }
  get canThrow() { return this.ready && this.outcome === undefined && this.remainingMs === 0; }
  card(cardNo: number) { return this.cards.get(cardNo); }
  captured(slot: number) { return this.receipts.get(slot); }

  start() {
    if (this.ready) return Promise.resolve();
    this.starting ??= this.open().finally(() => { this.starting = undefined; });
    return this.starting;
  }

  private async open() {
    if (!this.runId) {
      this.report('fun_start_request', {});
      const run = await this.api.start().catch(error => {
        if (error instanceof FunHttpError && [400, 401, 403].includes(error.status)) {
          const reasons = ['STRICT_DAY', 'OUT_OF_WINDOW', 'FUN_TIME_USED_UP', 'STUDY_FIRST',
            'NO_ACTIVE_SPRITE', 'SESSION_INVALID', 'BAD_REQUEST', 'FORBIDDEN', 'BANNED', 'FEATURE_NOT_AVAILABLE'];
          this.report('fun_start_denied', { reason: reasons.includes(error.code) ? error.code : 'OTHER' });
        }
        throw error;
      });
      this.runId = run.runId;
      this.openedAt = this.now();
      this.encounters = run.encounters;
      this.levelMultiplier = run.levelMultiplier;
    }
    // Retry only the missing resources. Posting another run would close this one.
    if (!this.cards.size) {
      const dex = await this.api.dex();
      const cards = this.encounters.map(e => dex.cards.find(c => c?.no === e.cardNo));
      for (const c of cards) {
        if (!c || typeof c.name !== 'string' || !['unseen', 'seen', 'owned'].includes(c.state) ||
          !Number.isSafeInteger(c.pityMisses) || c.pityMisses < 0) throw new FunHttpError(0, 'INVALID_DEX');
      }
      for (const c of cards) this.cards.set(c!.no, c!);
      this.pityThreshold = dex.capture.pityMisses;
      this.ballMultipliers = dex.capture.ballMultiplier;
    }
    // A replay in the same game process reuses the launch file snapshot.
    this.balls = await this.api.balls();
    this.ready = true;
  }

  async capture(slot: number, choice: BallKind): Promise<CaptureReceipt> {
    const receipt = this.receipts.get(slot);
    if (receipt) return receipt;
    const pending = this.requests.get(slot);
    if (pending) return pending;
    const encounter = this.encounters.find(e => e.slot === slot);
    if (!encounter || !this.runId || !this.canThrow) throw new FunHttpError(0, 'CAPTURE_UNAVAILABLE');
    // If the receipt was lost, the server may already have charged the first choice.
    const ballKind = this.selections.get(slot) ?? choice;
    if (ballKind !== 'normal' && this.balls[ballKind] < 1) throw new FunHttpError(0, 'NO_BALL');
    this.selections.set(slot, ballKind);
    this.report('capture_request', { slot, ball: ballKind });
    const request = this.api.capture(this.runId, slot, ballKind).then(result => {
      this.receipts.set(slot, result);
      this.report('capture_result', { slot, ball: result.ballKind, hit: result.hit, pity: result.pity });
      const card = this.cards.get(encounter.cardNo)!;
      card.pityMisses = result.hit ? 0 : card.pityMisses + 1;
      if (result.hit) card.state = 'owned';
      else if (card.state === 'unseen') card.state = 'seen';
      if (result.ballKind !== 'normal') this.balls[result.ballKind] = Math.max(0, this.balls[result.ballKind] - 1);
      return result;
    }).catch(error => {
      if (error instanceof FunHttpError && error.status === 400) this.selections.delete(slot);
      throw error;
    }).finally(() => { this.requests.delete(slot); });
    this.requests.set(slot, request);
    return request;
  }

  private completed(receipt: FinishReceipt, offline: boolean) {
    this.settlement = receipt;
    this.report('fun_end', { outcome: receipt.won === null ? 'exit' : receipt.won ? 'win' : 'loss',
      elapsedMs: receipt.elapsedMs, offline });
    return receipt;
  }

  settlementChoice(choice: 'replay' | 'plaza' | 'study') {
    this.report('plaza_settlement_choice', { choice });
  }

  async finish(won: boolean | null, offlineElapsedMs?: number): Promise<FinishReceipt> {
    if (this.settlement) return this.settlement;
    if (!this.runId) {
      if (offlineElapsedMs === undefined) throw new FunHttpError(0, 'RUN_UNAVAILABLE');
      return this.completed({ won, elapsedMs: offlineElapsedMs, sprites: [] }, true);
    }
    if (this.outcome === undefined) this.outcome = won;
    if (!this.ending) {
      const runId = this.runId, outcome = this.outcome;
      const pending = [...this.requests.values()];
      this.ending = Promise.allSettled(pending).then(() => this.api.finish(runId, outcome))
        .then(receipt => this.completed(receipt, false))
        .finally(() => { this.ending = undefined; });
    }
    return this.ending;
  }
}
