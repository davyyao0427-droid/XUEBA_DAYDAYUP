import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate as settle } from 'node:timers/promises';
import { test, type TestContext } from 'node:test';
import { PlazaConnection, joinPlaza } from '../assets/scripts/game/PlazaConnection';
import { plazaDialog, type PlazaAction, type PlazaDialogKind } from '../assets/scripts/game/PlazaDialog';
import { createForestBridge, type ForestLaunch } from '../assets/scripts/net/ForestBridge';
import { PlazaApi } from '../assets/scripts/net/PlazaApi';
import type { PlazaEvent } from '../assets/scripts/net/PlazaLink';

const words = JSON.parse(readFileSync(new URL('../assets/resources/fun/strings.zh.json', import.meta.url), 'utf8'));
const launch: ForestLaunch = {
  apiBase: 'http://127.0.0.1:8081', authMode: 'local', session: 'fixture', userId: 'local',
  trainerId: 'blue', skinId: 'classic', activeSprite: { cardNo: 129, level: 3 },
  deviceTier: 'low', locale: 'zh-CN', buildInfo: 'test', safeArea: { top: 0, right: 0, bottom: 0, left: 0 },
};
type Reply = { status: number; text: string };
const reply = (status: number, body: unknown): Reply => ({ status, text: JSON.stringify(body) });
function ticket(n: number, roomId = 'first-room') {
  return reply(200, { wsUrl: 'ws://127.0.0.1:8090/plaza/ws', roomId, token: 'admission-' + n });
}

class Clock {
  time = 0;
  tasks = new Map<() => void, number>();
  now() { return this.time; }
  after(ms: number, fn: () => void) {
    this.tasks.set(fn, this.time + ms);
    return () => { this.tasks.delete(fn); };
  }
  advance(ms: number) {
    const until = this.time + ms;
    for (;;) {
      const first = [...this.tasks].sort((a, b) => a[1] - b[1])[0];
      if (!first || first[1] > until) break;
      this.tasks.delete(first[0]);
      this.time = Math.max(this.time, first[1]);
      first[0]();
    }
    this.time = until;
  }
}

class RoomSocket {
  onopen?: () => void;
  onmessage?: (e: {data: string}) => void;
  onclose?: () => void;
  onerror?: () => void;
  sent: { t: string; token?: string }[] = [];
  closed = false;
  send(text: string) { this.sent.push(JSON.parse(text)); }
  close() { this.closed = true; this.onclose?.(); }
  frame(body: object) { this.onmessage?.({ data: JSON.stringify(body) }); }
  welcome(room = 'first-room', stayMs = 0) {
    this.frame({ t: 'welcome', room, slot: 2, cap: 20, hz: 10, stayMs, showNick: true, you: [120, 30, 2], ps: [] });
  }
  kick(reason: string) { this.frame({ t: 'kick', r: reason }); }
}

function harness(t: TestContext, respond: (n: number) => Reply | Promise<Reply> = ticket) {
  const clock = new Clock();
  const joins: { time: number; room?: string }[] = [];
  const sockets: RoomSocket[] = [];
  const modes: string[] = [];
  const events: PlazaEvent[] = [];
  const dialogs: { kind: PlazaDialogKind; message: string; actions: PlazaAction[] }[] = [];
  const warnings: number[] = [];
  const reports: { name: string; params: Record<string, unknown> }[] = [];
  const bridge = createForestBridge(json => {
    const message = JSON.parse(json);
    assert.equal(message.method, 'reportEvent');
    reports.push(message.params);
    return JSON.stringify({ ok: true, result: null });
  });
  const api = new PlazaApi(launch, () => 'fixture', async req => {
    assert.equal(req.url, launch.apiBase + '/api/plaza/join');
    assert.equal(req.method, 'POST');
    joins.push({ time: clock.now(), room: JSON.parse(req.body!).preferRoomId });
    return respond(joins.length);
  });
  t.mock.method(globalThis, 'WebSocket', function () {
    const socket = new RoomSocket();
    sockets.push(socket);
    return socket;
  });
  const flow = new PlazaConnection((room, emit) => joinPlaza(api, room, emit), {
    reportEvent: bridge.reportEvent,
    room: event => events.push(event),
    mode: mode => modes.push(mode),
    dialog(kind, reason) {
      const model = plazaDialog(kind, reason);
      dialogs.push({ kind, message: words[model.message], actions: model.choices.map(c => c.action) });
    },
    timeWarning: () => warnings.push(clock.now()),
  }, clock);
  t.after(() => flow.dispose());
  flow.start(true);
  const open = async () => {
    await settle();
    const socket = sockets.at(-1)!;
    assert.equal(typeof socket?.onopen, 'function');
    socket.onopen!();
    return socket;
  };
  return { flow, clock, joins, sockets, modes, events, warnings, dialogs, open, reports };
}

test('Plaza07 three failed reconnections wait 1, 2 and 4 seconds, request the same room and consume distinct admissions', async t => {
  // A node may reserve a different room when the preferred one has filled.
  // Until its welcome arrives the player has only ever entered the original room.
  const h = harness(t, n => ticket(n, n === 1 ? 'original' : n === 5 ? 'replacement' : 'alternative'));
  (await h.open()).welcome('original');
  h.sockets[0].onclose!();
  assert.equal(h.modes.at(-1), 'reconnecting');
  assert.equal(h.flow.movementLink, undefined);
  for (const delay of [1000, 2000, 4000]) {
    const before = h.joins.length;
    h.clock.advance(delay - 1);
    assert.equal(h.joins.length, before);
    h.clock.advance(1);
    const socket = await h.open();
    assert.deepEqual(socket.sent, [{ t: 'hello', token: 'admission-' + (before + 1), v: 1 }]);
    socket.onerror!();
  }
  assert.deepEqual(h.joins.map(j => j.time), [0, 1000, 3000, 7000]);
  assert.deepEqual(h.joins.map(j => j.room), [undefined, 'original', 'original', 'original']);
  assert.deepEqual(h.dialogs, [{ kind: 'disconnected', message: '广场连接断开了', actions: ['retry', 'startForest'] }]);
  h.clock.advance(60_000);
  assert.equal(h.joins.length, 4);
  h.flow.start();
  (await h.open()).welcome('replacement');
  assert.equal(h.modes.at(-1), 'online');
  h.sockets.at(-1)!.onclose!();
  h.clock.advance(1000);
  assert.deepEqual(h.joins.at(-1), { time: 68_000, room: 'replacement' });
});

test('Plaza07 draining during retry immediately re-enters without spending a second retry or showing a dialog', async t => {
  const h = harness(t);
  (await h.open()).welcome();
  h.sockets[0].onclose!();
  h.clock.advance(1000);
  (await h.open()).kick('DRAINING');
  assert.equal(h.modes.at(-1), 'draining');
  const replacement = await h.open();
  assert.equal(h.sockets.length, 3);
  assert.equal(h.joins[2].time, 1000);
  replacement.kick('TOKEN_INVALID');
  assert.equal(h.modes.at(-1), 'reconnecting');
  h.clock.advance(1999);
  assert.equal(h.joins.length, 3);
  h.clock.advance(1);
  (await h.open()).welcome('next');
  assert.deepEqual(h.joins.map(j => j.room), [undefined, 'first-room', 'first-room', 'first-room']);
  assert.deepEqual(h.dialogs, []);
  h.sockets.at(-1)!.kick('DRAINING');
  (await h.open()).welcome('new-room');
  assert.deepEqual(h.joins.at(-1), { room: 'next', time: 3000 });
  assert.equal(h.modes.at(-1), 'online');
});

test('Plaza07 terminal kicks select the specified text and button destinations and do not reopen the socket', async t => {
  const cases: [string, string, PlazaAction[]][] = [
    ['REPLACED', '你的账号在别处进入了广场', ['return']],
    ['IDLE', '你休息太久了', ['reenter', 'return']],
    ['FUN_TIME_USED_UP', '今天的游戏时间用完啦', ['return']],
    ['OUT_OF_WINDOW', '现在不在允许的时段', ['return']],
    ['BAD_MESSAGE', '广场连接断开了', ['retry', 'startForest']],
  ];
  for (const [reason, message, actions] of cases) {
    const h = harness(t);
    const socket = await h.open();
    socket.welcome();
    const lateClose = socket.onclose!;
    socket.kick(reason);
    lateClose();
    h.clock.advance(10_000);
    assert.equal(h.dialogs.length, 1, reason);
    assert.equal(h.dialogs[0].message, message, reason);
    assert.deepEqual(h.dialogs[0].actions, actions, reason);
    assert.equal(h.joins.length, 1);
    assert.equal(h.flow.movementLink, undefined);
  }
});

test('Plaza07 four parent denials, a 503 and the explicit offline marker reach their distinct entry screens', async t => {
  for (const reason of ['STRICT_DAY', 'STUDY_FIRST', 'FUN_TIME_USED_UP', 'OUT_OF_WINDOW']) {
    const h = harness(t, () => reply(403, { error: reason }));
    await settle();
    assert.deepEqual(h.dialogs, [{ kind: 'entryDenied', message: words[reason], actions: ['return'] }]);
    assert.equal(typeof h.dialogs[0].message, 'string');
    assert.equal(h.sockets.length, 0);
  }
  const unavailable = harness(t, () => reply(503, { error: 'PLAZA_UNAVAILABLE' }));
  await settle();
  assert.deepEqual(unavailable.dialogs, [{ kind: 'unavailable', message: '广场暂时进不去', actions: ['retry', 'startForest'] }]);
  assert.equal(unavailable.sockets.length, 0);
  assert.equal(unavailable.events.length, 0);
  const offline = harness(t, () => reply(200, { offline: true }));
  await settle();
  assert.equal(offline.sockets.length, 0);
  const event = offline.events[0];
  assert.equal(event.t, 'welcome');
  assert.equal(event.players.length, 8);
  assert.equal(offline.modes.at(-1), 'online');
  assert.deepEqual(offline.dialogs, []);
});

test('Plaza07 background immediately stops movement and keeps a short visit connected; threshold leaves once and foreground rejoins', async t => {
  const h = harness(t);
  const socket = await h.open();
  socket.welcome();
  const report = () => h.flow.movementLink?.sendMove(1, 2, 3, 1);
  report();
  h.flow.hide(); h.flow.hide();
  report();
  h.clock.advance(29_999);
  assert.equal(socket.closed, false);
  h.flow.foreground();
  report();
  assert.equal(socket.sent.filter(s => s.t === 'move').length, 2);
  assert.equal(h.joins.length, 1);
  h.flow.hide();
  h.clock.advance(30_000);
  assert.equal(h.modes.at(-1), 'away');
  assert.equal(socket.closed, true);
  assert.deepEqual(socket.sent.filter(s => s.t === 'leave'), [{ t: 'leave' }]);
  h.clock.advance(60_000);
  assert.equal(h.joins.length, 1);
  h.flow.foreground(); h.flow.foreground();
  (await h.open()).welcome();
  assert.equal(h.joins.length, 2);
  assert.equal(h.joins[1].room, 'first-room');
  assert.equal(h.modes.at(-1), 'online');
});

test('Plaza07 foreground uses wall-clock elapsed time when Android suspends timers and respects reloaded background limits', async t => {
  const h = harness(t);
  const old = await h.open();
  old.welcome();
  h.flow.hide();
  h.clock.time += 4000; // Native renderer suspended: advance the wall clock without running callbacks.
  h.flow.setBackgroundSeconds(7);
  h.clock.time += 3001;
  h.flow.foreground();
  assert.equal(old.closed, true);
  (await h.open()).welcome();
  assert.equal(h.joins.length, 2);
  h.clock.advance(30_000); // Previously cancelled deadlines must not close the new connection.
  assert.equal(h.sockets[1].closed, false);
  h.flow.hide();
  h.clock.advance(6500);
  h.flow.setBackgroundSeconds(6);
  assert.equal(h.modes.at(-1), 'away');
  assert.equal(h.sockets[1].closed, true);
});

test('Plaza07 stay warning fires once 60 seconds before expiry, handles short stays, and waits for the server kick', async t => {
  const h = harness(t);
  const socket = await h.open();
  socket.welcome('first-room', 125_000);
  h.clock.advance(64_999);
  assert.deepEqual(h.warnings, []);
  h.clock.advance(1);
  assert.deepEqual(h.warnings, [65_000]);
  h.clock.advance(61_000);
  assert.equal(h.modes.at(-1), 'online');
  assert.equal(socket.closed, false);
  socket.kick('FUN_TIME_USED_UP');
  assert.equal(h.dialogs.at(-1)?.kind, 'timeUp');
  const short = harness(t);
  (await short.open()).welcome('first-room', 30_000);
  short.clock.advance(0);
  assert.deepEqual(short.warnings, [0]);
  const unlimited = harness(t);
  (await unlimited.open()).welcome('first-room', 0);
  unlimited.clock.advance(600_000);
  assert.deepEqual(unlimited.warnings, []);
  const cancelled = harness(t);
  (await cancelled.open()).welcome('first-room', 100_000);
  cancelled.flow.dispose();
  cancelled.clock.advance(100_000);
  assert.deepEqual(cancelled.warnings, []);
});

test('Plaza07 old HTTP results and queued room events cannot revive a disposed or superseded admission', async t => {
  let resolve!: (value: Reply) => void;
  const slow = new Promise<Reply>(done => { resolve = done; });
  const h = harness(t, n => n === 1 ? slow : ticket(n));
  h.flow.start();
  const active = await h.open();
  active.welcome();
  resolve(ticket(1));
  await settle();
  assert.equal(h.sockets.length, 1);
  assert.equal(h.events.length, 1);
  const lateMessage = active.onmessage!, lateError = active.onerror!;
  h.flow.dispose();
  lateMessage({ data: JSON.stringify({ t: 'left', s: 0 }) }); lateError();
  h.flow.start(); h.flow.foreground();
  h.clock.advance(100_000);
  assert.equal(h.events.length, 1);
  assert.equal(h.sockets.length, 1);
  assert.equal(h.modes.at(-1), 'closed');
  assert.equal(h.joins.length, 2);

  let reject!: (err: Error) => void;
  const pending = harness(t, () => new Promise((_ok, fail) => { reject = fail; }));
  pending.flow.hide();
  pending.clock.advance(30_000);
  reject(new Error('network'));
  await settle();
  assert.equal(pending.modes.at(-1), 'away');
  assert.deepEqual(pending.dialogs, []);
});

test('Plaza07 invalid first token retries with the HTTP-assigned room even before any welcome', async t => {
  const h = harness(t, n => ticket(n, 'reserved'));
  (await h.open()).kick('TOKEN_INVALID');
  h.clock.advance(1000);
  const next = await h.open();
  assert.deepEqual(h.joins, [{ room: undefined, time: 0 }, { room: 'reserved', time: 1000 }]);
  assert.deepEqual(next.sent, [{ t: 'hello', token: 'admission-2', v: 1 }]);
  next.welcome('reserved');
  assert.equal(h.modes.at(-1), 'online');
});

test('Plaza07 local service outage retries admission three times without constructing new sockets; a new parent denial ends retries', async t => {
  const down = harness(t, n => n === 1 ? ticket(n) : reply(503, { error: 'PLAZA_UNAVAILABLE' }));
  const first = await down.open();
  first.welcome(); first.onclose!();
  for (const delay of [1000, 2000, 4000]) {
    down.clock.advance(delay);
    await settle();
  }
  assert.deepEqual(down.joins.map(j => j.time), [0, 1000, 3000, 7000]);
  assert.equal(down.sockets.length, 1);
  assert.equal(down.dialogs.at(-1)?.kind, 'disconnected');
  const denied = harness(t, n => n === 1 ? ticket(n) : reply(403, { error: 'STUDY_FIRST' }));
  const online = await denied.open();
  online.welcome(); online.onclose!();
  denied.clock.advance(1000);
  await settle();
  denied.clock.advance(60_000);
  assert.deepEqual(denied.dialogs, [{ kind: 'entryDenied', message: words.STUDY_FIRST, actions: ['return'] }]);
  assert.equal(denied.joins.length, 2);
});

test('Plaza07 background defers pending reconnects and draining transfers until the first foreground event', async t => {
  for (const pending of ['scheduled retry', 'draining while hidden']) {
    const h = harness(t);
    const old = await h.open();
    old.welcome();
    if (pending === 'scheduled retry') {
      old.onclose!();
      h.clock.advance(400);
      h.flow.hide();
    } else {
      h.flow.hide();
      old.kick('DRAINING');
    }
    h.clock.advance(10_000);
    assert.equal(h.joins.length, 1, pending);
    assert.equal(h.flow.movementLink, undefined);
    h.flow.foreground();
    h.flow.foreground();
    const next = await h.open();
    assert.equal(h.joins.length, 2, pending);
    assert.equal(h.joins[1].room, 'first-room');
    assert.deepEqual(next.sent, [{ t: 'hello', token: 'admission-2', v: 1 }]);
    next.welcome();
    assert.equal(h.modes.at(-1), 'online');
    assert.deepEqual(h.dialogs, []);
  }
});

test('Plaza08 bridge records admission, match occupancy and leave duration without transmitting room or player identity', async t => {
  const h = harness(t);
  const socket = await h.open();
  h.clock.advance(200);
  socket.frame({ t: 'welcome', room: 'private room', slot: 0, cap: 20, hz: 10, stayMs: 0, showNick: true,
    you: [0, 0, 1], ps: [[1, 'private nickname', 'blue', 'classic', 129, 3, 0, 0, 1, 0]] });
  h.clock.advance(2350);
  h.flow.match(2);
  h.clock.advance(1500);
  h.flow.dispose('match');
  h.flow.dispose();
  assert.deepEqual(h.reports, [
    { name: 'plaza_join_request', params: {} },
    { name: 'plaza_join_result', params: { result: 'success', reason: 'NONE', count: 2 } },
    { name: 'plaza_match', params: { elapsedMs: 2350, count: 2 } },
    { name: 'plaza_leave', params: { elapsedMs: 3850, method: 'match' } },
  ]);
});

test('Plaza08 failed admissions report only a known reason and skipping reports the displayed fallback', async t => {
  for (const [status, error, result, reason] of [
    [403, 'STUDY_FIRST', 'denied', 'STUDY_FIRST'],
    [403, 'sensitive server error', 'denied', 'OTHER'],
    [401, 'unknown session', 'denied', 'SESSION_INVALID'],
    [503, 'unavailable node address', 'unavailable', 'PLAZA_UNAVAILABLE'],
  ] as const) {
    const h = harness(t, () => reply(status, { error }));
    await settle();
    h.flow.skip();
    h.flow.skip();
    h.flow.dispose();
    const expected = [
      { name: 'plaza_join_request', params: {} },
      { name: 'plaza_join_result', params: { result, reason, count: 0 } },
    ];
    if (status === 503) expected.push({ name: 'plaza_skip', params: { reason: 'unavailable' } });
    assert.deepEqual(h.reports, expected);
  }
});

test('Plaza08 each attempted reconnect reports one outcome, and cancelled backoffs report none', async t => {
  const h = harness(t, n => n === 2 ? reply(503, { error: 'PLAZA_UNAVAILABLE' }) : ticket(n));
  (await h.open()).welcome();
  h.clock.advance(450);
  h.sockets[0].onclose!();
  h.clock.advance(1000);
  await settle();
  h.clock.advance(2000);
  const socket = await h.open();
  socket.welcome();
  h.clock.advance(300);
  socket.onclose!();
  h.flow.hide();
  h.flow.dispose();
  assert.deepEqual(h.reports, [
    { name: 'plaza_join_request', params: {} },
    { name: 'plaza_join_result', params: { result: 'success', reason: 'NONE', count: 1 } },
    { name: 'plaza_leave', params: { elapsedMs: 450, method: 'disconnect' } },
    { name: 'plaza_reconnect', params: { success: 0 } },
    { name: 'plaza_reconnect', params: { success: 1 } },
    { name: 'plaza_leave', params: { elapsedMs: 300, method: 'disconnect' } },
  ]);
});

test('Plaza08 terminal kicks, background and the return button report one leave with the contracted enum', async t => {
  for (const [cause, method] of [
    ['IDLE', 'idle'], ['REPLACED', 'replaced'], ['FUN_TIME_USED_UP', 'time_up'],
    ['OUT_OF_WINDOW', 'time_up'], ['DRAINING', 'disconnect'], ['BAD_MESSAGE', 'disconnect'],
    ['background', 'disconnect'], ['return', 'return'],
  ] as const) {
    const h = harness(t);
    const socket = await h.open();
    socket.welcome();
    h.clock.advance(100);
    if (cause === 'background') {
      h.flow.hide();
      h.clock.advance(30_000);
    } else if (cause === 'return') h.flow.dispose('return');
    else socket.kick(cause);
    if (cause === 'BAD_MESSAGE') h.flow.skip();
    h.flow.dispose('return');
    assert.deepEqual(h.reports.filter(event => event.name === 'plaza_leave'), [{
      name: 'plaza_leave', params: { method, elapsedMs: cause === 'background' ? 30100 : 100 },
    }]);
    if (cause === 'BAD_MESSAGE') assert.deepEqual(h.reports.at(-1), {
      name: 'plaza_skip', params: { reason: 'disconnected' },
    });
  }
});
