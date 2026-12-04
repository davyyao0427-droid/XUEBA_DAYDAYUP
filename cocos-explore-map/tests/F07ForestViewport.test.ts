import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { fitForestPanel, forestViewport, touchQuizLayout } from '../assets/scripts/game/ForestViewport';

test('F07 Android safe-area edges map from physical pixels to centred canvas dp', () => {
  const px = { width: 2400, height: 1080 }, ui = { width: 1200, height: 540 };
  const v = forestViewport(px, ui, 3, { left: 96, right: 24, top: 60, bottom: 12 });
  assert.equal(v.width, 760);
  assert.equal(v.height, 336);
  assert.equal(v.compact, true);
  assert.equal(v.x - v.width * v.scaleX / 2, -600 + 48);
  assert.equal(v.x + v.width * v.scaleX / 2, 600 - 12);
  assert.equal(v.y + v.height * v.scaleY / 2, 270 - 30);
  assert.equal(v.y - v.height * v.scaleY / 2, -270 + 6);
  const tablet = forestViewport({ width: 1600, height: 1200 }, ui, 2.5,
    { left: 0, right: 0, top: 40, bottom: 0 });
  assert.equal(tablet.compact, false); // C12 includes a 480dp screen in the spacious tier.
});

test('F07 quiz options and footer fit the safe area and retain 44dp touch targets', () => {
  for (const available of [{width: 424, height: 304}, {width: 760, height: 336}, {width: 1024, height: 748}]) {
    for (const paired of [false, true]) {
      const q = touchQuizLayout(available, paired, 4);
      assert.equal(fitForestPanel(available, q), 1);
      assert.ok(q.optionWidth >= 44);
      assert.ok(q.rowY(0) - q.rowY(2) >= 44);
      assert.ok(q.rowY(0) + 22 < (paired ? q.pairY : q.promptY) - 12);
      assert.ok(q.controlsY - 22 >= -q.height / 2);
      assert.ok(q.controlsY + 22 < q.feedbackY && q.feedbackY < q.rowY(2) - 22);
    }
  }
});

test('F07 settings, pause, inventory, settlement and reward panels stay inside side and vertical insets', () => {
  const available = { width: 436, height: 316 };
  for (const [width, height] of [[470, 408], [386, 220], [530, 356], [466, 252], [640, 288], [640, 248]]) {
    const scale = fitForestPanel(available, {width, height});
    assert.ok(scale > 0 && scale <= 1);
    assert.ok(width * scale <= available.width - 12 && height * scale <= available.height - 12);
  }
});
