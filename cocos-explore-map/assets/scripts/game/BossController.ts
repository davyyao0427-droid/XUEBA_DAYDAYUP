import { _decorator, Component } from 'cc';
import { MOTOR } from '../core/Constants';
import type { AudioBus } from './AudioBus';
import type { BattleEvent } from '../core/InteractionRun';
import type { Enemy, EnemyCue } from '../core/EnemyWorld';
import type { PlayerMotor } from '../core/PlayerMotor';
import type { Skill } from '../core/VfxMap';
import type { CombatVfxView } from '../vfx/CombatVfxView';
import type { EnemyController } from './EnemyController';
import type { FollowCamera } from './FollowCamera';
import type { InputState } from './InputState';
import type { Interactables } from './Interactables';
import type { InteractionUI } from './InteractionUI';

const { ccclass, executionOrder } = _decorator;
type Setup = {
  battle: EnemyController;
  controls: InputState;
  camera: FollowCamera;
  sites: Interactables;
  ui: InteractionUI;
  audio: AudioBus;
  motor: PlayerMotor;
  fx: CombatVfxView;
  name: string;
  skill: Skill;
};

@ccclass('BossController')
@executionOrder(21)
export class BossController extends Component {
  private game!: Setup;

  init(game: Setup) {
    this.game = game;
    const { controls } = game;
    controls.node.on('forest-battle', this.interact, this);
    controls.node.on('forest-guardian-cue', this.cue, this);
    controls.node.on('forest-enemy-defeated', this.defeated, this);
  }
  snapshot() {
    const { battle, motor, sites, name, skill } = this.game,
      { world } = battle,
      { boss, guardian: e } = world;
    const portal = sites.run.sites.find((p) => p.kind === 'portal');
    return {
      time: world.director.time,
      kills: battle.kills,
      player: { x: motor.x, y: motor.y, z: motor.z, hp: sites.run.bag.hp, level: sites.run.bag.level },
      boss: {
        state: boss.state,
        no: e?.no,
        name: e && name,
        skill: e && skill.skillName,
        phase: boss.phase,
        hp: e?.hp,
        maxHp: e?.maxHp,
        enraged: boss.enraged,
        fightTime: boss.fightTime,
        introTime: boss.introTime,
        damageTaken: boss.damageTaken,
        move: boss.move,
        x: e?.x,
        y: e?.y,
        z: e?.z,
      },
      portal: portal ? { x: portal.x, z: portal.z, used: portal.used } : null,
    };
  }
  private interact(event: BattleEvent) {
    const { battle, sites } = this.game;
    if (event.type === 'wake-boss') battle.world.wakeBoss(event);
    if (event.type === 'enter-portal' && battle.world.boss.enterPortal())
      sites.endCombat(true, battle.world.director.time, battle.kills);
  }
  private cue(cue: EnemyCue) {
    const { battle, camera, controls, fx, name, sites, skill, ui } = this.game;
    if (cue.kind === 'intro') {
      const altar = sites.run.sites.find((p) => p.kind === 'boss');
      if (altar) altar.used = true;
      controls.setCinematic(true);
      camera.orbitGuardian(battle.world.guardian!, 0);
      sites.bossStart();
      ui.hud.guardianBanner('最终守卫现身', name + '  ·  ' + skill.element);
    } else {
      fx.guardian(cue, skill);
      if (cue.kind === 'fury') {
        ui.hud.guardianBanner('狂暴', name + '加快了攻击');
        this.game.audio.play('alarm');
      }
    }
  }
  private defeated(enemy: Enemy) {
    if (!enemy.boss) return;
    const { battle, motor, sites, ui } = this.game;
    // A guardian can die mid-leap. Keep the portal within reach if its landing point is obstructed.
    const at = battle.world.terrain.clear(enemy.x, enemy.z, MOTOR.radius) ? enemy : motor;
    sites.run.spawnPortal(at.x, at.z);
    sites.guardDefeated();
    ui.hud.guardianBanner('最终守卫击败！', '靠近传送门，互动完成探索');
    this.game.audio.setScene('field');
    this.game.audio.play('jackpot');
  }
  protected update() {
    if (!this.game) return;
    const { battle, controls, camera, ui, sites, name, skill } = this.game,
      { world } = battle,
      { boss } = world;
    if (controls.paused || controls.modal) return;
    if (boss.state === 'intro') camera.orbitGuardian(world.guardian!, boss.introTime);
    else if (controls.cinematic) {
      controls.setCinematic(false);
      camera.endOrbit();
      sites.endIntro();
    }
    ui.hud.guardianStatus(boss, world.guardian, name, skill.skillName, world.director.time);
  }
  protected onDestroy() {
    this.game?.controls.node.targetOff(this);
  }
}
