import { _decorator, Component } from 'cc';
import { MOTOR } from '../core/Constants';
import { PlayerMotor } from '../core/PlayerMotor';
import type { Inventory } from '../core/Inventory';
import { ActorBillboard } from './ActorBillboard';
import { FollowCamera } from './FollowCamera';
import { InputState } from './InputState';
import type { AudioBus } from './AudioBus';

const { ccclass } = _decorator;

@ccclass('PlayerController')
export class PlayerController extends Component {
  motor: PlayerMotor;
  private controls: InputState;
  private camera: FollowCamera;
  private actor: ActorBillboard;
  private bag?:Inventory;
  private audio?: AudioBus;

  init(motor: PlayerMotor, controls: InputState, camera: FollowCamera, bag?:Inventory, audio?: AudioBus) {
    this.motor = motor;
    this.controls = controls;
    this.camera = camera;
    this.bag = bag;
    this.audio = audio;
    this.actor = this.getComponent(ActorBillboard)!;
    this.actor.pose(0, motor, camera.yaw);
  }

  protected update(dt: number) {
    if (!this.motor || this.controls.blocked) return;
    const grounded = this.motor.grounded, vertical = this.motor.verticalSpeed;
    this.motor.update(dt, { ...this.controls.movement(this.camera.yaw), speedScale:this.bag?.stat('moveSpeed',1) });
    if (this.motor.grounded && !grounded) this.audio?.play('land');
    else if (this.motor.verticalSpeed > 0 && (grounded || vertical < 0)) this.audio?.play('jump');
    this.actor.pose(dt, this.motor, this.camera.yaw, this.motor.speed / MOTOR.walk);
  }
}
