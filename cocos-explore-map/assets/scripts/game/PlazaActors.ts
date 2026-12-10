import { Asset, AssetManager, Camera, Canvas, Color, EffectAsset, isValid, Label, Node, resources, Texture2D, UIOpacity, UITransform, Vec3 } from 'cc';
import { ActorAnimation, type ActorSheet } from '../core/ActorAnimation';
import type { Collision } from '../core/Collision';
import { ACTOR, MOTOR } from '../core/Constants';
import { dirRow } from '../core/Direction';
import { FollowBrain } from '../core/FollowBrain';
import { PLAZA, plazaFacing, type PlazaPlayer, type PlazaPose, type PlazaState } from '../core/PlazaState';
import type { ShadowQuality } from './ForestQuality';
import { label } from './ForestUI';
import { load, loadBundle, trainerArt, loadCompanionArt } from './SceneAssets';
import { PlazaActorCache } from './PlazaActorCache';
import { PlazaBillboards } from './PlazaBillboards';

type Atlas = { sheet: ActorSheet; texture: Texture2D; batch: PlazaBillboards };
type Body = { key: string; animation?: ActorAnimation };
type Leader = { x: number; y: number; z: number; fx: number; fz: number; speed: number; grounded: boolean };
type Actor = {
  player: PlazaPlayer; trainer: Body; pet: Body; leader: Leader; follow: FollowBrain;
  name: Label; lastName?: string; lastLevel?: number; opacity: UIOpacity; alpha: number; present: boolean;
};

export class PlazaActors {
  private readonly resources = new PlazaActorCache();
  private readonly bundles = new Map<string, Promise<AssetManager.Bundle>>();
  private readonly loads = new Set<string>();
  private readonly atlases = new Map<string, Atlas>();
  private readonly actors = new Map<number, Actor>();
  private readonly plateTransform: UITransform;
  private readonly hudCamera: Camera;
  private readonly point = new Vec3();
  private readonly onScreen = new Vec3();
  private readonly effect: Promise<EffectAsset>;
  private silhouettes?: PlazaBillboards;
  private shadows?: PlazaBillboards;
  private disposed = false;

  constructor(private readonly root: Node, private readonly nameplates: Node, private readonly camera: Camera,
    private readonly world: Collision, private readonly shadow: ShadowQuality, private readonly words: Record<string,string>) {
    this.plateTransform = this.nameplates.getComponent(UITransform)!;
    this.hudCamera = this.nameplates.parent!.getComponent(Canvas)!.cameraComponent!;
    this.effect = this.asset('effects/plaza-billboard', EffectAsset);
    void this.effect.then(effect => {
      if (this.disposed) return;
      this.silhouettes = new PlazaBillboards(root, 'PlazaSilhouettes', effect, 'silhouette');
      if (this.shadow !== 'off') this.shadows = new PlazaBillboards(root, 'PlazaContactShadows', effect, 'shadow');
    }).catch(() => { if (!this.disposed) console.error('广场角色效果载入失败'); });
  }

  private bundle(name: string) {
    let request = this.bundles.get(name);
    if (!request) {
      request = loadBundle(name);
      this.bundles.set(name, request);
    }
    return request;
  }

  private asset = <T extends Asset>(path: string, type: new () => T, bundle: AssetManager.Bundle = resources) =>
    this.resources.load(bundle.name + '/' + path, () => load(path, type, bundle));

  private async loadArt(player: PlazaPlayer, trainer: boolean) {
    if (trainer) return trainerArt(player.skin, 'trainer_' + player.trainer, await this.bundle('trainers'), this.asset);
    return loadCompanionArt(player.companion, await this.bundle('companions'), this.asset);
  }

  private body(player: PlazaPlayer, trainer: boolean): Body {
    const key = trainer ? `${player.skin}/${player.trainer}` : String(player.companion);
    if (!this.loads.has(key)) {
      this.loads.add(key);
      void Promise.all([this.loadArt(player, trainer), this.effect]).then(([art, effect]) => {
        if (this.disposed) return;
        art.texture.setFilters(Texture2D.Filter.NEAREST, Texture2D.Filter.NEAREST);
        art.texture.setMipFilter(Texture2D.Filter.NONE);
        const batch = new PlazaBillboards(this.root, 'PlazaAtlas-' + key.replace('/', '-'), effect, 'atlas', art.texture);
        this.atlases.set(key, { ...art, batch });
      }).catch(() => { if (!this.disposed) console.warn('广场角色图集载入失败', key); });
    }
    return { key };
  }

  private enter(player: PlazaPlayer, pose: PlazaPose, own: boolean) {
    const direction = plazaFacing(pose.d);
    const leader: Leader = { x: pose.x / 100, y: 0, z: pose.z / 100, fx: direction.x, fz: direction.z, speed: 0, grounded: true };
    const name = label(this.nameplates, '', 0, 0, 320, 18, own ? '#ffdf79' : '#fffdf7');
    name.node.name = 'PlazaName-' + player.slot;
    name.isBold = true;
    name.enableOutline = true;
    name.outlineColor = new Color('#273d43');
    name.outlineWidth = 2;
    name.cacheMode = Label.CacheMode.CHAR;
    const actor: Actor = { player, trainer: this.body(player, true), pet: this.body(player, false), leader,
      follow: new FollowBrain(this.world, leader, player.slot + 1), name, opacity: name.node.addComponent(UIOpacity), alpha: 0, present: true };
    this.actors.set(player.slot, actor);
    return actor;
  }

  private visit(player: PlazaPlayer, pose: PlazaPose, own: boolean, showNick: boolean, dt: number) {
    let actor = this.actors.get(player.slot);
    if (actor && (actor.player.nickname !== player.nickname || actor.player.skin !== player.skin ||
      actor.player.trainer !== player.trainer || actor.player.companion !== player.companion)) {
      actor.name.node.destroy();
      this.actors.delete(player.slot);
      actor = undefined;
    }
    actor ??= this.enter(player, pose, own);
    actor.player = player;
    actor.present = true;
    const name = (own || showNick) && player.nickname ? player.nickname : this.words.plazaTrainer;
    if (actor.lastName !== name || actor.lastLevel !== player.level) {
      actor.name.string = this.words.plazaNameplate.replace(/\{(name|level)\}/g, (_, key) => key === 'name' ? name : String(player.level));
      actor.lastName = name;
      actor.lastLevel = player.level;
    }
    const leader = actor.leader, x = pose.x / 100, z = pose.z / 100;
    const facing = plazaFacing(pose.d);
    const measured = dt > 0 ? Math.hypot(x - leader.x, z - leader.z) / dt : 0;
    leader.speed = pose.m ? Math.min(MOTOR.run, measured) : 0;
    leader.x = x; leader.z = z; leader.fx = facing.x; leader.fz = facing.z;
  }

  private sprite(body: Body, pose: Pick<Leader, 'x'|'y'|'z'|'fx'|'fz'|'speed'>, dt: number, yaw: number, alpha: number, trainer: boolean) {
    const art = this.atlases.get(body.key);
    if (art) {
      body.animation ??= new ActorAnimation(art.sheet);
      body.animation.update(dt, pose.speed > 0 ? 'walk' : 'idle');
      const [u, v, w, h] = body.animation.frame(dirRow(pose.fx, pose.fz, yaw));
      const [ax, ay] = art.sheet.anchor, scale = art.sheet.metresPerPixel;
      const tw = art.texture.width, th = art.texture.height;
      art.batch.add(pose.x, pose.y, pose.z, alpha, -ax * scale, (w-ax) * scale, (ay-h) * scale, ay * scale,
        u/tw, (u+w)/tw, v/th, (v+h)/th);
    } else {
      const width = trainer ? 1.1 : .85, height = trainer ? 3.0 : 1.8;
      this.silhouettes?.add(pose.x, pose.y, pose.z, alpha, -width, width, 0, height);
    }
    const r = trainer ? ACTOR.trainerShadow : ACTOR.companionShadow;
    this.shadows?.add(pose.x, ACTOR.shadowLift, pose.z, alpha, -r, r, -r, r);
  }

  draw(dt: number, nowMs: number, yaw: number, self: PlazaPlayer, state: PlazaState, showNick: boolean, dimPeers = false) {
    if (this.disposed) return;
    for (const actor of this.actors.values()) actor.present = false;
    this.visit(self, self, true, showNick, dt);
    for (const [slot, player] of state.players) {
      const pose = state.pose(slot, nowMs);
      if (slot !== self.slot && pose) this.visit(player, pose, false, showNick, dt);
    }
    for (const [slot, actor] of this.actors) {
      const fadeStep = dt * 1000 / PLAZA.fadeMs;
      const target = !actor.present ? 0 : dimPeers && slot !== self.slot ? 0.3 : 1;
      actor.alpha += Math.sign(target - actor.alpha) * Math.min(fadeStep, Math.abs(target - actor.alpha));
      if (!actor.present && actor.alpha <= 0) {
        actor.name.node.destroy();
        this.actors.delete(slot);
        continue;
      }
      const leader = actor.leader;
      actor.follow.update(dt, leader);
      actor.follow.x = this.world.clamp(actor.follow.x);
      actor.follow.z = this.world.clamp(actor.follow.z);
      this.sprite(actor.trainer, leader, dt, yaw, actor.alpha, true);
      this.sprite(actor.pet, actor.follow, dt, yaw, actor.alpha, false);
      const sheet = this.atlases.get(actor.trainer.key)?.sheet;
      const height = sheet ? sheet.anchor[1] * sheet.metresPerPixel : 3.5;
      this.point.set(leader.x, leader.y + height + 0.1, leader.z);
      this.camera.worldToScreen(this.point, this.onScreen);
      actor.name.node.active = this.onScreen.z >= 0 && this.onScreen.z <= 1;
      // PlazaUI's orthographic camera is centered at (0, 0), including on native.
      // Project through that camera instead of assuming the standard canvas origin.
      this.onScreen.z = 0;
      this.hudCamera.screenToWorld(this.onScreen, this.point);
      this.plateTransform.convertToNodeSpaceAR(this.point, this.onScreen);
      actor.name.node.setPosition(this.onScreen.x, this.onScreen.y, 0);
      actor.opacity.opacity = Math.round(actor.alpha * 255);
    }
    for (const art of this.atlases.values()) art.batch.flush();
    this.silhouettes?.flush();
    this.shadows?.flush();
  }

  resetSeats() {
    for (const actor of this.actors.values()) {
      if (isValid(actor.name.node, true)) actor.name.node.destroy();
    }
    this.actors.clear();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    // Node tears down children before invoking the root component's onDestroy.
    this.resetSeats();
    for (const art of this.atlases.values()) art.batch.dispose();
    this.atlases.clear();
    this.silhouettes?.dispose();
    this.shadows?.dispose();
    this.resources.dispose();
    this.bundles.clear();
    this.loads.clear();
  }
}
