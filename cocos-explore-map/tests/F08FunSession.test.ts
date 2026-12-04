import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createForestBridge, decodeLaunch, type ForestLaunch } from '../assets/scripts/net/ForestBridge';
import { FunHttpError, FunSession } from '../assets/scripts/net/FunSession';
import type { FunTransport, FunRequest } from '../assets/scripts/net/FunApi';

const launch: ForestLaunch = {
  apiBase: 'http://127.0.0.1:8081/', userId: '21', session: '21', authMode: 'local',
  trainerId: 'blue', skinId: 'classic', deviceTier: 'low', activeSprite: { cardNo: 129, level: 3 },
  safeArea: { left: 0, right: 0, top: 0, bottom: 0 }, locale: 'zh-CN', buildInfo: 'debug',
};
const run = {
  runId: 'cc000000000000000000000000000001', levelMultiplier: 1.16,
  encounters: [
    { slot: 2, kind: 'guard', cardNo: 205, rarity: 'SR', guaranteed: false },
    { slot: 0, kind: 'cage', cardNo: 132, rarity: 'R', guaranteed: true },
    { slot: 1, kind: 'cage', cardNo: 132, rarity: 'R', guaranteed: false },
  ],
};
const dex = {
  cards: [{ no: 132, name: '铁甲熊', state: 'seen', pityMisses: 9 }, { no: 205, name: '旋潮耳兽', state: 'owned', pityMisses: 0 }],
  capture: { pityMisses: 10, ballMultiplier: { normal: 1, advanced: 1.5, master: 2.5 } },
};
const miss = { slot: 1, ballKind: 'advanced', hit: false, pity: false, spriteId: null };
const hit = { slot: 0, ballKind: 'normal', hit: true, pity: true, spriteId: 'bb000000000000000000000000000002' };
const ended = { won: true, elapsedMs: 42_123, sprites: [{ cardNo: 132, spriteId: hit.spriteId }] };
const runPath = '/api/fun/runs';
const paths = [runPath, '/api/sprites/dex', runPath + '/' + run.runId + '/captures', runPath + '/' + run.runId + '/finish'];
const ok = (wire: unknown) => ({ status: 200, text: JSON.stringify(wire) });
type Serve = (request: FunRequest, path: string) => ReturnType<FunTransport> | Awaited<ReturnType<FunTransport>>;
function setup(serve?: Serve, data = launch, refresh: () => string = () => 'fresh',
  report?: (name: string, fields: Record<string, unknown>) => void) {
  const calls: FunRequest[] = [];
  let time = 2_000;
  const transport: FunTransport = async request => {
    calls.push(request);
    const path = new URL(request.url).pathname;
    if (serve) return serve(request, path);
    return defaults(request, path);
  };
  const session = new FunSession(data, refresh, transport, () => time, report);
  return { calls, session, tick: (ms: number) => { time += ms; } };
}
function defaults(request: FunRequest, path: string) {
  if (path === paths[0]) return ok(run);
  if (path === paths[1]) return ok(dex);
  if (path === '/api/balls') return ok({ advanced: 3, master: 0 });
  if (path === paths[2]) return ok(JSON.parse(request.body!).slot === 1 ? miss : hit);
  if (path === paths[3]) return ok(ended);
  throw Error('unexpected route ' + path);
}

test('F08 opens once, uses the three assigned slots, dex, real balances and server level snapshot', async () => {
  const { session, calls } = setup();
  await Promise.all([session.start(), session.start()]);
  await session.start();
  assert.deepEqual(calls.map(c => [c.method, new URL(c.url).pathname, c.body]), [
    ['POST', runPath, '{}'], ['GET', '/api/sprites/dex', undefined], ['GET', '/api/balls', undefined],
  ]);
  assert.ok(calls.every(c => c.url.startsWith('http://127.0.0.1:8081/api/') && c.headers['X-User-Id'] === launch.userId &&
    !c.headers.Authorization));
  assert.deepEqual(session.encounters, run.encounters);
  assert.equal(session.levelMultiplier, 1.16);
  assert.equal(session.tutorial, true);
  assert.equal(session.card(132)?.pityMisses, 9);
  assert.equal(session.pityThreshold, 10);
  assert.deepEqual(session.ballMultipliers, dex.capture.ballMultiplier);
  assert.deepEqual(session.balls, { advanced: 3, master: 0 });
});

test('F08 enforces the 30-second boundary and ball availability before sending any throw', async () => {
  const { session, tick, calls } = setup();
  await session.start();
  tick(29_999);
  assert.equal(session.remainingMs, 1);
  assert.equal(session.canThrow, false);
  await assert.rejects(session.capture(0, 'normal'), /CAPTURE_UNAVAILABLE/);
  tick(1);
  assert.equal(session.canThrow, true);
  await assert.rejects(session.capture(2, 'master'), /NO_BALL/);
  await assert.rejects(session.capture(9, 'normal'), /CAPTURE_UNAVAILABLE/);
  assert.equal(calls.length, 3);
});

test('F08 duplicate taps share one pending throw and only a receipt changes the balance, ownership and species pity', async () => {
  let resolve!: (v: ReturnType<typeof ok>) => void;
  const { session, tick, calls } = setup((r, path) => path === paths[2] && JSON.parse(r.body!).slot === 1
    ? new Promise(done => { resolve = done; }) : defaults(r, path));
  await session.start();
  tick(30_000);
  const first = session.capture(1, 'advanced');
  const second = session.capture(1, 'normal');
  assert.equal(session.captured(1), undefined);
  assert.equal(session.balls.advanced, 3);
  assert.equal(session.card(132)?.pityMisses, 9);
  assert.equal(calls.filter(c => c.url.endsWith('/captures')).length, 1);
  resolve(ok(miss));
  assert.deepEqual(await Promise.all([first, second]), [miss, miss]);
  assert.deepEqual(await session.capture(1, 'master'), miss);
  assert.equal(calls.filter(c => c.url.endsWith('/captures')).length, 1);
  assert.equal(session.balls.advanced, 2);
  assert.equal(session.card(132)?.pityMisses, 10);
  assert.equal(session.card(132)?.state, 'seen');
  assert.deepEqual(await session.capture(0, 'normal'), hit);
  assert.equal(session.card(132)?.pityMisses, 0);
  assert.equal(session.card(132)?.state, 'owned');
});

for (const [stage, path] of paths.entries()) {
  const name = ['start', 'dex', 'capture', 'finish'][stage];
  for (const failure of ['timeout', 'service error']) {
    test('F08 ' + name + ' handles ' + failure + ' and recovers on explicit retry', async () => {
      let failed = false;
      const { session, tick, calls } = setup((r, actual) => {
        if (!failed && actual === path) {
          failed = true;
          if (failure === 'timeout') throw new FunHttpError(0, 'TIMEOUT');
          return { status: 503, text: '{"error":"DEPENDENCY_UNAVAILABLE"}' };
        }
        return defaults(r, actual);
      });
      const prior = failure === 'timeout' ? /TIMEOUT/ : /DEPENDENCY_UNAVAILABLE/;
      if (stage <= 1) {
        await assert.rejects(session.start(), prior);
        assert.equal(session.canThrow, false);
        assert.equal(session.runId, stage === 1 ? run.runId : null);
        await session.start();
        assert.equal(session.runId, run.runId);
        assert.equal(session.card(205)?.state, 'owned');
      } else {
        await session.start();
        tick(30_000);
        if (stage === 2) {
          await assert.rejects(session.capture(1, 'advanced'), prior);
          assert.equal(session.captured(1), undefined);
          assert.equal(session.balls.advanced, 3);
          assert.deepEqual(await session.capture(1, 'normal'), miss);
          assert.equal(session.balls.advanced, 2);
        } else {
          await assert.rejects(session.finish(true), prior);
          assert.equal(session.canThrow, false);
          assert.deepEqual(await session.finish(null), ended);
          assert.deepEqual(await session.finish(false), ended);
        }
      }
      const attempts = calls.filter(call => new URL(call.url).pathname === path);
      assert.equal(attempts.length, 2);
      assert.deepEqual(attempts[0], attempts[1]);
      if (stage !== 0) assert.equal(calls.filter(r => new URL(r.url).pathname === runPath).length, 1);
    });
  }
}

test('F08 distinct run outcomes are posted exactly once, including explicit null for voluntary exit', async () => {
  for (const won of [true, false, null]) {
    const { session, calls } = setup((r, path) => path === paths[3]
      ? ok({ won: JSON.parse(r.body!).won, sprites: [], elapsedMs: 24_000 }) : defaults(r, path));
    await session.start();
    const receipts = await Promise.all([session.finish(won), session.finish(false)]);
    assert.deepEqual(receipts[0], { won, elapsedMs: 24_000, sprites: [] });
    assert.deepEqual(receipts[1], receipts[0]);
    assert.deepEqual(calls.filter(c => c.url.endsWith('/finish')).map(c => JSON.parse(c.body!)), [{ won }]);
  }
});

test('F08 handles start permission refusal, invalid dex, confirmed bad capture and malformed receipts', async () => {
  const denied = setup(() => ({ status: 403, text: '{"error":"STUDY_FIRST"}' }));
  await assert.rejects(denied.session.start(), e => e instanceof FunHttpError && e.status === 403 && e.code === 'STUDY_FIRST');
  assert.equal(denied.session.canThrow, false);
  assert.equal(denied.calls.length, 1);
  const missing = setup((r, path) => path === paths[1] ? ok({ ...dex, cards: [] }) : defaults(r, path));
  await assert.rejects(missing.session.start(), /INVALID_DEX/);
  assert.equal(missing.session.canThrow, false);
  let n = 0;
  const { session, tick, calls } = setup((r, path) => {
    if (path === paths[2] && n++ === 0) return { status: 400, text: '{"error":"BAD_REQUEST"}' };
    if (path === paths[2] && n === 2) return ok({ ...hit, hit: 'maybe' });
    return defaults(r, path);
  });
  await session.start();
  tick(30_000);
  await assert.rejects(session.capture(0, 'advanced'), /BAD_REQUEST/);
  await assert.rejects(session.capture(0, 'normal'), /INVALID_RESPONSE/);
  assert.equal(session.captured(0), undefined);
  assert.equal(session.balls.advanced, 3);
  assert.equal(session.card(132)?.state, 'seen');
  assert.deepEqual(await session.capture(0, 'advanced'), hit);
  assert.deepEqual(calls.filter(c => c.url.endsWith('/captures')).map(c => JSON.parse(c.body!).ballKind),
    ['advanced', 'normal', 'normal']);
});

test('F08 401 uses the bridge once and replays the identical request with refreshed Bearer credentials', async () => {
  let refreshed = 0;
  const data = decodeLaunch(JSON.stringify({ ...launch, authMode: 'bearer', session: 'initial', balls: { advanced: 2, master: 1 } }));
  const { session, calls } = setup((r, path) => r.headers.Authorization === 'Bearer initial'
    ? { status: 401, text: '' } : defaults(r, path), data, () => { refreshed++; return 'fresh'; });
  await session.start();
  assert.equal(refreshed, 1);
  assert.deepEqual(calls.map(c => c.headers.Authorization), ['Bearer initial', 'Bearer fresh', 'Bearer fresh', 'Bearer fresh']);
  assert.ok(calls.every(c => !c.headers['X-User-Id']));
  assert.deepEqual(calls.slice(0, 2).map(c => c.body), ['{}', '{}']);
  assert.deepEqual(session.balls, { advanced: 3, master: 0 });
  assert.throws(() => decodeLaunch(JSON.stringify({ ...data, authMode: 'token' })));
  assert.throws(() => decodeLaunch(JSON.stringify({ ...data, balls: { master: 0, advanced: -1 } })));
  const refused = setup(() => ({ status: 401, text: '{"error":"SESSION_INVALID"}' }), data);
  await assert.rejects(refused.session.start(), e => e instanceof FunHttpError && e.status === 401);
  assert.equal(refused.calls.length, 2);
});


test('F08 failed native session refresh preserves 401 so access restrictions cannot degrade to an offline run', async () => {
  const data = { ...launch, authMode: 'bearer' as const };
  const { session, calls } = setup(() => ({ status: 401, text: '' }), data, () => { throw Error('unavailable'); });
  await assert.rejects(session.start(), err => err instanceof FunHttpError && err.status === 401);
  assert.equal(calls.length, 1);
  assert.equal(session.runId, null);
});


test('F10 a run, hit, miss and abandonment report only confirmed outcomes through the native bridge', async () => {
  const events: Array<{ name: string; params: object }> = [];
  const bridge = createForestBridge(wire => {
    const msg = JSON.parse(wire);
    assert.equal(msg.method, 'reportEvent');
    events.push(msg.params);
    return JSON.stringify({ ok: true, result: null });
  });
  const { session, tick } = setup((r, path) => path === paths[3] ? ok({ ...ended, won: null }) : defaults(r, path),
    launch, undefined, bridge.reportEvent);
  await Promise.all([session.start(), session.start()]);
  tick(30_000);
  await Promise.all([session.capture(0, 'normal'), session.capture(0, 'normal')]);
  await session.capture(1, 'advanced');
  await Promise.all([session.finish(null), session.finish(null)]);
  assert.deepEqual(events, [
    { name: 'fun_start_request', params: {} },
    { name: 'capture_request', params: { slot: 0, ball: 'normal' } },
    { name: 'capture_result', params: { slot: 0, ball: 'normal', hit: true, pity: true } },
    { name: 'capture_request', params: { slot: 1, ball: 'advanced' } },
    { name: 'capture_result', params: { slot: 1, ball: 'advanced', hit: false, pity: false } },
    { name: 'fun_end', params: { outcome: 'exit', elapsedMs: 42_123, offline: false } },
  ]);
});

test('F10 rejected start reports the bounded reason and bridge loss cannot change a run result', async () => {
  for (const [wire, reason] of [['STUDY_FIRST', 'STUDY_FIRST'], ['BANNED', 'BANNED'],
    ['FEATURE_NOT_AVAILABLE', 'FEATURE_NOT_AVAILABLE'], ['sensitive raw text', 'OTHER']]) {
    const events: object[] = [];
    const denied = setup(() => ({ status: 403, text: JSON.stringify({ error: wire }) }), launch, undefined,
      (name, fields) => events.push({ name, fields }));
    await assert.rejects(denied.session.start(), FunHttpError);
    assert.deepEqual(events, [{ name: 'fun_start_request', fields: {} }, { name: 'fun_start_denied', fields: { reason } }]);
  }
  const { session, tick } = setup(undefined, launch, undefined, () => { throw Error('binder gone'); });
  await session.start();
  tick(30_000);
  assert.deepEqual(await session.capture(0, 'normal'), hit);
  assert.deepEqual(await session.finish(true), ended);
});
