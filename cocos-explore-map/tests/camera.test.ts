import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CameraRig } from '../assets/scripts/core/CameraRig';

const start = { x: 0, y: 4.6, z: 0 };
const flat = () => 4.6;
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} != ${expected}`);

test('default camera follows the original orbit above and behind the spawn', () => {
  const rig = new CameraRig(start);
  const pose = rig.update(start, 0, flat);
  near(pose.eye.x, 0);
  near(pose.eye.y, 4.6 + 2.1 + 9 * Math.sin(0.45));
  near(pose.eye.z, 9 * Math.cos(0.45));
  near(pose.look.y, 4.6 + 1.8);
});

test('follow converges at the horizontal and vertical rates regardless of tick frequency', () => {
  const target = { x: 15, y: 9.2, z: -6 };
  const one = new CameraRig(start), split = new CameraRig(start);
  const pose = one.update(target, 0.1, flat);
  let splitPose = split.update(target, 0.05, flat);
  splitPose = split.update(target, 0.05, flat);
  near(pose.look.x, 15 * (1 - Math.exp(-1.8)));
  near(pose.look.y, 4.6 + (9.2 - 4.6) * (1 - Math.exp(-1)) + 1.8);
  near(splitPose.eye.x, pose.eye.x);
  near(splitPose.eye.y, pose.eye.y);
  near(splitPose.eye.z, pose.eye.z);
  near(one.update(target, 3, flat).look.x, 15);
});

test('drag and wheel clamp pitch and orbit distance', () => {
  const rig = new CameraRig(start);
  rig.drag(100, 10000);
  near(rig.yaw, -0.24);
  near(rig.pitch, 1.25);
  rig.drag(0, -10000);
  near(rig.pitch, -0.25);
  rig.zoom(-100);
  near(rig.distance, 4.5);
  rig.zoom(100);
  near(rig.distance, 26);
});

test('an intervening ridge lifts the camera and the lift relaxes after clearing it', () => {
  const rig = new CameraRig(start);
  const baseline = rig.update(start, 1, flat);
  const samples: number[] = [];
  const raised = rig.update(start, 1, (_x, z) => {
    samples.push(z);
    return z > 3 && z < 5 ? 17 : 4.6;
  });
  assert.equal(samples.length, 4);
  assert.ok(raised.eye.y > baseline.eye.y + 5);
  near(raised.look.y, baseline.look.y);
  const lowering = rig.update(start, 0.1, flat);
  assert.ok(lowering.eye.y < raised.eye.y && lowering.eye.y > baseline.eye.y);
  near(rig.update(start, 5, flat).eye.y, baseline.eye.y);
});
