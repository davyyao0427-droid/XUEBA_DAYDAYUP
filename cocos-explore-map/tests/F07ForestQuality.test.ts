import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mobileQuality } from '../assets/scripts/game/ForestQuality';

for (const [tier, scale, shadow, limit] of [
  ['low', 0.7, 'off', 12],
  ['medium', 0.85, 'flat', 24],
  ['high', 1, 'terrain', 40],
] as const) {
  test('F07 ' + tier + ' applies C35 resolution, contact shadows and live particle limit', () => {
    const quality = mobileQuality(tier);
    assert.equal(quality.scale, scale);
    assert.equal(quality.shadow, shadow);
    assert.equal(quality.particles.limit, limit);
    for (let i = 0; i < limit; i++) assert.equal(quality.particles.reserve(), true);
    assert.equal(quality.particles.reserve(), false);
    quality.particles.release(2);
    assert.equal(quality.particles.reserve(), true);
    assert.equal(quality.particles.reserve(), true);
    assert.equal(quality.particles.reserve(), false);
    assert.equal(mobileQuality(tier).particles.reserve(), true);
  });
}
