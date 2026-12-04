import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ActorAnimation, companionSheet, trainerSheet } from '../assets/scripts/core/ActorAnimation';

const json = (path: string) => JSON.parse(readFileSync(new URL('../assets/bundles/' + path, import.meta.url), 'utf8'));
const trainer = json('trainers/classic/manifest.json');
const companion = json('companions/174/animations.json');

test('blue trainer uses the manifest pivot, the camera row and speed-scaled walk timing', () => {
  const sheet = trainerSheet(trainer, 'trainer_blue');
  assert.deepEqual(sheet.anchor, [64, 120]);
  assert.equal(sheet.metresPerPixel, 0.03);
  const walk = new ActorAnimation(sheet), run = new ActorAnimation(sheet);
  assert.deepEqual(walk.frame(3), [0, 384, 128, 128]);
  walk.update(0.08, 'walk');
  run.update(0.08, 'walk', 1.6);
  assert.deepEqual(walk.frame(1), [512, 128, 128, 128]);
  assert.deepEqual(run.frame(1), [640, 128, 128, 128]);
  run.update(0.1, 'air');
  const first = run.frame(2);
  run.update(0.25, 'air');
  assert.deepEqual(run.frame(2), first);
  assert.deepEqual(run.frame(6), [first[0], 768, 128, 128]);
});

test('companion reads actual atlas rectangles and its bottom-origin pivot, and plays one 780 ms attack', () => {
  const sheet = companionSheet(companion), pet = new ActorAnimation(sheet);
  assert.deepEqual(sheet.anchor, [32, 60]);
  pet.update(0.18, 'idle');
  assert.deepEqual(pet.frame(7), [64, 448, 64, 64]);
  pet.update(0.1, 'walk');
  assert.deepEqual(pet.frame(0), [320, 0, 64, 64]);
  pet.attack();
  pet.update(0.59, 'walk');
  assert.deepEqual(pet.frame(0), [960, 0, 64, 64]);
  pet.update(0.189, 'walk');
  assert.deepEqual(pet.frame(1), [960, 64, 64, 64]);
  pet.update(0.002, 'walk');
  assert.deepEqual(pet.frame(1), [256, 64, 64, 64]);
});
