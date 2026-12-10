import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TouchGestures, touchLayout } from '../assets/scripts/game/TouchGestures';
import { cameraMove } from '../assets/scripts/core/Direction';
import { PlayerMotor } from '../assets/scripts/core/PlayerMotor';
import { Collision } from '../assets/scripts/core/Collision';
import { PLAZA } from '../assets/scripts/core/PlazaState';
import { MOTOR } from '../assets/scripts/core/Constants';

test('Plaza06 stick moves while two independent fingers orbit or pinch over former action buttons', () => {
  const layout = touchLayout(844,390,true), gestures = new TouchGestures(layout, true);
  gestures.begin(1, { x: layout.move.x + 50, y: layout.move.y });
  assert.equal(gestures.stick.side, 1);
  gestures.begin(2, layout.jump);
  assert.deepEqual(gestures.move(2, { x: layout.jump.x + 10, y: layout.jump.y }), { dx: 10, dy: 0, zoom: 0 });
  gestures.begin(3, { x: 0, y: 0 });
  const pinch = gestures.move(3, { x: -90, y: 0 });
  assert.ok(pinch && pinch.zoom < 0 && pinch.dx === 0);
  assert.equal(gestures.end(2, layout.jump), undefined);
  assert.equal(gestures.stick.side, 1);
  gestures.clear();
  assert.equal(gestures.stick.side, 0);
});

test('Plaza06 camera-relative walking and running reach all four edges on a flat pass-through plaza', () => {
  const half = PLAZA.halfSizeCm/100;
  const motor = new PlayerMotor(new Collision(() => 0, [], [], half), 0, 0);
  motor.update(.1, cameraMove(1,0,0));
  assert.ok(Math.abs(motor.x - MOTOR.walk * .1) < 1e-6);
  motor.update(.1, { ...cameraMove(1,0,0), run: true });
  assert.ok(Math.abs(motor.x - (MOTOR.walk + MOTOR.run) * .1) < 1e-6);
  for (const [side,forward,x,z] of [[1,0,half,0],[-1,0,-half,0],[0,1,0,-half],[0,-1,0,half]]) {
    motor.teleport(0,0);
    for(let i=0;i<120;i++) motor.update(.1, cameraMove(side, forward, 0));
    assert.deepEqual([motor.x,motor.y,motor.z], [x,0,z]);
  }
});
