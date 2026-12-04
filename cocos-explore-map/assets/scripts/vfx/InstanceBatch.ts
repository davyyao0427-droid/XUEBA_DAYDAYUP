import { director, EffectAsset, gfx, Material, Node, renderer, RenderingSubMesh, Texture2D, Vec3 } from 'cc';

export interface WorldPoint {
  x: number;
  y: number;
  z: number;
}
export type BatchKind = 'sprite' | 'ground' | 'beam' | 'ring' | 'glyph' | 'ghost';

// One indexed quad and one divisor-1 stream per batch. The regular Cocos forward
// pass owns depth, camera uniforms and sorting; WebGL draws only the live prefix.
export class InstanceBatch {
  readonly data: Float32Array;
  private buffer: gfx.Buffer;
  private mesh: RenderingSubMesh;
  private model: renderer.scene.Model;
  private material: Material;
  count = 0;

  constructor(
    node: Node,
    effect: EffectAsset,
    atlas: Texture2D,
    readonly capacity: number,
    kind: BatchKind,
    additive: boolean,
    order: number,
  ) {
    const root = director.root!;
    const device = root.device;
    const memory = gfx.MemoryUsageBit.DEVICE;
    const quad = device.createBuffer(new gfx.BufferInfo(gfx.BufferUsageBit.VERTEX, memory, 32, 8));
    quad.update(new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]));
    const indices = device.createBuffer(new gfx.BufferInfo(gfx.BufferUsageBit.INDEX, memory, 12, 2));
    indices.update(new Uint16Array([0, 1, 2, 2, 1, 3]));
    this.data = new Float32Array(capacity * 12);
    this.buffer = device.createBuffer(
      new gfx.BufferInfo(
        gfx.BufferUsageBit.VERTEX | gfx.BufferUsageBit.TRANSFER_DST,
        memory | gfx.MemoryUsageBit.HOST,
        this.data.byteLength,
        48,
      ),
    );
    this.mesh = new RenderingSubMesh(
      [quad, this.buffer],
      [
        new gfx.Attribute('a_corner', gfx.Format.RG32F),
        new gfx.Attribute('a_fxOrigin', gfx.Format.RGBA32F, false, 1, true),
        new gfx.Attribute('a_fxTint', gfx.Format.RGBA32F, false, 1, true),
        new gfx.Attribute('a_fxParam', gfx.Format.RGBA32F, false, 1, true),
      ],
      gfx.PrimitiveMode.TRIANGLE_LIST,
      indices,
    );
    this.material = new Material();
    this.material.initialize({
      effectAsset: effect,
      technique: additive ? 1 : 0,
      defines: {
        FX_GROUND: kind === 'ground',
        FX_BEAM: kind === 'beam',
        FX_RING: kind === 'ring',
        FX_GLYPH: kind === 'glyph',
        FX_GHOST: kind === 'ghost',
        FX_ADD: additive,
      },
    });
    // Atlas stays reflected on the beam/ring permutations only when sampled.
    if (kind !== 'ring' && kind !== 'beam') this.material.setProperty('atlasMap', atlas);
    this.model = root.createModel(renderer.scene.Model);
    this.model.node = this.model.transform = node;
    this.model.visFlags = node.layer;
    this.model.initSubModel(0, this.mesh, this.material);
    this.model.priority = order;
    this.model.createBoundingShape(new Vec3(-130, -80, -130), new Vec3(130, 160, 130));
    this.model.updateWorldBound();
    this.model.enabled = false;
    node.scene!.renderScene!.addModel(this.model);
  }

  upload(count: number) {
    this.count = count;
    this.model.enabled = count > 0;
    if (!count) return;
    this.buffer.update(count === this.capacity ? this.data : this.data.subarray(0, count * 12));
    this.model.subModels[0].inputAssembler.instanceCount = count;
  }

  dispose() {
    this.model.scene?.removeModel(this.model);
    director.root?.destroyModel(this.model);
    this.mesh.destroy();
    this.material.destroy();
  }
}

export function tint(data: Float32Array, offset: number, color: number, alpha: number) {
  data[offset] = ((color >>> 16) & 255) / 255;
  data[offset + 1] = ((color >>> 8) & 255) / 255;
  data[offset + 2] = (color & 255) / 255;
  data[offset + 3] = alpha;
}

export function sprite(
  data: Float32Array,
  index: number,
  x: number,
  y: number,
  z: number,
  size: number,
  color: number,
  alpha: number,
  shape: number,
  rot = 0,
  glow = 0,
  offset = 0,
) {
  const i = index * 12;
  data[i] = x;
  data[i + 1] = y;
  data[i + 2] = z;
  data[i + 3] = size;
  tint(data, i + 4, color, alpha);
  data[i + 8] = shape;
  data[i + 9] = rot;
  data[i + 10] = glow;
  data[i + 11] = offset;
}
