import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { PLAZA, plazaSpawn } from '../assets/scripts/core/PlazaState';
import { PlazaOffline } from '../assets/scripts/net/PlazaOffline';
import type { PlazaEvent } from '../assets/scripts/net/PlazaLink';

function room(count?: number, showNick = true) {
  let timer: (() => void) | undefined;
  let seed = 1234;
  const events: PlazaEvent[] = [];
  const link = new PlazaOffline(e => events.push(e), {
    count, showNick,
    random: () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x100000000;
    },
    repeat(fn, ms) {
      assert.equal(ms, 100);
      assert.equal(timer, undefined, 'one timer per connection');
      timer = fn;
      return () => { timer = undefined; };
    },
  });
  link.connect();
  const welcome = events[0];
  assert.equal(welcome.t, 'welcome');
  return { link, events, welcome, timer: () => timer, step: (n: number) => { for (let i = 0; i < n; i++) timer?.(); } };
}

test('Plaza06 offline welcome contains eight existing players with shipped trainer and companion art', () => {
  const { link, events, welcome, step } = room();
  assert.equal(welcome.players.length + 1, 9);
  assert.deepEqual(welcome.you, plazaSpawn(welcome.slot));
  assert.equal(welcome.capacity, 20);
  assert.equal(welcome.stayMs, 0);
  assert.equal(welcome.showNick, true);
  assert.equal(new Set([welcome.slot, ...welcome.players.map(p => p.slot)]).size, 9);
  for (const p of welcome.players) {
    const trainer = JSON.parse(readFileSync(new URL('../assets/bundles/trainers/' + p.skin + '/manifest.json', import.meta.url), 'utf8'));
    assert.ok(trainer.characters.some((c: { id: string }) => c.id === 'trainer_' + p.trainer));
    const atlas = new URL('../assets/bundles/companions/' + p.companion + '/all_128.png', import.meta.url);
    assert.ok(readFileSync(atlas).length > 0);
    assert.ok(p.nickname);
    assert.ok(p.level > 0);
  }
  const original = structuredClone(welcome.players);
  link.connect();
  assert.equal(events.length, 1);
  step(100);
  assert.deepEqual(welcome.players, original);
  const snapshots = events.filter(e => e.t === 'snap');
  assert.deepEqual(snapshots.filter(s => s.full).map(s => s.tick), [20, 40, 60, 80, 100]);
  for (const p of original) {
    const points = snapshots.flatMap(s => s.players.filter(move => move.slot === p.slot));
    assert.ok(points.some(pos => pos.x !== p.x && pos.z !== p.z && pos.m === 1));
    for (const pos of points) {
      assert.ok(Number.isInteger(pos.x) && Number.isInteger(pos.z));
      assert.ok(Math.abs(pos.x) <= PLAZA.halfSizeCm && Math.abs(pos.z) <= PLAZA.halfSizeCm);
      assert.ok(Number.isInteger(pos.d) && pos.d >= 0 && pos.d < 8);
    }
  }
});

test('Plaza06 offline full room supports private nicknames and sends visible leave and join events between snapshots', () => {
  const { events, welcome, step } = room(19, false);
  assert.equal(welcome.showNick, false);
  assert.equal(welcome.players.length, 19);
  assert.ok(welcome.players.every(p => p.nickname === ''));
  const active = new Set(welcome.players.map(p => p.slot));
  const counts = [active.size + 1];
  step(750);
  for (const event of events.slice(1)) {
    if (event.t === 'left') {
      assert.ok(active.delete(event.slot));
      counts.push(active.size + 1);
    } else if (event.t === 'join') {
      assert.ok(!active.has(event.player.slot));
      assert.equal(event.player.nickname, '');
      active.add(event.player.slot);
      counts.push(active.size + 1);
    } else if (event.t === 'snap') {
      for (const p of event.players) assert.ok(p.slot === welcome.slot || active.has(p.slot));
      if (event.full) assert.equal(event.players.length, active.size + 1);
    }
  }
  assert.deepEqual(counts, [20, 19, 20, 19, 20]);
});

test('Plaza06 offline leave cancels the ticker, rejects stale callbacks and resets the next welcome', () => {
  const { link, events, timer, step } = room(0);
  const staleCallback = timer()!;
  link.sendMove(3000, -2500, 3, 1);
  assert.deepEqual(events.at(-1), { t: 'fix', x: 2000, z: -2000 });
  step(1);
  assert.deepEqual(events.at(-1), { t: 'snap', tick: 1, full: false, players: [{ slot: 0, x: 2000, z: -2000, d: 3, m: 1 }] });
  link.sendMove(2000, -2000, 3, 1);
  step(1);
  assert.deepEqual(events.at(-1), { t: 'snap', tick: 2, full: false, players: [] });
  link.leave();
  link.leave();
  assert.equal(timer(), undefined);
  const size = events.length;
  link.sendMove(9999, 0, 0, 1);
  staleCallback();
  assert.equal(events.length, size);
  link.connect();
  staleCallback();
  assert.equal(events.length, size + 1);
  assert.equal(events.at(-1)?.t, 'welcome');
  step(1);
  assert.deepEqual(events.at(-1), { t: 'snap', tick: 1, full: false, players: [] });
});
