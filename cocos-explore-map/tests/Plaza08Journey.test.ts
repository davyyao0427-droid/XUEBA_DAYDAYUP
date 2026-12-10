import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { FunForest, settlementChoices, type ForestNavigation } from '../assets/scripts/game/FunForest';
import { PlazaConnection } from '../assets/scripts/game/PlazaConnection';
import { plazaDialog } from '../assets/scripts/game/PlazaDialog';
import { PlazaMatch } from '../assets/scripts/game/PlazaMatch';
import type { ForestLaunch, QuitReason } from '../assets/scripts/net/ForestBridge';
import { FunSession } from '../assets/scripts/net/FunSession';
import type { FunTransport } from '../assets/scripts/net/FunApi';

const words = JSON.parse(readFileSync(new URL('../assets/resources/fun/strings.zh.json', import.meta.url), 'utf8'));
const launch: ForestLaunch = {
  apiBase: 'http://127.0.0.1', userId: '21', session: 'fixture', trainerId: 'blue', skinId: 'classic',
  deviceTier: 'low', activeSprite: { cardNo: 129, level: 2 }, safeArea: { top: 0, bottom: 0, left: 0, right: 0 },
  locale: 'zh-CN', buildInfo: 'debug',
};
function forest(transport: FunTransport, navigation: ForestNavigation, quit = (_reason: QuitReason, _run: string | null) => {}) {
  return new FunForest(new FunSession(launch, () => 'fixture', transport), quit, navigation);
}
const reply = (body: unknown, status = 200) => ({ status, text: JSON.stringify(body) });

test('Plaza08 matching locks repeated clicks, closes the occupied link before requesting each new forest run and re-enters five times', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const order: string[] = [];
  const encounters = [0, 1, 2].map(slot => ({
    slot, kind: slot === 2 ? 'guard' : 'cage', cardNo: 129 + slot, rarity: 'R', guaranteed: false,
  }));
  let room: PlazaConnection;
  let game: FunForest;
  function enterPlaza() {
    room = new PlazaConnection(async (preferred, emit) => {
      assert.equal(preferred, undefined);
      order.push('admit');
      return {
        connect: () => emit({ t: 'welcome', capacity: 20, room: 'room', slot: 0, hz: 10, stayMs: 0, showNick: true,
          you: { x: 0, z: 0, d: 0, m: 0 }, players: [] }),
        sendMove() {},
        leave() { order.push('close'); },
      };
    }, { mode() {}, room() {}, dialog() { assert.fail('unexpected dialog'); }, timeWarning() {} });
    room.start();
  }
  const api: FunTransport = async request => {
    const path = new URL(request.url).pathname;
    if (path.endsWith('/runs')) {
      order.push('start');
      return reply({ runId: 'run', levelMultiplier: 1, encounters });
    }
    if (path.endsWith('/dex')) return reply({ capture: { pityMisses: 10, ballMultiplier: { normal: 1, advanced: 2, master: 3 } },
      cards: encounters.map(e => ({ no: e.cardNo, name: '伙伴', state: 'unseen', pityMisses: 0 })) });
    if (path.endsWith('/balls')) return reply({ advanced: 1, master: 0 });
    assert.ok(path.endsWith('/finish'));
    return reply({ won: JSON.parse(request.body!).won, elapsedMs: 15000, sprites: [] });
  };
  enterPlaza();
  for (let i = 0; i < 5; i++) {
    await settle();
    assert.ok(room!.movementLink);
    const before = order.length;
    const match = new PlazaMatch(() => order.push(words[plazaDialog('matching').message]), () => room.dispose(), () => {
      game = forest(api, { plaza: enterPlaza, replay() { assert.fail('should return to plaza'); } });
      void game.open(true);
    }, (ms, done) => { const id = setTimeout(done, ms); return () => clearTimeout(id); });
    match.start();
    match.start();
    t.mock.timers.tick(1499);
    assert.deepEqual(order.slice(before), ['匹配中']);
    assert.ok(room!.movementLink);
    t.mock.timers.tick(1);
    await settle();
    assert.deepEqual(order.slice(before), ['匹配中', 'close', 'start']);
    assert.equal(room!.movementLink, undefined);
    await game!.finish(i % 2 === 0, 15);
    game!.chooseSettlement('plaza');
    game!.chooseSettlement('plaza');
    assert.deepEqual(order.slice(before), ['匹配中', 'close', 'start', 'admit']);
  }
  await settle();
  room!.dispose();
});

test('Plaza08 room ending during the transition cancels delayed forest startup', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const steps: string[] = [];
  const match = new PlazaMatch(() => steps.push('show'), () => steps.push('leave'), () => steps.push('start'),
    (ms, done) => { const id = setTimeout(done, ms); return () => clearTimeout(id); });
  match.start();
  t.mock.timers.tick(750);
  match.cancel();
  t.mock.timers.tick(1500);
  assert.deepEqual(steps, ['show']);
});

test('Plaza08 each matched parent denial goes back to its corresponding plaza dialog and network failures preserve offline play', async () => {
  for (const code of ['STRICT_DAY', 'OUT_OF_WINDOW', 'FUN_TIME_USED_UP', 'STUDY_FIRST']) {
    const messages: string[] = [];
    const flow = forest(async () => reply({ error: code }, 403), {
      replay() { assert.fail(); },
      plaza(reason) {
        const dialog = plazaDialog('matchDenied', reason);
        messages.push(words[dialog.message]);
        assert.deepEqual(dialog.choices, [{ caption: 'plazaOkay', action: 'dismiss' }]);
      },
    });
    await flow.open(true);
    assert.deepEqual(messages, [words[code]]);
    assert.equal(flow.page, undefined);
    await flow.open(false);
    assert.deepEqual(flow.page, { kind: 'denied', code });
    assert.equal(messages.length, 1);
  }
  const network = forest(async () => reply({}, 503), { replay() { assert.fail(); }, plaza() { assert.fail(); } });
  await network.open(true);
  assert.equal(network.page?.kind, 'offline');
  assert.equal(network.session.canThrow, false);
});

test('Plaza08 win and loss choices navigate once, study returns the native study reason, and pause exit keeps the native route', async () => {
  assert.deepEqual(settlementChoices(true), ['replay', 'plaza']);
  assert.deepEqual(settlementChoices(false), ['study', 'replay', 'plaza']);
  for (const won of [true, false, null]) {
    const choices = won === null ? [] : settlementChoices(won);
    for (const choice of choices.length ? choices : [undefined]) {
      const actions: string[] = [];
      const flow = forest(async () => { throw Error('offline'); }, {
        replay() { actions.push('replay'); }, plaza() { actions.push('plaza'); },
      }, reason => actions.push(reason));
      await flow.finish(won, 5);
      if (won === true) flow.chooseSettlement('study');
      if (choice) {
        flow.chooseSettlement(choice);
        flow.chooseSettlement(choice);
        assert.deepEqual(actions, [choice]);
      } else {
        flow.chooseSettlement('plaza');
        flow.leave('exit');
        assert.deepEqual(actions, ['exit']);
      }
    }
  }
});
