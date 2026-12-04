import assert from 'node:assert/strict';
import test from 'node:test';
import { readSettings } from '../assets/scripts/core/ExploreSettings';

test('old, missing and corrupt preferences start with playable forest settings', () => {
  const defaults = { fov: 70, master: .8, music: .5, sfx: .7, showMinimap: true, mapNorthUp: false };
  for (const value of [null, [], 'bad', { music: '0', fov: Infinity, mapNorthUp: 'false' }]) {
    assert.deepEqual(readSettings(value), defaults);
  }
  assert.deepEqual(readSettings({ music: 0 }), { ...defaults, music: 0 });
});

test('settings persist each independent control, preserving mute and bounding FOV', () => {
  const changed = { fov: 102, master: 0, music: .15, sfx: 2, showMinimap: false, mapNorthUp: true };
  assert.deepEqual(readSettings(changed), { ...changed, fov: 100, sfx: 1 });
  assert.equal(readSettings({ fov: 40 }).fov, 60);
});
