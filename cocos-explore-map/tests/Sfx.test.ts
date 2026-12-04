import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AUDIO } from '../assets/scripts/core/Constants';
import { scoreSound, SfxLimiter, type SfxName, type SfxOptions } from '../assets/scripts/core/Sfx';

const fixed = () => .5;
const tones = (name: SfxName, options: SfxOptions = {}) =>
  scoreSound(name, options, fixed).filter((v) => v.kind === 'tone');

test('six local music cues have the approved loop points, gains and crossfade timing', () => {
  assert.deepEqual(AUDIO.loops, { menu: 70.18, ingame1: 79.93, ingame2: 48.38, ingame3: 47.84, ingame4: 65.43, boss: 8.96 });
  assert.deepEqual(AUDIO.fieldTracks, ['ingame1', 'ingame2', 'ingame3', 'ingame4']);
  assert.deepEqual(AUDIO.volumes, { master: .8, music: .5, sfx: .7 });
  assert.deepEqual(AUDIO.busGain, { music: .32, sfx: .55 });
  assert.deepEqual([AUDIO.fadeOut, AUDIO.fadeIn, AUDIO.trackGain], [.6, .8, .75]);
  assert.deepEqual(AUDIO.compressor, { threshold: -14, ratio: 4, attack: .003, release: .2 });
});

test('every authored one-shot yields a playable finite score within the desktop voice budget', () => {
  const names = Object.keys(AUDIO.recipes) as SfxName[];
  assert.equal(names.length, 52);
  for (const name of names) {
    const score = scoreSound(name, {}, fixed);
    assert.ok(score.length > 0 && score.length <= AUDIO.voices.desktop, name);
    for (const voice of score) {
      assert.ok([voice.hz, voice.duration, voice.level, voice.delay, voice.end].every(Number.isFinite), name);
      assert.ok(voice.hz > 0 && voice.duration > 0 && voice.level > 0 && voice.delay >= 0 && voice.end >= 0, name);
      if (voice.kind === 'tone') assert.ok(voice.attack > 0 && voice.attack < voice.duration, name);
    }
  }
});

test('loot, boss, level-up and result scores retain the original pitches, layers and offsets', () => {
  const chest = scoreSound('chest', {}, fixed);
  assert.deepEqual(chest.filter((v) => v.kind === 'tone').map((v) => v.hz), [784, 988, 1175, 1568]);
  assert.deepEqual(chest.at(-1), { kind: 'noise', hz: 6000, duration: .4, level: .08, end: 0, delay: .2, filter: 'highpass' });
  assert.deepEqual(tones('bossStart').map((v) => [v.hz, v.delay]), [[55, 0], [220, 0], [207, .35], [196, .7]]);
  assert.deepEqual(tones('levelUp').slice(5).map((v) => [v.hz, v.delay, v.wave]), [[262, .3, 'triangle'], [330, .3, 'triangle'], [392, .3, 'triangle']]);
  assert.deepEqual(tones('victory').map((v) => v.hz), [523, 523, 523, 659, 784, 659, 784, 1047]);
  assert.deepEqual(tones('defeat').map((v) => v.hz), [392, 370, 349, 330, 311]);
});

test('typed attacks use the original elemental branches and hit pitch depends on effectiveness', () => {
  for (const [element, expected] of [['水', 600], ['雷', 1400], ['钢', 700], ['土', 700], ['一般', 700]] as const) {
    assert.equal(tones('shot', { element })[0].hz, expected);
    assert.equal(tones('beam', { element })[0].hz, 300);
    assert.equal(tones('nova', { element })[0].hz, element === '土' ? 80 : 200);
  }
  assert.deepEqual(tones('hit', { effectiveness: 2, critical: true }).map((v) => v.hz), [520, 1200]);
  assert.equal(tones('hit', { effectiveness: .5 })[0].hz, 220);
  assert.equal(tones('hit', { effectiveness: 1 })[0].hz, 360);
  assert.equal(tones('xp', { count: 6 })[0].hz, 1568);
  assert.equal(tones('shiny', { extended: true }).length, tones('shiny').length + 10);
});

test('rate limits use the audio clock, separate shot elements and allow an independent heavy-hit accent', () => {
  const limiter = new SfxLimiter();
  let now = 0;
  const ok = (key: string, gap: number) => limiter.ok(key, gap, now);
  const play = (name: SfxName, options: SfxOptions = {}) => scoreSound(name, options, fixed, ok);
  assert.equal(play('shot', { element: '水' }).length, 2);
  assert.equal(play('shot', { element: '水' }).length, 0);
  assert.equal(play('shot', { element: '雷' }).length, 2);
  assert.equal(play('hit').length, 2);
  now = .01;
  assert.deepEqual(play('hit', { mega: true }).map((v) => v.hz), [1568, 2093, 110]);
  now = .035;
  assert.equal(play('hit', { mega: true }).length, 2);
  now = .05;
  assert.equal(play('shot', { element: '水' }).length, 2);
});
