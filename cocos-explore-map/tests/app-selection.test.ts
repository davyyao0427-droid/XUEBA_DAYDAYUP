import test from 'node:test';
import assert from 'node:assert/strict';
import { saveForestSelection } from '../tools/app/save-forest-selection.mjs';

test('App sync sends the chosen trainer and companion under the current session', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/explore/loadout');
    assert.equal(options.method, 'PUT');
    assert.equal(options.credentials, 'same-origin');
    assert.equal(options.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(options.body), {
      version: 1, trainer: { id: 'green', equippedSkin: 'classic' }, companion: { no: 129 },
    });
    return new Response(null, { status: 204 });
  });
  await saveForestSelection({ trainerId: 'green', equippedSkin: 'classic', companionNo: 129 });
  assert.equal(fetch.mock.callCount(), 1);
});

test('App can keep the selection screen open when equipping a locked skin fails', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'SKIN_LOCKED' }, { status: 403 }));
  await assert.rejects(saveForestSelection({ trainerId: 'purple', equippedSkin: 'knight', companionNo: 187 }),
    { status: 403, code: 'SKIN_LOCKED' });
});
