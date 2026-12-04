import { _decorator, Camera, Component, Node, Vec3 } from 'cc';
import { CameraRig } from '../core/CameraRig';
import { BOSS, CAMERA } from '../core/Constants';
import type { Position } from '../core/Collision';
import { InputState } from './InputState';

const { ccclass, executionOrder } = _decorator;

@ccclass('FollowCamera')
@executionOrder(-20)
export class FollowCamera extends Component {
  private rig: CameraRig | null = null;
  private target: Node;
  private controls: InputState;
  private ground: (x: number, z: number) => number;
  private look = new Vec3();
  private intro?: { rig: CameraRig; focus: Position; yaw: number };

  get yaw() { return this.intro?.rig.yaw ?? this.rig?.yaw ?? 0; }

  orbitGuardian(focus: Position & { height: number }, seconds: number) {
    if (!this.intro) {
      const rig = new CameraRig(focus);
      rig.distance = BOSS.orbitBase + focus.height * BOSS.orbitHeight;
      rig.pitch = BOSS.orbitPitch;
      const player = this.target.worldPosition;
      this.intro = { rig, focus, yaw: Math.atan2(player.x - focus.x, player.z - focus.z) };
    }
    this.intro.rig.yaw = this.intro.yaw + seconds * BOSS.orbitRate;
  }
  endOrbit() { this.intro = undefined; }

  follow(target: Node, ground: (x: number, z: number) => number, controls: InputState) {
    this.target = target;
    this.ground = ground;
    this.controls = controls;
    this.rig = new CameraRig(target.worldPosition);
    const camera = this.getComponent(Camera)!;
    camera.fov = CAMERA.fov;
    camera.near = CAMERA.near;
    camera.far = CAMERA.far;
    this.updatePose(0);
  }

  protected update(dt: number) {
    if (this.rig && !this.controls.blocked) this.controls.orbit(this.rig, dt);
  }

  protected lateUpdate(dt: number) {
    if (this.rig && !this.controls.paused && !this.controls.modal) this.updatePose(dt);
  }

  private updatePose(dt: number) {
    const { eye, look } = this.intro
      ? this.intro.rig.update(this.intro.focus, dt, this.ground)
      : this.rig!.update(this.target.worldPosition, dt, this.ground);
    this.node.setWorldPosition(eye.x, eye.y, eye.z);
    this.node.lookAt(this.look.set(look.x, look.y, look.z));
  }
}
