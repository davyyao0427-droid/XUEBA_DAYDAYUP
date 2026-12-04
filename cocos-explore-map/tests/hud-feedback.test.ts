import test from 'node:test';
import assert from 'node:assert/strict';
import { dangerMeter, HudFeedback } from '../assets/scripts/core/HudFeedback';

test('toasts keep the newest four occurrences, including repeated messages, each for 2.8 seconds', () => {
  const feedback = new HudFeedback();
  for (const message of ['一', '二', '三', '四']) feedback.toast(message);
  feedback.advance(1, 1);
  feedback.toast('四');
  assert.deepEqual(feedback.notices.map((it) => it.text), ['二', '三', '四', '四']);
  feedback.advance(1.81, 1);
  assert.deepEqual(feedback.notices.map((it) => it.text), ['四']);
  feedback.advance(1, 1);
  assert.equal(feedback.notices.length, 0);
});

test('a new banner replaces the previous banner and receives its full 3.2 seconds', () => {
  const feedback = new HudFeedback();
  feedback.showBanner('现身', '林中守卫');
  feedback.advance(2, 1);
  feedback.showBanner('狂暴');
  feedback.advance(3.19, 1);
  assert.equal(feedback.banner?.title, '狂暴');
  feedback.advance(0.02, 1);
  assert.equal(feedback.banner, undefined);
});

test('notices expire under an open menu while the streak and damage lag keep their gameplay time', () => {
  const feedback = new HudFeedback();
  feedback.toast('拾取道具');
  feedback.showBanner('狂暴');
  feedback.trackKills(3);
  feedback.advance(0, 0.5, 2.81);
  assert.equal(feedback.notices.length, 0);
  assert.equal(feedback.banner?.title, '狂暴');
  assert.equal(feedback.streakFraction, 1);
  assert.equal(feedback.hpLag, 1);
  feedback.advance(0, 0.5, 0.4);
  assert.equal(feedback.banner, undefined);
  assert.equal(feedback.shownStreak, 3);
});

test('three defeats show the streak, duplicate HUD updates do not add kills, and the latest defeat renews it', () => {
  const feedback = new HudFeedback();
  feedback.trackKills(2);
  assert.equal(feedback.streakCount, 2);
  assert.equal(feedback.shownStreak, 0);
  feedback.advance(2, 1);
  feedback.trackKills(3);
  feedback.trackKills(3);
  assert.equal(feedback.shownStreak, 3);
  feedback.advance(1.5, 1);
  assert.equal(feedback.streakFraction, 0.5);
  feedback.trackKills(5);
  assert.equal(feedback.shownStreak, 5);
  feedback.advance(3, 1);
  assert.equal(feedback.shownStreak, 0);
  feedback.trackKills(6);
  assert.equal(feedback.streakCount, 1);
  assert.equal(feedback.shownStreak, 0);
});

test('HP lag holds a hit for 0.4 seconds and heals immediately without trailing below actual HP', () => {
  const feedback = new HudFeedback();
  feedback.advance(0.39, 0.5);
  assert.equal(feedback.hpLag, 1);
  feedback.advance(0.11, 0.5);
  assert.ok(Math.abs(feedback.hpLag - 0.91) < 1e-8);
  feedback.advance(0.8, 0.5);
  assert.equal(feedback.hpLag, 0.5);
  feedback.advance(0.01, 0.9);
  assert.equal(feedback.hpLag, 0.9);
});

test('danger uses logarithmic enemy strength, keeps the original late thresholds, and clamps the last segment', () => {
  assert.deepEqual(dangerMeter(1, 1, 1, 1), { tier: 0, fraction: 0 });
  assert.deepEqual(dangerMeter(4, 2, 1, 1), { tier: 1, fraction: 0.5 });
  assert.deepEqual(dangerMeter(4, 2, 2, 2), { tier: 3, fraction: 0 });
  assert.deepEqual(dangerMeter(2048, 1, 1, 1), { tier: 5, fraction: 0 });
  assert.deepEqual(dangerMeter(2 ** 20, 1, 1, 1), { tier: 6, fraction: 1 });
});
