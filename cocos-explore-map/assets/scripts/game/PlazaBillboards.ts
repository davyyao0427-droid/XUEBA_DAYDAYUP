import { EffectAsset, isValid, Material, MeshRenderer, Node, Texture2D, utils, Vec3, Vec4 } from 'cc';
import { ACTOR } from '../core/Constants';
import { PLAZA } from '../core/PlazaState';

// Identical atlases go into a single dynamic mesh. The shader faces each quad to
// the current camera using the forest's lean and nudge, with independent alpha.
const maxQuads = PLAZA.capacity * 2;

export class PlazaBillboards {
  private readonly positions = new Float32Array(maxQuads * 12);
  private readonly corners = new Float32Array(maxQuads * 12);
  private readonly uvs = new Float32Array(maxQuads * 8);
  private readonly indices = new Uint16Array(maxQuads * 6);
  private readonly material = new Material();
  private readonly mesh;
  private readonly node: Node;
  private count = 0;

  constructor(parent: Node, name: string, effect: EffectAsset, kind: 'atlas' | 'silhouette' | 'shadow', texture?: Texture2D) {
    this.node = new Node(name);
    this.node.active = false;
    parent.addChild(this.node);
    for (let i = 0; i < maxQuads; i++) {
      const v = i * 4;
      this.indices.set([v, v+1, v+2, v+2, v+1, v+3], i * 6);
    }
    this.material.initialize({ effectAsset: effect, defines: { PLAZA_SHADOW: kind === 'shadow', PLAZA_SILHOUETTE: kind === 'silhouette' } });
    // The shadow variant does not consume the sprite constants.
    if (kind !== 'shadow') this.material.setProperty('spriteParams', new Vec4(ACTOR.lean, ACTOR.cameraNudge, ACTOR.alphaCutoff, 0));
    if (texture) this.material.setProperty('atlasMap', texture);
    const limit = PLAZA.halfSizeCm / 100 + 5;
    this.mesh = utils.MeshUtils.createDynamicMesh(0, {
      positions: this.positions, normals: this.corners, uvs: this.uvs, indices16: this.indices,
      minPos: new Vec3(-limit, -1, -limit), maxPos: new Vec3(limit, 6, limit),
    }, undefined, { maxSubMeshes: 1, maxSubMeshVertices: maxQuads*4, maxSubMeshIndices: maxQuads*6 });
    const renderer = this.node.addComponent(MeshRenderer);
    renderer.mesh = this.mesh;
    renderer.setSharedMaterial(this.material, 0);
  }

  add(x: number, y: number, z: number, alpha: number, left: number, right: number, bottom: number, top: number,
    u0 = 0, u1 = 1, v0 = 0, v1 = 1) {
    for (let k = 0; k < 4; k++) {
      const v = this.count * 4 + k, i = v * 3;
      this.positions[i] = x; this.positions[i+1] = y; this.positions[i+2] = z;
      this.corners[i] = k % 2 ? right : left;
      this.corners[i+1] = k < 2 ? bottom : top;
      this.corners[i+2] = alpha;
      this.uvs[v*2] = k % 2 ? u1 : u0; this.uvs[v*2+1] = k < 2 ? v1 : v0;
    }
    this.count++;
  }

  flush() {
    const count = this.count;
    this.count = 0;
    this.node.active = count > 0;
    if (count) this.mesh.updateSubMesh(0, {
      positions: this.positions.subarray(0,count*12), normals: this.corners.subarray(0,count*12),
      uvs: this.uvs.subarray(0,count*8), indices16: this.indices.subarray(0,count*6),
    });
  }

  dispose() {
    if (isValid(this.node, true)) this.node.destroy();
    this.mesh.destroy();
    this.material.destroy();
  }
}
