import { _decorator, Component } from 'cc';
import { Combat, type CombatEvent, type CombatSink } from '../core/Combat';
import { COMBAT, MOTOR, ULTIMATE } from '../core/Constants';
import { CompanionUltimate } from '../core/CompanionUltimate';
import type { Collision } from '../core/Collision';
import { dealDamage, hurtTrainer } from '../core/DamageTable';
import { EnemyWorld, type EnemyAttackSource, type EnemyCue, type EnemySpawn } from '../core/EnemyWorld';
import { ExperienceOrbs } from '../core/ExperienceOrbs';
import type { BattleEvent } from '../core/InteractionRun';
import type { Inventory } from '../core/Inventory';
import { Pc } from '../core/Pc';
import type { PlayerMotor } from '../core/PlayerMotor';
import type { SpawnDirector } from '../core/SpawnDirector';
import type { ForestMap } from '../core/TerrainData';
import type { Skill } from '../core/VfxMap';
import { CombatVfxView } from '../vfx/CombatVfxView';
import { ActorBillboard } from './ActorBillboard';
import type { AudioBus } from './AudioBus';
import type { CompanionController } from './CompanionController';
import type { EnemyView } from './EnemyView';
import type { EncounterLighting } from './EncounterLighting';
import type { FollowCamera } from './FollowCamera';
import type { InputState } from './InputState';
import type { Interactables } from './Interactables';
import type { InteractionUI } from './InteractionUI';

const { ccclass, executionOrder } = _decorator;
type BattleSetup = {
  map: ForestMap;
  terrain: Collision;
  director: SpawnDirector;
  roster: { no: number; name: string; attribute: string }[];
  skill: Skill;
  bag: Inventory;
  motor: PlayerMotor;
  trainer: ActorBillboard;
  companion: CompanionController;
  controls: InputState;
  camera: FollowCamera;
  sites: Interactables;
  ui: InteractionUI;
  audio: AudioBus;
  view: EnemyView;
  fx: CombatVfxView;
  lighting: EncounterLighting;
  guardian?: number;
  levelMultiplier?: number;
};

// Embedded encounters select the guardian. The ordinary forest keeps its seeded selection.
class EncounterWorld extends EnemyWorld {
  guardCard?: number;
  override spawn(no: number, x: number, z: number, options: EnemySpawn = {}) {
    return super.spawn(options.kind === 'guardian' ? this.guardCard ?? no : no, x, z, options);
  }
}

@ccclass('EnemyController')
@executionOrder(20)
export class EnemyController extends Component {
  world!: EnemyWorld;
  weapon!: Combat;
  ultimate!: CompanionUltimate;
  orbs!: ExperienceOrbs;
  kills = 0;
  private game!: BattleSetup;
  private rng!: Pc;
  private sink!: CombatSink;
  private petName = '';
  private draftedLevel = 1;
  private flashTime = 0;
  private ultimateReady = false;

  init(game: BattleSetup) {
    this.game = game;
    const { map, terrain, bag, skill, roster } = game;
    const seed = map.seed;
    this.rng = new Pc(seed ^ 0x4152);
    this.petName = roster.find((entry) => entry.no === skill.no)!.name;
    this.draftedLevel = bag.level;
    this.weapon = new Combat(skill, bag, new Pc(seed ^ 0x4354), game.levelMultiplier);
    this.ultimate = new CompanionUltimate(new Pc(seed ^ 0x5255));
    this.orbs = new ExperienceOrbs(
      (x, z) => {
        const p = terrain.surface(x, z);
        return Math.max(p.ground, p.level);
      },
      new Pc(seed ^ 0x5850),
    );
    const world = new EncounterWorld(
      game.director,
      seed,
      {
        height: terrain.height,
        limit: map.crop.walkLim,
        colliders: map.colliders,
        ponds: map.ponds,
      },
      {
        onAttack: (enemy, damage, mode) => this.hurt(enemy, damage, mode),
        onDeath: (enemy) => {
          this.kills++;
          this.ultimate.kill(enemy);
          game.ui.hud.recordKills(this.kills);
          game.audio.play('streak', { count: game.ui.hud.streakCount });
          this.orbs.spawn(enemy.x, enemy.y, enemy.z, enemy.xp);
          game.controls.node.emit('forest-enemy-defeated', enemy);
        },
        onChallengeClear: (id) => game.controls.node.emit('forest-challenge-cleared', id),
        onCue: (cue) => this.cue(cue),
      },
    );
    world.guardCard = game.guardian;
    this.world = world;
    this.sink = {
      hit: (id, damage, info) => {
        const enemy = this.world.get(id);
        if (!enemy?.alive) return;
        const lost = this.world.hit(id, damage, { x: enemy.x - info.dx, z: enemy.z - info.dz }, info.knock);
        if (lost > 0) {
          game.fx.hit(enemy, lost, info.critical, game.skill.element);
          game.audio.hit(info.effectiveness, info.critical);
        }
      },
      event: (event) => this.effect(event),
      pull: (id, dx, dz) => this.world.pull(id, dx, dz),
      surface: terrain.height,
      blocked: (x, y, z, radius) => this.world.terrain.blocked(x, y, z, radius),
    };
    game.controls.node.on('forest-battle', this.battle, this);
    game.controls.node.on('ultimate', this.castUltimate, this);
    this.updateHUD();
  }

  equip(skill: Skill, name: string) {
    this.game.skill = skill;
    this.petName = name;
    this.weapon.equip(skill);
    this.updateHUD();
  }

  private updateHUD() {
    const { ui, skill, bag, director, sites } = this.game;
    ui.hud.combatStatus(this.petName, skill.element, skill.skillName, bag, this.kills, this.weapon, director);
    ui.hud.setUltimate(this.ultimate.charge, true);
    const ready = this.ultimate.charge >= 1;
    if (ready && !this.ultimateReady) sites.combatNotice('终极技就绪  ·  按 R 施放');
    this.ultimateReady = ready;
  }
  private castUltimate() {
    const { bag, controls, skill, fx, companion, audio } = this.game;
    if (controls.blocked || bag.hp <= 0) return;
    const from = companion.brain;
    const damageClass = skill.element === '雷' || skill.element === '水' ? 'special' : 'physical';
    const power = ULTIMATE.baseDamage * (1 + ULTIMATE.levelBonus * bag.level) * this.weapon.levelMultiplier;
    const fired = this.ultimate.fire(skill.element, from, bag.stat('area', 1), {
      targets: this.world.enemies,
      floor: this.world.terrain.height,
      effect: (kind, at, radius, duration, start) => fx.ultimate(kind, at, radius, duration, skill.element, start),
      hit: (id, at, multiplier, knock) => {
        const enemy = this.world.get(id);
        if (!enemy?.alive) return;
        const hit = dealDamage(power * multiplier, { attacker: skill.element, element: skill.element, damageClass },
          enemy, bag, this.rng.next());
        this.sink.hit(id, hit.damage, { ...hit, dx: enemy.x - at.x, dz: enemy.z - at.z, knock });
      },
    });
    if (!fired) { audio.play('deny'); return; }
    bag.protection = Math.max(bag.protection, this.ultimate.active + ULTIMATE.protectionTail);
    companion.attack({ x: from.x + from.fx, z: from.z + from.fz });
    audio.nova(skill.element);
    this.updateHUD();
  }
  private battle(event: BattleEvent) {
    if (event.type === 'ambush' || event.type === 'altar-wave' || event.type === 'challenge')
      this.world.handleBattle(event);
  }

  private hurt(enemy: EnemyAttackSource, damage: number, mode: 'contact' | 'projectile' | 'event' | 'pool') {
    const { bag, fx, motor, skill, trainer, sites, controls } = this.game;
    const lost = hurtTrainer(bag, mode === 'pool' ? bag.maxHp * damage : damage, this.rng, enemy.element, skill.element);
    if (!lost) return false;
    this.ultimate.hurt(lost / bag.maxHp);
    this.game.audio.play('hurt');
    fx.hit(motor, lost, false, skill.element, true);
    this.flashTime = COMBAT.hitProtection;
    trainer.flash(1);
    if (mode === 'contact') {
      const heavy = enemy.kind === 'guardian' || enemy.kind === 'alpha' || enemy.kind === 'totem' || enemy.kind === 'summoner';
      const force = heavy
        ? MOTOR.heavyPush
        : MOTOR.contactPush + Math.min(MOTOR.maxExtraPush, enemy.radius * MOTOR.contactRadiusGain);
      motor.knockAway(enemy, force);
    }
    const thorns = bag.stat('thorns', 0);
    if (bag.hp > 0 && thorns > 0 && enemy.id) {
      const reflected = this.world.hit(enemy.id, thorns, motor, 0);
      if (reflected > 0) fx.hit(enemy, reflected, false, '一般');
    }
    controls.node.emit('forest-trainer-hit', lost);
    if (bag.hp <= 0 && this.world.boss.lose()) {
      sites.endCombat(false, this.world.director.time, this.kills);
      controls.node.emit('forest-player-defeated');
    }
    return true;
  }

  private cue(cue: EnemyCue) {
    const { fx, sites } = this.game;
    if (cue.kind === 'telegraph') fx.telegraph(cue.at, cue.radius, cue.duration);
    else if (cue.kind === 'heal' || cue.kind === 'shield' || cue.kind === 'pulse' || cue.kind === 'impact')
      fx.pulse(cue.at, cue.radius, cue.element);
    else if (cue.kind === 'event' && cue.label) {
      sites.combatNotice(cue.label);
      this.game.audio.play('encounter');
    }
    else if (cue.kind === 'shot') this.game.audio.shot(cue.element);
    else this.game.controls.node.emit('forest-guardian-cue', cue);
  }

  private effect(event: CombatEvent) {
    if (event.kind === 'cast') {
      this.game.companion.attack(event.to);
      const { archetype, element } = event.skill, audio = this.game.audio;
      if (archetype === 'chain') audio.play('zap');
      else if (archetype === 'beam') audio.beam(element);
      else if (archetype === 'strike' || archetype === 'spin') audio.slash(element);
      else if (archetype === 'dash') audio.play('whoosh');
      else if (archetype === 'smite' || archetype === 'nova') audio.nova(element);
      else audio.shot(element);
    }
    this.game.fx.event(event);
    this.game.controls.node.emit('forest-skill', event);
  }

  protected update(dt: number) {
    if (!this.game) return;
    const { bag, motor, skill, controls, sites, view, fx, camera, companion, trainer } = this.game;
    if (controls.paused || controls.modal) return;
    const intro = this.world.boss.state === 'intro';
    if (!intro && this.draftedLevel < bag.level) {
      const shown = sites.offerLevel(skill.skillName, this.draftedLevel + 1, this.weapon.draft(), (card) => {
        if (this.weapon.upgrade(card)) this.draftedLevel++;
      });
      if (shown) return;
    }
    this.flashTime = Math.max(0, this.flashTime - dt);
    trainer.flash(this.flashTime / COMBAT.hitProtection);
    this.world.tick(dt, motor, {
      difficulty: bag.stat('difficulty', 1),
      enemyAmount: bag.stat('enemyAmount', 1),
    });
    this.game.lighting.update(this.world.weather);
    if (!intro && this.world.boss.state !== 'intro' && bag.hp > 0) {
      this.weapon.step(dt, companion.brain, this.world.targets, this.sink);
      this.ultimate.step(dt);
      this.orbs.step(dt, motor, bag);
    }
    view.draw(dt, this.world.enemies, camera.yaw);
    fx.step(dt, this.weapon.projectiles.active, false, {
      orbs: this.orbs.active,
      hostile: this.world.projectiles,
    });
    this.updateHUD();
  }

  protected onDestroy() {
    this.game?.controls.node.targetOff(this);
  }
}
