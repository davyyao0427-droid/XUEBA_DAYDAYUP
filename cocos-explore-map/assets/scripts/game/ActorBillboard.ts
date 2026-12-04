import { _decorator, EffectAsset, Material, Node, Quat, Texture2D, Vec3, Vec4 } from 'cc';
import { ActorAnimation, type ActorSheet } from '../core/ActorAnimation';
import type { Collision, Position } from '../core/Collision';
import { ACTOR } from '../core/Constants';
import { dirRow } from '../core/Direction';
import type { ShadowQuality } from './ForestQuality';
import { ForestMeshView } from './ForestMeshView';

const { ccclass } = _decorator;
const indices = [0, 1, 2, 2, 1, 3];
type ActorPose = Position & { fx: number; fz: number; speed: number; shadowY: number; grounded?: boolean };

@ccclass('ActorBillboard')
export class ActorBillboard extends ForestMeshView {
  private animation: ActorAnimation;
  private texture: Texture2D;
  private previousRect?: readonly number[];
  private uv = new Vec4();
  private shadow?: Node;
  private shadowQuality: ShadowQuality;
  private shadowRadius: number;
  private world: Collision;
  private normal = new Vec3();
  private tilt = new Quat();
  private attackFacing?: { x: number; z: number };
  private spriteParams = new Vec4(ACTOR.lean, ACTOR.cameraNudge, ACTOR.alphaCutoff, 0);

  build(sheet: ActorSheet, texture: Texture2D, effect: EffectAsset, world: Collision, shadowRadius: number, shadowQuality: ShadowQuality = 'terrain') {
    this.world = world;
    this.material = new Material();
    this.material.initialize({ effectAsset: effect });
    this.material.setProperty('spriteParams', this.spriteParams);
    this.setArt(sheet, texture);

    this.shadowQuality = shadowQuality;
    if (shadowQuality === 'off') return;
    this.shadow = new Node('ContactShadow');
    this.node.addChild(this.shadow);
    this.shadowRadius = shadowRadius;
    const shadowMaterial = new Material();
    shadowMaterial.initialize({ effectAsset: effect, technique: 1 });
    this.shadow.addComponent(ForestMeshView).draw({ positions: [-1, 0, 1, 1, 0, 1, -1, 0, -1, 1, 0, -1],
      uvs: [0, 1, 1, 1, 0, 0, 1, 0], indices }, shadowMaterial);
  }

  setArt(sheet: ActorSheet, texture: Texture2D) {
    this.texture = texture;
    this.animation = new ActorAnimation(sheet);
    this.previousRect = undefined;
    this.attackFacing = undefined;
    texture.setFilters(Texture2D.Filter.NEAREST, Texture2D.Filter.NEAREST);
    texture.setMipFilter(Texture2D.Filter.NONE);
    texture.setWrapMode(Texture2D.WrapMode.CLAMP_TO_EDGE, Texture2D.WrapMode.CLAMP_TO_EDGE);
    const [w, h] = sheet.frameSize, [ax, ay] = sheet.anchor, scale = sheet.metresPerPixel;
    const left = -ax * scale, right = (w - ax) * scale, top = ay * scale, bottom = (ay - h) * scale;
    this.material!.setProperty('atlasMap', texture);
    this.draw({ positions: [left, bottom, 0, right, bottom, 0, left, top, 0, right, top, 0],
      uvs: [0, 1, 1, 1, 0, 0, 1, 0], indices }, this.material!);
  }

  attack(target?: { x: number; z: number }) {
    this.animation.attack();
    if (target) this.attackFacing = { x: target.x - this.node.worldPosition.x, z: target.z - this.node.worldPosition.z };
  }

  flash(strength: number) {
    if (strength === this.spriteParams.w) return;
    this.spriteParams.w = strength;
    this.material!.setProperty('spriteParams', this.spriteParams);
  }

  pose(dt: number, actor: ActorPose, yaw: number, walkRate = 1) {
    this.node.setWorldPosition(actor.x, actor.y, actor.z);
    const action = actor.grounded === false ? 'air' : actor.speed > 1e-5 ? 'walk' : 'idle';
    this.animation.update(dt, action, action === 'walk' ? walkRate : 1);
    if (!this.animation.attacking) this.attackFacing = undefined;
    const rect = this.animation.frame(dirRow(this.attackFacing?.x ?? actor.fx, this.attackFacing?.z ?? actor.fz, yaw));
    if (rect !== this.previousRect) {
      const [x, y, w, h] = rect, tw = this.texture.width, th = this.texture.height;
      this.material!.setProperty('frameRect', this.uv.set(x / tw, y / th, w / tw, h / th));
      this.previousRect = rect;
    }
    if (!this.shadow) return;
    this.shadow.setPosition(0, actor.shadowY - actor.y + ACTOR.shadowLift, 0);
    const size = this.shadowRadius / (1 + Math.max(0, actor.y - actor.shadowY) * ACTOR.shadowFalloff);
    this.shadow.setScale(size, 1, size);
    if (this.shadowQuality === 'flat') return;
    const { x, z } = actor, d = this.shadowRadius;
    const surface = this.world.surface(x, z);
    const normal = this.normal.set(0, 1, 0);
    if (surface.ground >= surface.level) {
      normal.set(this.world.height(x - d, z) - this.world.height(x + d, z), 2 * d,
        this.world.height(x, z - d) - this.world.height(x, z + d)).normalize();
    }
    this.shadow.setRotation(Quat.rotationTo(this.tilt, Vec3.UP, normal));
  }
}
