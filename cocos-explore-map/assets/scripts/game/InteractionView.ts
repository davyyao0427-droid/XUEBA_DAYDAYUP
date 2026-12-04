import {
  _decorator,
  Camera,
  Color,
  Component,
  EffectAsset,
  instantiate,
  Material,
  Mesh,
  MeshRenderer,
  Node,
  Prefab,
  primitives,
  Texture2D,
  utils,
  Vec4,
} from 'cc';
import { SITES } from '../core/Constants';
import type { Site, Kind } from '../core/Interactables';
import type { Effect } from '../core/InteractionRun';
import type { ActorSheet } from '../core/ActorAnimation';
import type { Collision } from '../core/Collision';
import type { mobileQuality } from './ForestQuality';
import { ActorBillboard } from './ActorBillboard';

const { ccclass } = _decorator;
export const siteModels: Partial<Record<Kind, string>> = {
  altar: 'altar',
  greed: 'greed',
  cursed: 'cursed',
  challenge: 'challenge',
  cage: 'cage',
  rock: 'goldrock',
  boss: 'boss',
  shroom: 'bounceshroom',
  portal: 'portal',
};
type Part = {
  root: Node;
  lid?: Node;
  cap?: Node;
  captive?: ActorBillboard;
  opened?: number;
  consumed?: number;
  gone?: boolean;
};
type Spark = {
  node: Node;
  age: number;
  life: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  chip: boolean;
};
export type BerryAtlas = {
  w: number;
  h: number;
  sprites: { berry: { x: number; y: number; w: number; h: number } };
};
export type ChestKind = 'chest' | 'freechest' | 'cursedchest';
export type ChestSlots = Record<ChestKind, { prefab: string; lid: string; colors: string[] }>;

const box = primitives.box();
function chestGeometry(colors: string[], lid: boolean): primitives.IGeometry {
  const positions: number[] = [],
    shades: number[] = [],
    indices: number[] = [];
  function plank(x: number, y: number, z: number, w: number, h: number, d: number, hex: string) {
    const first = positions.length / 3,
      c = new Color(hex);
    for (let i = 0; i < box.positions.length; i += 3) {
      positions.push(x + box.positions[i] * w, y + box.positions[i + 1] * h, z + box.positions[i + 2] * d);
      const n = box.normals!,
        shade = 0.82 + Math.max(0, n[i + 1]) * 0.18 + n[i] * 0.07 + n[i + 2] * 0.04;
      shades.push((shade * c.r) / 255, (shade * c.g) / 255, (shade * c.b) / 255, 1);
    }
    for (const i of box.indices!) indices.push(first + i);
  }
  if (lid) {
    plank(0, 0.12, 0.58, 1.98, 0.25, 1.22, colors[1]);
    plank(0, 0.28, 0.58, 1.84, 0.13, 0.97, colors[1]);
    for (const x of [-0.68, 0.68]) plank(x, 0.24, 0.58, 0.13, 0.26, 1.23, colors[2]);
    plank(0, 0.05, 1.21, 0.25, 0.22, 0.08, colors[2]);
  } else {
    plank(0, 0.12, 0, 1.88, 0.18, 1.12, colors[0]);
    for (const y of [0.23, 0.48, 0.73]) {
      for (const z of [-0.53, 0.53]) plank(0, y, z, 1.92, 0.24, 0.12, colors[1]);
      for (const x of [-0.9, 0.9]) plank(x, y, 0, 0.12, 0.24, 1.08, colors[1]);
    }
    for (const y of [0.09, 0.86]) {
      for (const z of [-0.55, 0.55]) plank(0, y, z, 2, 0.1, 0.12, colors[2]);
      for (const x of [-0.94, 0.94]) plank(x, y, 0, 0.12, 0.1, 1.08, colors[2]);
    }
    for (const x of [-0.68, 0.68]) {
      for (const z of [-0.58, 0.58]) plank(x, 0.47, z, 0.105, 0.8, 0.05, colors[2]);
    }
    plank(0, 0.56, 0.606, 0.23, 0.4, 0.06, colors[0]);
  }
  return { positions, colors: shades, indices };
}

function starGeometry(): primitives.IGeometry {
  const positions = [0, 0, 0.16, 0, 0, -0.16],
    indices: number[] = [];
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4,
      r = i % 2 ? 0.24 : 1;
    positions.push(Math.cos(angle) * r, Math.sin(angle) * r, 0);
    const a = i + 2,
      b = ((i + 1) % 8) + 2;
    indices.push(0, a, b, 1, b, a);
  }
  return { positions, indices };
}

@ccclass('InteractionView')
export class InteractionView extends Component {
  private parts = new Map<number, Part>();
  private prefabs: Record<string, Prefab> = {};
  private slots!: ChestSlots;
  private meshes = new Map<string, Mesh>();
  private mats = new Map<string, Material>();
  private berry!: Material;
  private camera!: Camera;
  private quality?: ReturnType<typeof mobileQuality>;
  private sparks: Spark[] = [];
  private pool: Node[] = [];

  init(
    prefabs: Record<string, Prefab>,
    atlas: BerryAtlas,
    texture: Texture2D,
    effect: EffectAsset,
    camera: Camera,
    slots: ChestSlots,
    quality?: ReturnType<typeof mobileQuality>,
  ) {
    this.quality = quality;
    this.prefabs = prefabs;
    this.camera = camera;
    this.slots = slots;
    const { x, y, w, h } = atlas.sprites.berry;
    this.berry = new Material();
    this.berry.initialize({ effectAsset: effect });
    this.berry.setProperty('atlasMap', texture);
    this.berry.setProperty('frameRect', new Vec4(x / atlas.w, y / atlas.h, w / atlas.w, h / atlas.h));
    this.berry.setProperty('spriteParams', new Vec4(0, 0, 0.5, 0));
    const half = (3.6 * w) / h / 2;
    this.mesh('berry', () => ({
      positions: [-half, 0, 0, half, 0, 0, -half, 3.6, 0, half, 3.6, 0],
      uvs: [0, 1, 1, 1, 0, 0, 1, 0],
      indices: [0, 1, 2, 2, 1, 3],
    }));
  }
  private mesh(key: string, create: () => primitives.IGeometry) {
    if (!this.meshes.has(key))
      this.meshes.set(key, utils.MeshUtils.createMesh(create(), undefined, { calculateBounds: true }));
    return this.meshes.get(key)!;
  }
  private material(hex: string) {
    if (this.mats.has(hex)) return this.mats.get(hex)!;
    const m = new Material();
    m.initialize({ effectName: 'builtin-unlit', defines: { USE_VERTEX_COLOR: hex === 'wood' } });
    if (hex !== 'wood') m.setProperty('mainColor', new Color(hex));
    this.mats.set(hex, m);
    return m;
  }
  private draw(parent: Node, name: string, mesh: Mesh, mat: Material) {
    const n = new Node(name);
    parent.addChild(n);
    const r = n.addComponent(MeshRenderer);
    r.mesh = mesh;
    r.setSharedMaterial(mat, 0);
    return n;
  }
  private add(site: Site): Part {
    const root = new Node(site.kind + '-' + site.id);
    this.node.addChild(root);
    root.setPosition(site.x, site.y, site.z);
    const part: Part = { root };
    const kind = site.kind;
    if (kind === 'chest' || kind === 'freechest' || kind === 'cursedchest') {
      root.setRotationFromEuler(0, (Math.atan2(-site.x, -site.z) * 180) / Math.PI, 0);
      const slot = this.slots[kind];
      if (slot.prefab) {
        const model = instantiate(this.prefabs[kind]);
        root.addChild(model);
        const lid = model.getChildByPath(slot.lid);
        if (!lid) throw new Error('宝箱模型缺少箱盖节点 ' + slot.lid);
        part.lid = lid;
      } else {
        this.draw(
          root,
          'Box',
          this.mesh(kind, () => chestGeometry(slot.colors, false)),
          this.material('wood'),
        );
        const lid = this.draw(
          root,
          'Lid',
          this.mesh(kind + '-lid', () => chestGeometry(slot.colors, true)),
          this.material('wood'),
        );
        lid.setPosition(0, 0.9, -0.58);
        part.lid = lid;
      }
    } else if (kind === 'berry') {
      this.draw(root, 'Berry', this.meshes.get('berry')!, this.berry);
    } else if (kind === 'pickup') {
      this.draw(
        root,
        'Drop',
        this.mesh('drop', () => primitives.sphere(0.32, { segments: 6 })),
        this.material('#e3bf68'),
      ).setPosition(0, 0.6, 0);
    } else {
      const model = instantiate(this.prefabs[siteModels[kind]!]);
      root.addChild(model);
      if (kind === 'shroom' && site.landing) {
        root.setRotationFromEuler(
          0,
          (Math.atan2(site.landing.x - site.x, site.landing.z - site.z) * 180) / Math.PI,
          0,
        );
        part.cap = model.getChildByName('Cap') ?? model.getChildByPath('bounceshroom/Cap') ?? undefined;
      }
      if (kind === 'altar') {
        if (site.tier > 0)
          for (const r of model.getComponentsInChildren(MeshRenderer)) {
            r.sharedMaterials.forEach((source, index) => {
              if (!source) return;
              const key = source.uuid + '-' + site.tier;
              let tint = this.mats.get(key);
              if (!tint) {
                tint = new Material();
                tint.copy(source);
                const accent = new Color(SITES.tierColors[site.tier]);
                tint.setProperty(
                  'mainColor',
                  Color.lerp(new Color(), Color.WHITE, accent, site.tier === 3 ? 0.65 : 0.32),
                );
                this.mats.set(key, tint);
              }
              r.setSharedMaterial(tint, index);
            });
          }
        // The imported rune textures are original. Tint the circle and tablet light for each native tier.
        const ring = this.draw(
          root,
          'AltarCircle',
          this.mesh('circle', () => primitives.torus(1, 0.012, { radialSegments: 5, tubularSegments: 64 })),
          this.material(SITES.tierColors[site.tier]),
        );
        ring.setScale(site.r, 1, site.r);
        ring.setPosition(0, 0.1, 0);
        const light = this.draw(
          root,
          'TierLight',
          this.mesh('altar-light', () => primitives.sphere(0.27, { segments: 8 })),
          this.material(SITES.tierColors[site.tier]),
        );
        light.setPosition(0, 3.2, 0);
      }
    }
    this.parts.set(site.id, part);
    return part;
  }
  addCaptive(site: Site, sheet: ActorSheet, texture: Texture2D, effect: EffectAsset, world: Collision) {
    const part = this.parts.get(site.id) ?? this.add(site);
    const node = new Node('Captive-' + site.species);
    part.root.addChild(node);
    part.captive = node.addComponent(ActorBillboard);
    part.captive.build({ ...sheet, metresPerPixel: sheet.metresPerPixel * 0.55 }, texture, effect, world, 0.32, this.quality?.shadow);
  }
  play(site: Site, type: Effect) {
    const part = this.parts.get(site.id) ?? this.add(site);
    if (type === 'notice') return;
    if (type === 'open') part.opened = 0;
    if (['smash', 'heal', 'release', 'pickup'].includes(type)) part.consumed = 0;
    const chip = type === 'smash',
      n = type === 'open' ? 24 : chip ? 14 : 16;
    const palette = chip
      ? ['#e6b34f', '#98713e']
      : type === 'heal'
        ? ['#89e49a', '#e3ffa5']
        : type === 'bounce'
          ? ['#e79c68', '#ffdfa0']
          : ['#ffe692', '#fff8e1'];
    for (let i = 0; i < n; i++) {
      if (this.quality && !this.quality.particles.reserve()) break;
      let node = this.pool.pop();
      if (!node) {
        node = new Node('Burst');
        this.node.addChild(node);
        node.addComponent(MeshRenderer);
      }
      node.active = true;
      const r = node.getComponent(MeshRenderer)!;
      r.mesh = chip ? this.mesh('chip', () => primitives.box()) : this.mesh('star', starGeometry);
      r.setSharedMaterial(this.material(palette[i % 2]), 0);
      node.setPosition(site.x, site.y + (type === 'bounce' ? 1.9 : 1), site.z);
      const angle = (i / n) * Math.PI * 2,
        speed = (type === 'open' ? 4 : 2) + (i % 5) * 0.65,
        size = (chip ? 0.28 : type === 'open' ? 0.34 : 0.18) + (i % 3) * 0.055;
      node.setScale(size, size, size);
      this.sparks.push({
        node,
        age: 0,
        life: chip ? 0.8 : 0.65,
        vx: Math.cos(angle) * speed,
        vy: 1.8 + (i % 6),
        vz: Math.sin(angle) * speed,
        size,
        chip,
      });
    }
  }
  tick(dt: number, sites: readonly Site[], x: number, z: number) {
    for (const site of sites) {
      const p = this.parts.get(site.id) ?? this.add(site);
      if (p.opened !== undefined) {
        p.opened += dt;
        p.lid!.setRotationFromEuler(-109 * Math.min(1, p.opened / 0.22), 0, 0);
        if (p.opened > 1.25) {
          const s = Math.max(0, 1 - (p.opened - 1.25) / 0.3);
          p.root.setScale(s, s, s);
          if (!s) {
            p.gone = true;
            p.opened = undefined;
          }
        }
      } else if (p.consumed !== undefined) {
        p.consumed += dt;
        const size = Math.max(0, 1 - p.consumed / 0.48);
        p.root.setScale(size, size, size);
        if (!size) {
          p.gone = true;
          p.consumed = undefined;
        }
      } else if (site.kind === 'shroom' && p.cap) {
        const y = 0.45 + 0.55 * Math.max(0, 1 - site.cooldown / 2);
        p.cap.setScale(1, y, 1);
      }
      p.root.active = !p.gone && (site.x - x) ** 2 + (site.z - z) ** 2 < 110 ** 2;
      if (p.captive && p.root.active) {
        const elapsed = p.consumed ?? 0;
        p.captive.pose(
          dt,
          {
            x: site.x + elapsed * 2,
            y: site.y + 0.2 + elapsed * 2,
            z: site.z,
            fx: 0,
            fz: 1,
            speed: 0,
            shadowY: site.y,
          },
          0,
        );
      }
    }
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.age += dt;
      if (s.age >= s.life) {
        s.node.active = false;
        this.quality?.particles.release();
        this.pool.push(s.node);
        this.sparks.splice(i, 1);
        continue;
      }
      const p = s.node.position;
      s.node.setPosition(p.x + s.vx * dt, p.y + s.vy * dt, p.z + s.vz * dt);
      s.vy -= 12 * dt;
      if (!s.chip) s.node.setWorldRotation(this.camera.node.worldRotation);
      const size = s.size * (1 - s.age / s.life);
      s.node.setScale(size, size, size);
    }
  }
  protected onDestroy() {
    this.quality?.particles.release(this.sparks.length);
    this.meshes.forEach((m) => m.destroy());
    this.mats.forEach((m) => m.destroy());
    this.berry?.destroy();
  }
}
