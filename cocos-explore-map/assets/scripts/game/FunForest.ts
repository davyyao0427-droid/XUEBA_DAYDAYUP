import { FunHttpError, type BallKind, type Encounter, type FunSession } from '../net/FunSession';
import type { Site } from '../core/Interactables';
import type { QuitReason } from '../net/ForestBridge';

import type { PlazaLimit } from './PlazaDialog';

export type SettlementChoice = 'study' | 'replay' | 'plaza';
export function settlementChoices(won: boolean): SettlementChoice[] {
  return won ? ['replay', 'plaza'] : ['study', 'replay', 'plaza'];
}
export type ForestNavigation = {
  replay(): void;
  plaza(reason?: PlazaLimit): void;
};

type Receipt = Awaited<ReturnType<FunSession['capture']>>;
type Settlement = Awaited<ReturnType<FunSession['finish']>>;
export type FunPage =
  | { kind: 'tutorial' | 'offline' | 'leaving' }
  | { kind: 'denied'; code: string }
  | { kind: 'choice'; target: Encounter; error?: boolean }
  | { kind: 'waiting' | 'retry'; target: Encounter; ball: BallKind }
  | { kind: 'result'; target: Encounter; receipt: Receipt }
  | { kind: 'finishing' | 'finishRetry'; won: boolean | null; seconds: number }
  | { kind: 'settlement'; result: Settlement };

function terminalReason(error: unknown) {
  if (!(error instanceof FunHttpError)) return;
  if (error.status === 401) return 'needLogin';
  if (error.status === 403) return error.code;
  if (error.status === 404 || error.status === 410) return 'runUnavailable';
}

// A player leaving an unconfirmed request gives the original finish one last bounded chance.
const maxDepartureWaitMs = 1500;

export class FunForest {
  page?: FunPage;
  readonly cages = new Map<number, Encounter>();
  private queuedGuard?: Encounter;
  private readonly lastCapture = new Set<number>();
  private changed?: () => void;
  private disposed = false;
  private departing = false;
  offline = false;

  readonly session: FunSession;
  private readonly quit: (reason: QuitReason, runId: string | null) => void;

  private readonly navigation?: ForestNavigation;

  constructor(session: FunSession, quit: (reason: QuitReason, runId: string | null) => void, navigation?: ForestNavigation) {
    this.session = session;
    this.quit = quit;
    this.navigation = navigation;
  }

  async open(matched = false) {
    try {
      await this.session.start();
      if (this.session.tutorial) this.page = { kind: 'tutorial' };
    } catch (e) {
      if (e instanceof FunHttpError && (e.status === 403 || e.status === 401)) {
        if (matched && e.status === 403 && this.navigation &&
          (e.code === 'STRICT_DAY' || e.code === 'OUT_OF_WINDOW' || e.code === 'FUN_TIME_USED_UP' || e.code === 'STUDY_FIRST')) {
          this.navigation.plaza(e.code);
          return;
        }
        this.page = { kind: 'denied', code: terminalReason(e)! };
      } else {
        this.offline = true;
        this.page = { kind: 'offline' };
      }
    }
  }
  bind(sites: Site[], changed: () => void) {
    this.changed = changed;
    const cages = sites.filter(site => site.kind === 'cage');
    for (const target of this.session.encounters) {
      if (target.kind !== 'cage') continue;
      const cage = cages[target.slot];
      if (!cage) throw new Error('缺少捕获笼');
      cage.species = target.cardNo;
      this.cages.set(cage.id, target);
    }
  }
  setPage(page?: FunPage) {
    if (this.disposed || this.departing) return;
    this.page = page;
    this.changed?.();
  }
  dispose() { this.disposed = true; }
  get guard() { return this.session.encounters.find(target => target.kind === 'guard'); }
  get waitingForGuard() { return !!this.queuedGuard; }
  guardDefeated() {
    if (!this.offline) this.queuedGuard = this.guard;
  }
  offerGuard() {
    if (!this.queuedGuard || this.page || !this.session.canThrow) return;
    const target = this.queuedGuard;
    this.queuedGuard = undefined;
    this.offer(target);
  }
  interceptPortal() {
    if (!this.queuedGuard) return false;
    this.offerGuard();
    return true;
  }
  offer(target: Encounter) {
    if (!this.session.canThrow || this.lastCapture.has(target.slot) || this.page || this.offline) return;
    this.lastCapture.add(target.slot);
    this.setPage({ kind: 'choice', target });
  }
  async throwBall(ball: BallKind) {
    const p = this.page;
    if (!p || (p.kind !== 'choice' && p.kind !== 'retry') || (p.kind === 'retry' && p.ball !== ball)) return;
    if (p.kind === 'choice' && ball !== 'normal' && this.session.balls[ball] <= 0) return;
    this.setPage({ kind: 'waiting', ball, target: p.target });
    try {
      const receipt = await this.session.capture(p.target.slot, ball);
      this.setPage({ kind: 'result', target: p.target, receipt });
    } catch (e) {
      const code = terminalReason(e);
      if (code) this.setPage({ kind: 'denied', code });
      else if (e instanceof FunHttpError && e.status === 400) this.setPage({ kind: 'choice', target: p.target, error: true });
      else this.setPage({ kind: 'retry', target: p.target, ball });
    }
  }
  async finish(won: boolean | null, seconds: number) {
    if (this.page?.kind === 'finishing' || this.page?.kind === 'settlement') return;
    this.setPage({ kind: 'finishing', won, seconds });
    try {
      const result = await this.session.finish(won, Math.round(seconds * 1000));
      this.setPage({ kind: 'settlement', result });
    } catch (e) {
      const code = terminalReason(e);
      if (code) this.setPage({ kind: 'denied', code });
      else this.setPage({ kind: 'finishRetry', won, seconds });
    }
  }
  async abandon() {
    const page = this.page;
    if (this.departing || !page || !['waiting', 'retry', 'finishing', 'finishRetry'].includes(page.kind)) return;
    const won = page.kind === 'finishing' || page.kind === 'finishRetry' ? page.won : null;
    this.setPage({ kind: 'leaving' });
    this.departing = true;
    let timer: ReturnType<typeof setTimeout>;
    try {
      await Promise.race([
        this.session.finish(won),
        new Promise<void>(resolve => { timer = setTimeout(resolve, maxDepartureWaitMs); }),
      ]);
    } catch {
      // Returning home re-reads the account. The client never infers a capture or settlement.
    } finally {
      clearTimeout(timer!);
      if (!this.disposed) this.leave(won === null ? 'exit' : 'normal');
    }
  }
  chooseSettlement(choice: SettlementChoice) {
    const page = this.page;
    if (this.disposed || this.departing || page?.kind !== 'settlement' || page.result.won === null ||
      !settlementChoices(page.result.won).includes(choice)) return;
    this.departing = true;
    this.session.settlementChoice(choice);
    if (choice === 'study') this.leave('study');
    else if (choice === 'replay') this.navigation?.replay();
    else this.navigation?.plaza();
  }
  leave(reason: QuitReason) { this.quit(reason, this.session.runId); }
}
