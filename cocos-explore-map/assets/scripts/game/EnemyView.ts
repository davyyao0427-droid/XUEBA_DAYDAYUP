import {
  _decorator,
  Color,
  Component,
  EffectAsset,
  isValid,
  Material,
  MeshRenderer,
  Node,
  Texture2D,
  utils,
  Vec3,
  Vec4,
} from 'cc';
import type { ActorSheet } from '../core/ActorAnimation';
import { ACTOR, ENEMIES, TERRAIN } from '../core/Constants';
import { dirRow } from '../core/Direction';
import type { Enemy } from '../core/EnemyWorld';

const { ccclass } = _decorator;
export type CreatureArt = { sheet: ActorSheet; texture: Texture2D };
const perPage = 128;
type Page = ReturnType<typeof makePage>;
type Species = { art: CreatureArt; material: Material; pages: Page[]; count: number };

// One draw per occupied page of an atlas. The vertex shader orients every quad
// using the current camera while keeping each creature's frame, tint and flash.
function makePage(parent: Node, material: Material) {
  const node = new Node('WildSprites');
  parent.addChild(node);
  const positions = new Float32Array(perPage * 12),
    normals = new Float32Array(perPage * 12);
  const uvs = new Float32Array(perPage * 8),
    colors = new Float32Array(perPage * 16);
  const indices16 = new Uint16Array(perPage * 6);
  for (let i = 0; i < perPage; i++) {
    const v = i * 4;
    indices16.set([v, v + 1, v + 2, v + 2, v + 1, v + 3], i * 6);
  }
  const bounds = {
    minPos: new Vec3(-TERRAIN.gridHalfSize, -50, -TERRAIN.gridHalfSize),
    maxPos: new Vec3(TERRAIN.gridHalfSize, 100, TERRAIN.gridHalfSize),
  };
  const mesh = utils.MeshUtils.createDynamicMesh(
    0,
    { positions, normals, uvs, colors, indices16, ...bounds },
    undefined,
    { maxSubMeshes: 1, maxSubMeshVertices: perPage * 4, maxSubMeshIndices: perPage * 6 },
  );
  const renderer = node.addComponent(MeshRenderer);
  renderer.mesh = mesh;
  renderer.setSharedMaterial(material, 0);
  return { node, mesh, positions, normals, uvs, colors, indices16 };
}

function upload(page: Page, count: number) {
  page.node.active = count > 0;
  if (!count) return;
  page.mesh.updateSubMesh(0, {
    positions: page.positions.subarray(0, count * 12),
    normals: page.normals.subarray(0, count * 12),
    uvs: page.uvs.subarray(0, count * 8),
    colors: page.colors.subarray(0, count * 16),
    indices16: page.indices16.subarray(0, count * 6),
  });
}

@ccclass('EnemyView')
export class EnemyView extends Component {
  private species = new Map<number, Species>();
  private pending = new Map<number, Promise<void>>();
  private colors = new Map<string, Color>();
  private effect!: EffectAsset;
  private loadArt!: (no: number) => Promise<CreatureArt>;
  private clock = 0;
  drawn = 0;

  init(effect: EffectAsset, loadArt: (no: number) => Promise<CreatureArt>) {
    this.effect = effect;
    this.loadArt = loadArt;
  }

  prepare(no: number) {
    if (this.species.has(no)) return Promise.resolve();
    const pending = this.pending.get(no);
    if (pending) return pending;
    const request = this.loadArt(no)
      .then((art) => {
        if (!isValid(this, true)) return;
        art.texture.setFilters(Texture2D.Filter.NEAREST, Texture2D.Filter.NEAREST);
        art.texture.setMipFilter(Texture2D.Filter.NONE);
        const material = new Material();
        material.initialize({ effectAsset: this.effect });
        material.setProperty('atlasMap', art.texture);
        material.setProperty('spriteParams', new Vec4(ACTOR.lean, ACTOR.cameraNudge, ACTOR.alphaCutoff, 0));
        const page = makePage(this.node, material);
        page.node.active = false;
        this.species.set(no, { art, material, pages: [page], count: 0 });
      })
      .finally(() => this.pending.delete(no));
    this.pending.set(no, request);
    return request;
  }

  draw(dt: number, enemies: readonly Enemy[], yaw: number) {
    this.clock += dt;
    this.drawn = 0;
    this.species.forEach((group) => {
      group.count = 0;
    });
    for (const enemy of enemies) {
      const group = this.species.get(enemy.no);
      if (!group) {
        if (!this.pending.has(enemy.no)) void this.prepare(enemy.no);
        continue;
      }
      const pageIndex = Math.floor(group.count / perPage);
      if (!group.pages[pageIndex]) group.pages.push(makePage(this.node, group.material));
      this.write(group.pages[pageIndex], group.count % perPage, group.art, enemy, yaw);
      group.count++;
      this.drawn++;
    }
    this.species.forEach((group) =>
      group.pages.forEach((page, i) =>
        upload(page, Math.max(0, Math.min(perPage, group.count - i * perPage))),
      ),
    );
  }

  private write(page: Page, index: number, art: CreatureArt, e: Enemy, yaw: number) {
    const { sheet, texture } = art;
    const row = sheet.rows[dirRow(e.faceX, e.faceZ, yaw)];
    const moving = e.vx * e.vx + e.vz * e.vz > 0.01 && e.alive && e.stun <= 0;
    const frames = e.attackTime > 0 ? row.attack! : moving ? row.walk : row.idle;
    const duration = frames[frames.length - 1].endMs;
    const elapsed =
      e.attackTime > 0
        ? Math.max(0, 1 - e.attackTime / ENEMIES.shotPose) * duration
        : (this.clock * 1000 + e.id * 103) % duration;
    let f = 0;
    while (f < frames.length - 1 && elapsed >= frames[f].endMs) f++;
    const [tx, ty, w, h] = frames[f].rect;
    const u0 = tx / texture.width,
      u1 = (tx + w) / texture.width;
    const v0 = ty / texture.height,
      v1 = (ty + h) / texture.height;
    const scale = sheet.metresPerPixel * e.scale;
    const deathScale = e.alive ? 1 : Math.max(0.03, e.dying / ENEMIES.deathTime);
    const sx = scale * (1 + e.squash * 0.2),
      sy = scale * (1 - e.squash * 0.2) * deathScale;
    const left = -sheet.anchor[0] * sx,
      right = (w - sheet.anchor[0]) * sx;
    const bottom = (sheet.anchor[1] - h) * sy,
      top = sheet.anchor[1] * sy;
    const tint = e.tint ?? (e.shield > 0 ? '#80cfff' : e.elite ? '#ffce72' : '');
    let color = this.colors.get(tint);
    if (!color) {
      color = new Color(tint || '#ffffff');
      this.colors.set(tint, color);
    }
    for (let k = 0; k < 4; k++) {
      const vertex = index * 4 + k,
        j = vertex * 3;
      page.positions[j] = e.x;
      page.positions[j + 1] = e.y;
      page.positions[j + 2] = e.z;
      page.normals[j] = k % 2 ? right : left;
      page.normals[j + 1] = k < 2 ? bottom : top;
      page.normals[j + 2] = e.flash;
      page.uvs[vertex * 2] = k % 2 ? u1 : u0;
      page.uvs[vertex * 2 + 1] = k < 2 ? v1 : v0;
      page.colors[vertex * 4] = color.r / 255;
      page.colors[vertex * 4 + 1] = color.g / 255;
      page.colors[vertex * 4 + 2] = color.b / 255;
      page.colors[vertex * 4 + 3] = e.tint ? 0.72 : tint ? 0.38 : 0;
    }
  }

  protected onDestroy() {
    this.species.forEach((group) => {
      for (const page of group.pages) page.mesh.destroy();
      group.material.destroy();
    });
  }
}
