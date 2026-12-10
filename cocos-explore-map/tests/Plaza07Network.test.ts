import assert from 'node:assert/strict';
import test from 'node:test';
import type { ForestLaunch } from '../assets/scripts/net/ForestBridge';
import { FunHttpError, type FunRequest } from '../assets/scripts/net/FunApi';
import { PlazaApi } from '../assets/scripts/net/PlazaApi';
import { RealPlazaLink, type PlazaEvent } from '../assets/scripts/net/PlazaLink';

const admission = { wsUrl: 'ws://127.0.0.1:8090/supplied-path?node=2', token: 'test-admission', roomId: 'room' };
const launch: ForestLaunch = {
  apiBase: 'http://127.0.0.1:8081/', authMode: 'bearer', session: 'test-previous', userId: 'local-user',
  trainerId: 'blue', skinId: 'classic', activeSprite: { cardNo: 129, level: 1 },
  safeArea: { left: 0, right: 0, top: 0, bottom: 0 }, deviceTier: 'low', locale: 'zh-CN', buildInfo: 'test',
};
const row = [1, '', 'orange', 'knight', 129, 4, 100, -200, 5, 1];
const welcome = { t: 'welcome', room: 'room', slot: 3, cap: 20, hz: 10, stayMs: 90_000,
  showNick: false, you: [-30, 450, 0], ps: [row] };

test('Plaza07 join reuses authentication and 401 refresh, including the original room on retries', async () => {
  const requests: FunRequest[] = [];
  let refreshes = 0;
  const api = new PlazaApi(launch, () => { refreshes++; return 'test-refreshed'; }, async request => {
    requests.push(request);
    if (requests.length === 1) return { status: 401, text: '{}' };
    const result = request.method === 'GET' ? { plaza: { backgroundLeaveSeconds: 41 } } : admission;
    return { status: 200, text: JSON.stringify(result) };
  });
  assert.deepEqual(await api.join('old-room'), admission);
  assert.equal(refreshes, 1);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].headers.Authorization, 'Bearer test-previous');
  assert.equal(requests[1].headers.Authorization, 'Bearer test-refreshed');
  for (const request of requests) {
    assert.equal(request.url, launch.apiBase + 'api/plaza/join');
    assert.equal(request.method, 'POST');
    assert.equal(request.timeoutMs, 15_000);
    assert.deepEqual(JSON.parse(request.body!), { preferRoomId: 'old-room' });
  }
  await api.join();
  assert.equal(requests[2].body, '{}');
  assert.equal(await api.backgroundLeaveSeconds(), 41);
  assert.equal(requests[3].url, launch.apiBase + 'api/config');
  assert.equal(requests[3].method, 'GET');
  assert.equal(requests[3].timeoutMs, 8_000);
});

test('Plaza07 join preserves denial codes, accepts explicit offline mode, and rejects unusable admission data', async () => {
  let status = 200, body: unknown = { offline: true };
  const api = new PlazaApi({ ...launch, authMode: 'local' }, () => { throw Error(); }, async request => {
    assert.equal(request.headers['X-User-Id'], launch.userId);
    return { status, text: JSON.stringify(body) };
  });
  assert.deepEqual(await api.join(), { offline: true });
  for (const problem of ['STRICT_DAY', 'OUT_OF_WINDOW', 'FUN_TIME_USED_UP', 'STUDY_FIRST', 'PLAZA_UNAVAILABLE']) {
    status = problem === 'PLAZA_UNAVAILABLE' ? 503 : 403;
    body = { error: problem };
    await assert.rejects(api.join(), err => err instanceof FunHttpError && err.code === problem && err.status === status);
  }
  status = 200;
  for (body of [{}, { ...admission, wsUrl: '/plaza/ws' }, { ...admission, token: '' },
    { ...admission, roomId: '' }, { offline: 1 }]) {
    await assert.rejects(api.join(), err => err instanceof FunHttpError && err.code === 'INVALID_RESPONSE');
  }
  for (body of [{}, { plaza: null }, { plaza: { backgroundLeaveSeconds: 0 } }]) {
    await assert.rejects(api.backgroundLeaveSeconds(), err => err instanceof FunHttpError && err.code === 'INVALID_RESPONSE');
  }
});

class FakeSocket {
  onopen?: () => void;
  onmessage?: (e: {data: unknown}) => void;
  onerror?: () => void;
  onclose?: () => void;
  sent: any[] = [];
  closes = 0;
  send(text: string) { this.sent.push(JSON.parse(text)); }
  close() {
    this.closes++;
    // Some native transports issue both as part of closing.
    this.onerror?.();
    this.onclose?.();
  }
  message(frame: object) { this.onmessage?.({ data: JSON.stringify(frame) }); }
}

function connection() {
  const socket = new FakeSocket();
  const events: PlazaEvent[] = [];
  const urls: string[] = [];
  const link = new RealPlazaLink(admission, e => events.push(e), url => {
    urls.push(url);
    return socket as unknown as WebSocket;
  });
  link.connect();
  return { socket, link, events, urls };
}

test('Plaza07 hello precedes moves and five-second heartbeats; welcome and subsequent frames decode to ordered events', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const { socket, link, events, urls } = connection();
  link.connect();
  link.sendMove(1, 2, 3, 1);
  assert.deepEqual(urls, [admission.wsUrl]);
  assert.deepEqual(socket.sent, []);
  socket.onopen!();
  link.sendMove(1, 2, 3, 1);
  assert.deepEqual(socket.sent, [{ t: 'hello', token: admission.token, v: 1 }]);
  socket.message(welcome);
  const expectedPlayer = { slot: 1, nickname: '', trainer: 'orange', skin: 'knight', companion: 129,
    level: 4, x: 100, z: -200, d: 5, m: 1 };
  assert.deepEqual(events.shift(), { t: 'welcome', room: 'room', slot: 3, capacity: 20, hz: 10, stayMs: 90_000,
    showNick: false, you: { x: -30, z: 450, d: 0, m: 0 }, players: [expectedPlayer] });
  link.sendMove(10, -24, 4, 1);
  assert.deepEqual(socket.sent[1], { t: 'move', x: 10, z: -24, d: 4, m: 1 });
  t.mock.timers.tick(4999);
  assert.equal(socket.sent.length, 2);
  t.mock.timers.tick(1);
  assert.deepEqual(socket.sent[2], { t: 'ping', c: 1 });
  socket.message({ t: 'pong', c: 1 });
  socket.message({ t: 'join', p: row });
  socket.message({ t: 'snap', n: 100, f: 0, ps: [] });
  socket.message({ t: 'snap', n: 101, f: 1, ps: [[1, 51, -10, 7, 0]] });
  socket.message({ t: 'fix', x: 23, z: 1 });
  socket.message({ t: 'left', s: 1 });
  t.mock.timers.tick(5000);
  assert.deepEqual(socket.sent[3], { t: 'ping', c: 2 });
  assert.deepEqual(events, [
    { t: 'join', player: expectedPlayer }, { t: 'snap', tick: 100, full: false, players: [] },
    { t: 'snap', tick: 101, full: true, players: [{ slot: 1, x: 51, z: -10, d: 7, m: 0 }] },
    { t: 'fix', x: 23, z: 1 }, { t: 'left', slot: 1 },
  ]);
  const lateError = socket.onerror!, lateClose = socket.onclose!;
  link.leave();
  lateError(); lateClose(); link.leave(); link.connect(); link.sendMove(0, 0, 0, 0);
  t.mock.timers.tick(20000);
  assert.deepEqual(socket.sent.slice(4), [{ t: 'leave' }]);
  assert.equal(socket.closes, 1);
  assert.equal(events.length, 5);
  assert.equal(urls.length, 1);
});

test('Plaza07 all seven kick reasons emit once despite subsequent close; invalid token can arrive before welcome', () => {
  for (const reason of ['REPLACED', 'IDLE', 'FUN_TIME_USED_UP', 'OUT_OF_WINDOW', 'DRAINING', 'BAD_MESSAGE', 'TOKEN_INVALID']) {
    const { socket, link, events } = connection();
    socket.onopen!();
    if (reason !== 'TOKEN_INVALID') socket.message(welcome);
    const closeAfterKick = socket.onclose!;
    socket.message({ t: 'kick', r: reason });
    closeAfterKick();
    link.leave();
    assert.deepEqual(events.filter(e => e.t !== 'welcome'), [{ t: 'kick', reason }]);
    assert.equal(socket.closes, 1);
    assert.equal(socket.sent.length, 1);
  }
});

test('Plaza07 connection and welcome deadlines, silent peer, malformed input and socket failures yield a single disconnect', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  for (const scenario of ['connectTimeout', 'welcomeTimeout', 'silence', 'malformed', 'badTuple', 'earlySnap', 'transport']) {
    const { socket, link, events, urls } = connection();
    const lateClose = socket.onclose!;
    if (scenario !== 'connectTimeout') socket.onopen!();
    if (scenario.endsWith('Timeout')) {
      t.mock.timers.tick(4999);
      assert.deepEqual(events, []);
      t.mock.timers.tick(1);
    } else if (scenario === 'silence') {
      socket.message(welcome);
      for (let n = 0; n < 3; n++) t.mock.timers.tick(5000);
    } else if (scenario === 'malformed') socket.onmessage!({ data: '{' });
    else if (scenario === 'badTuple') socket.message({ ...welcome, ps: [[1]] });
    else if (scenario === 'earlySnap') socket.message({ t: 'snap', n: 1, f: 0, ps: [] });
    else socket.onerror!();
    lateClose(); link.connect();
    assert.equal(urls.length, 1, scenario);
    assert.deepEqual(events.filter(e => e.t !== 'welcome'), [{ t: 'disconnect' }], scenario);
  }
  const events: PlazaEvent[] = [];
  const failed = new RealPlazaLink(admission, e => events.push(e), () => { throw Error(); });
  failed.connect(); failed.connect();
  assert.deepEqual(events, [{ t: 'disconnect' }]);
});
