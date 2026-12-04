import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cameraMove } from '../assets/scripts/core/Direction';
import { TouchGestures, touchLayout, type Control, type Point } from '../assets/scripts/game/TouchGestures';

const layout = touchLayout(852, 393, true);
function offset(p: Point, x: number, y: number) { return { x: p.x + x, y: p.y + y }; }

test('F07 joystick follows the rotated camera, clamps the thumb and clears on cancellation', () => {
  const g = new TouchGestures(layout);
  g.begin(8, layout.move);
  g.move(8, offset(layout.move, 2, 0));
  assert.equal(g.stick.side, 0);
  g.move(8, offset(layout.move, 300, 400));
  assert.ok(Math.hypot(g.stick.x, g.stick.y) < layout.move.radius);
  assert.deepEqual([g.stick.side, g.stick.forward], [.6, .8]);
  const world = cameraMove(g.stick.side, g.stick.forward, Math.PI / 2);
  assert.ok(Math.abs(world.x + .8) < 1e-10 && Math.abs(world.z + .6) < 1e-10);
  g.end(8);
  assert.deepEqual(g.stick, { x: 0, y: 0, side: 0, forward: 0 });
});

test('F07 two camera fingers pinch and resume dragging without a jump; held stick and run stay independent', () => {
  const g = new TouchGestures(layout);
  g.begin(1, offset(layout.move, 0, 32));
  g.begin(2, layout.run);
  g.begin(3, { x: 0, y: 0 });
  assert.deepEqual(g.move(3, { x: 8, y: 5 }), { dx: 8, dy: -5, zoom: 0 });
  g.begin(4, { x: 36, y: 5 });
  assert.deepEqual(g.move(4, { x: 64, y: 5 }), { dx: 0, dy: 0, zoom: -1 });
  g.begin(5, layout.jump);
  assert.equal(g.end(5, layout.jump), 'jump');
  g.end(3);
  assert.deepEqual(g.move(4, { x: 60, y: 5 }), { dx: -4, dy: 0, zoom: 0 });
  assert.equal(g.held('run'), true);
  assert.equal(g.stick.forward, 1);
  g.clear();
  assert.equal(g.held('run'), false);
  assert.equal(g.stick.forward, 0);
  assert.equal(g.move(4, { x: 85, y: 5 }), undefined);
});

test('F07 actions activate only on release inside the same button and never on duplicate or cancelled touches', () => {
  const g = new TouchGestures(layout);
  for (const key of ['pause', 'inventory', 'interact', 'ultimate', 'jump'] as const) {
    g.begin(1, layout[key]);
    g.begin(2, layout[key]);
    assert.equal(g.end(2, layout[key]), undefined);
    assert.equal(g.end(1, layout[key]), key);
    assert.equal(g.end(1, layout[key]), undefined);
    g.begin(1, layout[key]);
    assert.equal(g.end(1), undefined);
    g.begin(2, layout[key]);
    assert.equal(g.end(2, { x: 0, y: 0 }), undefined);
  }
});

test('F07 compact and roomy touch targets fit their safe areas, do not overlap and are at least 44 dp', () => {
  for (const [width, height] of [[672, 320], [825, 375], [640, 480], [1024, 768]]) {
    const controls = touchLayout(width, height, height < 480);
    const circles = Object.entries(controls);
    for (const [i, [key, c]] of circles.entries()) {
      assert.ok(c.radius >= 22, key);
      assert.ok(Math.abs(c.x) + c.radius <= width / 2 && Math.abs(c.y) + c.radius <= height / 2, key);
      for (const [other, d] of circles.slice(i + 1)) {
        assert.ok(Math.hypot(c.x - d.x, c.y - d.y) > c.radius + d.radius, key + '/' + other);
      }
    }
  }
  const tablet = touchLayout(1024, 768, false);
  for (const key of ['move', 'interact', 'jump', 'run', 'ultimate'] as Control[]) {
    assert.ok(layout[key].radius / 393 > tablet[key].radius / 768);
  }
});
