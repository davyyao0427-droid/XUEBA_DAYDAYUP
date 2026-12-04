import { _decorator, Component, Material, Mesh, MeshRenderer, primitives, utils } from 'cc';

const { ccclass } = _decorator;

// Runtime-created meshes and materials belong to the scene. Textures and effects
// are imported assets shared by the renderers and remain owned by Cocos.
@ccclass('ForestMeshView')
export class ForestMeshView extends Component {
  private mesh: Mesh | null = null;
  protected material: Material | null = null;

  draw(geometry: primitives.IGeometry, material: Material) {
    this.material = material;
    this.mesh = utils.MeshUtils.createMesh(geometry, this.mesh ?? undefined, { calculateBounds: true });
    const renderer = this.getComponent(MeshRenderer) ?? this.node.addComponent(MeshRenderer);
    renderer.mesh = this.mesh;
    renderer.setSharedMaterial(material, 0);
  }

  protected onDestroy() {
    this.mesh?.destroy();
    this.material?.destroy();
  }
}
