import type { ForestLaunch } from './ForestBridge';

export type BallKind = 'normal' | 'advanced' | 'master';
export type Encounter = { slot: number; kind: 'cage' | 'guard'; cardNo: number; rarity: string; guaranteed: boolean };
export type DexCard = { no: number; name: string; state: 'unseen' | 'seen' | 'owned'; pityMisses: number };
export type CaptureReceipt = { slot: number; ballKind: BallKind; hit: boolean; pity: boolean; spriteId: string | null };
export type FinishReceipt = { won: boolean | null; elapsedMs: number; sprites: { spriteId: string; cardNo: number }[] };
export type Balls = { advanced: number; master: number };
type Run = { runId: string; levelMultiplier: number; encounters: Encounter[] };
type Dex = { cards: DexCard[]; capture: { pityMisses: number; ballMultiplier: Record<BallKind, number> } };

export class FunHttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export type FunRequest = { url: string; headers: Record<string, string>; method: 'GET' | 'POST'; body?: string; timeoutMs?: number };
export type FunTransport = (request: FunRequest) => Promise<{ status: number; text: string }>;
const timeoutMs = 8_000;

// Native Creator 3.8 provides XMLHttpRequest, including timeout and HTTP error bodies.
const send: FunTransport = request => new Promise((resolve, reject) => {
  const xhr = new XMLHttpRequest();
  xhr.open(request.method, request.url, true);
  xhr.timeout = request.timeoutMs ?? timeoutMs;
  for (const [name, value] of Object.entries(request.headers)) xhr.setRequestHeader(name, value);
  xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText });
  xhr.onerror = () => reject(new FunHttpError(0, 'NETWORK'));
  xhr.ontimeout = () => reject(new FunHttpError(0, 'TIMEOUT'));
  xhr.send(request.body);
});

function nonnegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function positive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function requireWire(valid: boolean): void {
  if (!valid) throw new FunHttpError(0, 'INVALID_RESPONSE');
}

export class FunApi {
  private readonly base: string;
  private readonly local: boolean;
  private readonly userId: string;
  private session: string;
  private readonly refresh: () => string;
  private readonly transport: FunTransport;

  constructor(launch: ForestLaunch, refresh: () => string, transport: FunTransport = send) {
    this.base = launch.apiBase.replace(/\/+$/, '');
    this.local = launch.authMode !== 'bearer'; // Pre-F08 payloads are local test launches.
    this.userId = launch.userId;
    this.session = launch.session;
    this.refresh = refresh;
    this.transport = transport;
  }

  protected async request<T>(path: string, body?: object, requestTimeoutMs = timeoutMs): Promise<T> {
    const message = body === undefined ? undefined : JSON.stringify(body);
    for (let attempt = 0; ; attempt++) {
      const session = this.session;
      const headers: Record<string, string> = this.local ? { 'X-User-Id': this.userId } : { Authorization: 'Bearer ' + session };
      if (message !== undefined) headers['Content-Type'] = 'application/json';
      const response = await this.transport({
        url: this.base + path, method: message === undefined ? 'GET' : 'POST', headers, body: message, timeoutMs: requestTimeoutMs,
      });
      if (response.status === 401 && attempt === 0) {
        try {
          if (this.session === session) this.session = this.refresh();
        } catch {
          throw new FunHttpError(401, 'SESSION_INVALID');
        }
        continue;
      }
      let result;
      try { result = JSON.parse(response.text); } catch { /* HTTP errors can have an empty body. */ }
      if (response.status < 200 || response.status >= 300) {
        throw new FunHttpError(response.status, typeof result?.error === 'string' ? result.error : 'HTTP_ERROR');
      }
      requireWire(!!result && typeof result === 'object');
      return result as T;
    }
  }

  async start() {
    const run = await this.request<Run>('/api/fun/runs', {});
    requireWire(typeof run.runId === 'string' && !!run.runId && positive(run.levelMultiplier) &&
      Array.isArray(run.encounters) && run.encounters.length === 3 && [0, 1, 2].every(slot => {
        const e = run.encounters.find(e => e?.slot === slot);
        return !!e && e.kind === (slot === 2 ? 'guard' : 'cage') && nonnegative(e.cardNo) && e.cardNo > 0 &&
          typeof e.rarity === 'string' && typeof e.guaranteed === 'boolean';
      }));
    return run;
  }
  async dex() {
    const dex = await this.request<Dex>('/api/sprites/dex');
    const rules = dex.capture;
    requireWire(Array.isArray(dex.cards) && !!rules && nonnegative(rules.pityMisses) &&
      !!rules.ballMultiplier && [rules.ballMultiplier.normal, rules.ballMultiplier.advanced, rules.ballMultiplier.master].every(positive));
    return dex;
  }
  async balls() {
    const balls = await this.request<Balls>('/api/balls');
    requireWire(nonnegative(balls.advanced) && nonnegative(balls.master));
    return balls;
  }
  async capture(runId: string, slot: number, ballKind: BallKind) {
    const receipt = await this.request<CaptureReceipt>('/api/fun/runs/' + encodeURIComponent(runId) + '/captures', { slot, ballKind });
    requireWire(receipt.slot === slot && ['normal', 'advanced', 'master'].includes(receipt.ballKind) &&
      typeof receipt.pity === 'boolean' && typeof receipt.hit === 'boolean' &&
      (receipt.hit ? typeof receipt.spriteId === 'string' && !!receipt.spriteId : receipt.spriteId === null));
    return receipt;
  }
  async finish(runId: string, won: boolean | null) {
    const receipt = await this.request<FinishReceipt>('/api/fun/runs/' + encodeURIComponent(runId) + '/finish', { won });
    requireWire((receipt.won === null || typeof receipt.won === 'boolean') && nonnegative(receipt.elapsedMs) &&
      Array.isArray(receipt.sprites) && receipt.sprites.every(s => s && positive(s.cardNo) && typeof s.spriteId === 'string'));
    return receipt;
  }
}
