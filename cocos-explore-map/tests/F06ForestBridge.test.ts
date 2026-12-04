import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createForestBridge, decodeLaunch } from '../assets/scripts/net/ForestBridge';

const launch = { userId: '42', session: 'mock-only', locale: 'zh-CN', buildInfo: 'debug',
  apiBase: 'http://10.0.2.2:8081', trainerId: 'blue', skinId: 'knight', activeSprite: { cardNo: 129, level: 2 },
  deviceTier: 'medium', safeArea: { top: 4, left: 1, right: 2, bottom: 3 } };

test('F06 decodes the complete Android startup payload', () => {
  assert.deepEqual(decodeLaunch(JSON.stringify(launch)), launch);
  for (const patch of [{session: ''}, {trainerId: 'constructor'}, {skinId: 'red'}, {deviceTier: 'other'},
    {activeSprite: {cardNo: -1, level: 2}}, {safeArea: {left: -1}}, {tutorial: true}]) {
    assert.throws(() => decodeLaunch(JSON.stringify({ ...launch, ...patch })));
  }
  assert.throws(() => decodeLaunch('not-json mock-only'), err => !String(err).includes('mock-only'));
});

test('F06 encodes all five native calls and decodes their responses', () => {
  const requests: unknown[] = [];
  const bridge = createForestBridge(text => {
    const message = JSON.parse(text);
    requests.push(message);
    return JSON.stringify({ ok: true, result: message.method === 'refreshSession' ? 'refreshed' : null });
  });
  assert.equal(bridge.refreshSession(), 'refreshed');
  bridge.reportEvent('森林', { source: '按钮' });
  bridge.vibrate(50);
  bridge.setScreenAwake(false);
  bridge.quitGame('exit', null);
  assert.deepEqual(requests, [
    { method: 'refreshSession', params: {} }, { method: 'reportEvent', params: { name: '森林', params: { source: '按钮' } } },
    { method: 'vibrate', params: { ms: 50 } }, { method: 'setScreenAwake', params: { on: false } },
    { method: 'quitGame', params: { reason: 'exit', runId: null } },
  ]);
});

test('F06 rejects malformed or failed bridge replies without leaking credentials', () => {
  for (const reply of ['mock-only', '{}', '{"ok":true}', '{"ok":true,"result":null}',
    '{"ok":false,"error":"mock-only"}']) {
    assert.throws(() => createForestBridge(() => reply).refreshSession(), err => !String(err).includes('mock-only'));
  }
});

test('F07 reads Android display density and accepts earlier launches without it', () => {
  const decode = (patch: object) => decodeLaunch(JSON.stringify({ ...launch, ...patch }));
  assert.equal(decode({ displayDensity: 2.75 }).displayDensity, 2.75);
  assert.equal(decode({}).displayDensity, undefined);
  for (const invalid of [0, -1, '2.75', null]) assert.throws(() => decode({ displayDensity: invalid }));
});
