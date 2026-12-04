import { _decorator, Component } from 'cc';
import { FollowBrain } from '../core/FollowBrain';
import type { PlayerMotor } from '../core/PlayerMotor';
import { ActorBillboard } from './ActorBillboard';
import { FollowCamera } from './FollowCamera';
import { InputState } from './InputState';

const { ccclass, executionOrder } = _decorator;

@ccclass('CompanionController')
@executionOrder(10)
export class CompanionController extends Component {
  brain: FollowBrain;
  private leader: PlayerMotor;
  private controls: InputState;
  private camera: FollowCamera;
  private actor: ActorBillboard;

  init(brain: FollowBrain, leader: PlayerMotor, controls: InputState, camera: FollowCamera) {
    this.brain = brain;
    this.leader = leader;
    this.controls = controls;
    this.camera = camera;
    this.actor = this.getComponent(ActorBillboard)!;
    this.actor.pose(0, brain, camera.yaw);
  }

  attack(target?: { x: number; z: number }) { this.actor.attack(target); }

  protected update(dt: number) {
    if (!this.brain || this.controls.blocked) return;
    this.brain.update(dt, this.leader);
    this.actor.pose(dt, this.brain, this.camera.yaw);
  }
}
