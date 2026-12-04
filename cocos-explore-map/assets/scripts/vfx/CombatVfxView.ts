import { androidForest } from '../net/AndroidForest';
import { _decorator, Camera, Component, EffectAsset, resources, Texture2D } from 'cc';
import type { ParticleBudget } from '../game/ForestQuality';
import type { ActorSheet } from '../core/ActorAnimation';
import type { CombatEvent } from '../core/Combat';
import type { UltimateVisual } from '../core/CompanionUltimate';
import { BOSS, COMBAT_VFX as V } from '../core/Constants';
import type { EnemyCue } from '../core/EnemyWorld';
import { Pc } from '../core/Pc';
import type { Element, Skill } from '../core/VfxMap';
import { Beams } from './Beams';
import { buildCombatAtlasCanvas, canvasTexture, glyphCanvas, SHAPE, SHAPES } from './CombatAtlas';
import { DashGhosts } from './DashGhosts';
import { FloatText } from './FloatText';
import { InstanceBatch, type BatchKind, type WorldPoint } from './InstanceBatch';
import { Particles } from './Particles';
import { ProjectileView, type FxExtras, type VisibleShot } from './Projectiles';
import { Rings, RING } from './Rings';
import { ELEMENT_COLOR, SkillEffects } from './SkillEffects';

const { ccclass } = _decorator;
const KEYS = ['add', 'norm', 'ground', 'groundN'] as const;
type PoolName = (typeof KEYS)[number];

@ccclass('CombatVfxView')
export class CombatVfxView extends Component {
  private height: (x: number, z: number) => number;
  private camera: Camera;
  private effect: EffectAsset;
  private atlas: Texture2D;
  private glyphs: Texture2D;
  private batches: InstanceBatch[] = [];
  private p: Record<PoolName, Particles>;
  private beams: Beams;
  private rings: Rings;
  private numbers: FloatText;
  private projectiles: ProjectileView;
  private ghosts: DashGhosts | null = null;
  private recipes: SkillEffects;
  private random = new Pc(0xc45a9);
  private stress: WorldPoint | null = null;
  private lastSkill: { kind: string; no: number; variant: string } | null = null;
  private casts = 0;

  async initialize(camera: Camera, height: (x: number, z: number) => number, budget?: ParticleBudget) {
    this.camera = camera;
    this.height = height;
    const effect = await new Promise<EffectAsset>((resolve, reject) =>
      resources.load('effects/combat-vfx', EffectAsset, (err, asset) => (err ? reject(err) : resolve(asset))),
    );
    if (!this.isValid) return;
    this.effect = effect;
    if (androidForest) {
      // JSB does not implement Path2D. These textures are rendered from CombatAtlas.ts.
      const load = (name: string) => new Promise<Texture2D>((resolve, reject) =>
        resources.load('textures/common/' + name + '/texture', Texture2D, (e, texture) => e ? reject(e) : resolve(texture)));
      [this.atlas, this.glyphs] = await Promise.all([load('combat-atlas'), load('combat-glyphs')]);
      if (!this.isValid) return;
      for (const texture of [this.atlas, this.glyphs]) {
        texture.setFilters(Texture2D.Filter.NEAREST, Texture2D.Filter.NEAREST);
        texture.setMipFilter(Texture2D.Filter.NONE);
      }
    } else {
      this.atlas = canvasTexture(buildCombatAtlasCanvas());
      this.glyphs = canvasTexture(glyphCanvas());
    }
    const batch = (capacity: number, kind: BatchKind, additive: boolean, order: number, atlas = this.atlas) => {
      const instance = new InstanceBatch(this.node, effect, atlas, capacity, kind, additive, order);
      this.batches.push(instance);
      return instance;
    };
    const pool = (capacity: number, kind: BatchKind, additive: boolean, order: number) =>
      new Particles(batch(Math.min(capacity, budget?.limit ?? capacity), kind, additive, order), this.random, budget);
    this.p = {
      add: pool(V.add, 'sprite', true, 10),
      norm: pool(V.norm, 'sprite', false, 5),
      ground: pool(V.ground, 'ground', true, 4),
      groundN: pool(V.groundN, 'ground', false, 3),
    };
    this.beams = new Beams(batch(V.beams, 'beam', false, 11), this.random);
    this.rings = new Rings(batch(V.rings, 'ring', false, 6), this.random);
    this.numbers = new FloatText(batch(V.glyphs, 'glyph', false, 12, this.glyphs), this.random);
    this.projectiles = new ProjectileView(
      batch(V.projectiles, 'sprite', false, 8),
      batch(V.gems, 'sprite', false, 7),
      batch(V.projectiles * 4, 'sprite', false, 8),
    );
    this.recipes = new SkillEffects(this.p, this.beams, this.rings, this.random, height, (a, b, color) =>
      this.ghosts?.emit(a, b, color),
    );
  }

  setCompanionArt(texture: Texture2D, sheet: ActorSheet) {
    this.ghosts?.dispose();
    this.ghosts = new DashGhosts(this.node, this.effect, texture, sheet, this.camera, this.height);
  }

  event(event: CombatEvent) {
    if (event.kind === 'cast') {
      this.casts++;
      this.lastSkill = { kind: event.kind, no: event.skill.no, variant: event.skill.variant };
    }
    this.recipes.event(event);
  }

  hit(at: WorldPoint, damage: number, critical = false, element: string = '一般', player = false) {
    const bodyHeight = (at as WorldPoint & { height?: number }).height ?? (player ? 2.45 : 1.75);
    const color = player ? 0xff9c84 : (ELEMENT_COLOR[element as Element] ?? 0xffefce);
    const body = { x: at.x, y: at.y + bodyHeight * 0.5, z: at.z };
    this.recipes.flash(body, color, critical ? 3.1 : 1.75, 0.17);
    this.p.add.spawn({
      ...body,
      shape: SHAPE.Spark,
      color: 0xfff5d6,
      life: 0.23,
      size: critical ? 2.05 : 1.12,
      endSize: 0.25,
      spin: 1,
    });
    this.numbers.number({ ...body, y: at.y + bodyHeight + 0.2 }, damage, critical, player);
  }

  telegraph(at: WorldPoint, radius: number, duration: number) {
    this.recipes.telegraph(at, radius, duration);
  }
  pulse(at: WorldPoint, radius: number, element = '一般') {
    this.recipes.pulse(at, radius, element);
  }
  ultimate(kind: UltimateVisual, at: WorldPoint, radius: number, duration: number, element: Element, from?: WorldPoint) {
    const color = ELEMENT_COLOR[element], ground = this.recipes.floor(at);
    if (kind === 'pulse' || kind === 'wave') {
      this.rings.spawn(ground, 1, radius, color, duration, kind === 'wave' ? RING.Ripple : RING.Jagged, .4, 1, false, kind === 'wave');
    } else if (kind === 'lightning') {
      this.beams.lightning({ ...ground, y: ground.y + 30 }, ground, color, .55, 10, duration);
      this.recipes.flash(ground, color, radius, duration);
    } else if (kind === 'fissure' && from) {
      this.beams.line(this.recipes.floor(from), ground, .2, color, duration);
      this.p.groundN.spawn({ ...ground, shape: SHAPE.PixCrack, color, life: 2.6, size: 2, endSize: 2,
        rot: Math.atan2(at.z - from.z, at.x - from.x) });
    } else {
      this.telegraph(ground, radius, duration);
      this.p.add.spawn({ ...ground, y: ground.y + 18, vy: -18 / duration, shape: kind === 'star' ? SHAPE.PixStar : SHAPE.PixFist,
        color, life: duration, size: 1.8, endSize: 2.3 });
    }
  }
  guardian(cue: EnemyCue, skill: Skill) {
    const { kind, at, to, radius, duration, element } = cue, color = ELEMENT_COLOR[element];
    const ground = { x: at.x, y: this.height(at.x, at.z) + V.groundLift, z: at.z };
    if (kind === 'arrival' || kind === 'fury') {
      const fury = kind === 'fury';
      this.rings.spawn(ground, 0.4, fury ? 8 : 6, fury ? 0xff4940 : color, .5, RING.Jagged, .38);
      this.rings.spawn(ground, .8, fury ? 14 : 10, 0xfff3d8, .6, RING.Plain, .28);
      this.recipes.pulse(at, radius, element);
    } else if (kind === 'line-warning' && to) {
      const end = { x: to.x, y: this.height(to.x, to.z) + V.groundLift, z: to.z };
      this.beams.line(ground, end, radius, 0xfa7059, duration);
      this.telegraph(end, radius, duration);
    } else if (kind === 'shockwave') {
      this.rings.spawn(ground, radius, BOSS.wave.end, color, duration, RING.Ripple, BOSS.wave.thickness, 1, true, true);
    } else if (kind === 'pool') {
      this.p.groundN.spawn({ ...ground, shape: SHAPE.Soft, color: 0x9863ad, life: duration, size: 2*radius, endSize: 2*radius, fade: .75 });
      this.rings.spawn(ground, radius, radius, 0xc781c4, duration, RING.Runes, .35, .85, true);
    } else if (kind === 'meteor') {
      this.p.add.spawn({ ...ground, y: ground.y + BOSS.meteor.height, vy: -BOSS.meteor.height / duration,
        size: 1.4, endSize: 1.7, color, shape: SHAPE.PixRock, life: duration, glow: .8 });
    } else if (kind === 'signature' && to) {
      const visual = { '钢': 'strike', '土': 'impact', '雷': 'link', '水': 'beam', '一般': 'burst' } as const;
      this.recipes.event({ kind: visual[element], from: at, to, radius, duration, skill });
      if (element === '钢' || element === '水') this.beams.line({ ...at, y: at.y+1 }, { ...to, y: to.y+1 }, radius, color, .3);
    }
  }

  step(dt: number, projectiles: readonly VisibleShot[] = [], paused = false, extras: FxExtras = {}) {
    if (!this.recipes || paused) return;
    this.recipes.advance(dt);
    for (const key of KEYS) this.p[key].step(dt);
    this.beams.step(dt);
    this.rings.step(dt);
    this.numbers.step(dt);
    this.ghosts?.step(dt);
    if (this.stress) this.fillStress();
    this.projectiles.draw(dt, projectiles, extras);
  }

  setStress(enabled: boolean, center: WorldPoint) {
    this.stress = enabled ? { x: center.x, y: center.y, z: center.z } : null;
    this.projectiles.stressAt(this.stress, this.height, this.random);
    if (enabled) this.fillStress();
    else {
      for (const key of KEYS) {
        this.p[key].clear();
        this.p[key].step(0);
      }
      this.beams.count = 0;
      this.beams.step(0);
      this.rings.count = 0;
      this.rings.step(0);
    }
    this.projectiles.draw(0, [], {});
    return this.state();
  }

  private stressPoint(ground: boolean) {
    const angle = this.random.range(0, Math.PI * 2),
      radius = this.random.range(4, 22);
    const x = this.stress!.x + Math.cos(angle) * radius,
      z = this.stress!.z + Math.sin(angle) * radius;
    return { x, y: this.height(x, z) + (ground ? 0.15 : this.random.range(0.45, 4.7)), z };
  }

  private fillStress() {
    const colors = [0xffe790, 0xc9e4ff, 0x83dcfb, 0xbb994e, 0xf9d9ca];
    for (const key of KEYS) {
      const pool = this.p[key],
        ground = key === 'ground' || key === 'groundN';
      if (pool.count === pool.batch.capacity) continue;
      while (pool.count < pool.batch.capacity) {
        const n = pool.count,
          at = this.stressPoint(ground);
        const spawned = pool.spawn(
          {
            ...at,
            shape: ground ? (n % 2 ? SHAPE.PixCrack : SHAPE.Ring) : n % 2 ? SHAPE.Spark : SHAPE.PixWaterBall,
            color: colors[n % 5],
            endColor: colors[(n + 1) % 5],
            life: this.random.range(8, 16),
            size: this.random.range(0.16, 0.5),
            endSize: 0.23,
            rot: this.random.range(0, 6.28),
            spin: this.random.range(-1, 1),
            vx: ground ? 0 : this.random.range(-0.2, 0.2),
            vy: ground ? 0 : 0.05,
            vz: ground ? 0 : this.random.range(-0.2, 0.2),
            drag: 0.1,
            glow: 0.21,
            fade: 0.86,
          },
          this.random.range(0.1, 0.45),
        );
        if (!spawned) break;
      }
      pool.step(0);
    }
    if (this.beams.count < this.beams.batch.capacity) {
      while (this.beams.count < this.beams.batch.capacity) {
        const p = this.stressPoint(false),
          q = { x: p.x + this.random.range(-1, 1), y: p.y + this.random.range(-0.7, 0.7), z: p.z + 0.4 };
        this.beams.line(p, q, 0.09, colors[this.beams.count % 5], this.random.range(6, 15));
      }
      this.beams.step(0);
    }
    if (this.rings.count < this.rings.batch.capacity) {
      while (this.rings.count < this.rings.batch.capacity) {
        const p = this.stressPoint(true),
          n = this.rings.count;
        this.rings.spawn(
          p,
          0.22,
          this.random.range(0.45, 1.1),
          colors[n % 5],
          this.random.range(6, 15),
          n % 7,
          0.13,
          0.9,
        );
      }
      // Initially visible held or aged rings are supplied by the subsequent live simulation frame.
      this.rings.step(0);
    }
  }

  state() {
    const counts = this.p
      ? {
          add: this.p.add.count,
          norm: this.p.norm.count,
          ground: this.p.ground.count,
          groundN: this.p.groundN.count,
          beams: this.beams.count,
          rings: this.rings.count,
          projectiles: this.projectiles.shots.count,
          projectileDetails: this.projectiles.details.count,
          friendly: this.projectiles.friendly,
          hostile: this.projectiles.hostile,
          gems: this.projectiles.gems.count,
          glyphs: this.numbers.batch.count,
          ghosts: this.ghosts?.count ?? 0,
        }
      : null;
    return {
      ready: !!this.recipes,
      atlas: { width: V.cell * V.columns, height: V.cell * V.rows, shapes: SHAPES.length },
      capacity: {
        add: this.p?.add.batch.capacity ?? V.add,
        norm: this.p?.norm.batch.capacity ?? V.norm,
        ground: this.p?.ground.batch.capacity ?? V.ground,
        groundN: this.p?.groundN.batch.capacity ?? V.groundN,
        beams: V.beams,
        rings: V.rings,
        projectiles: V.projectiles,
      },
      counts,
      stress: !!this.stress,
      casts: this.casts,
      lastSkill: this.lastSkill,
    };
  }

  protected onDestroy() {
    if (this.p) for (const key of KEYS) this.p[key].clear();
    this.ghosts?.dispose();
    for (const batch of this.batches) batch.dispose();
    if (androidForest) return; // Imported textures belong to the resources bundle.
    this.atlas?.image?.destroy();
    this.atlas?.destroy();
    this.glyphs?.image?.destroy();
    this.glyphs?.destroy();
  }
}
