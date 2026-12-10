import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeLaunch, gameEntry } from '../assets/scripts/net/ForestBridge';

const oldLaunch = { userId: '42', session: 'local', apiBase: 'http://localhost', trainerId: 'blue',
  skinId: 'classic', activeSprite: { cardNo: 129, level: 2 }, deviceTier: 'low', locale: 'zh-CN',
  buildInfo: 'debug', safeArea: { left: 0, top: 0, right: 0, bottom: 0 } };

test('Plaza06 old launch and empty preview enter the forest, explicit entries select their own world', () => {
  assert.equal(gameEntry(decodeLaunch(JSON.stringify(oldLaunch)).entry), 'forest');
  assert.equal(gameEntry(new URLSearchParams().get('entry')), 'forest');
  for (const entry of ['plaza', 'forest']) {
    assert.equal(gameEntry(decodeLaunch(JSON.stringify({ ...oldLaunch, entry })).entry), entry);
    assert.equal(gameEntry(new URLSearchParams({ entry }).get('entry')), entry);
  }
  for (const entry of ['', 'PLAZA', 2, null]) assert.throws(() => decodeLaunch(JSON.stringify({ ...oldLaunch, entry })));
  assert.throws(() => gameEntry('other'));
});
