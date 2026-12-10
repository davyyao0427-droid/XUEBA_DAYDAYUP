import { androidForest, forestLaunch } from '../net/AndroidForest';
import { _decorator, Camera, Canvas, Component, Layers, native, Node, screen, SpriteFrame, Texture2D, UITransform, view } from 'cc';
import { readSettings, type ExploreSettings } from '../core/ExploreSettings';
import type { ForestNavigation } from './FunForest';
import type { AudioBus } from './AudioBus';
import { element } from './ForestUI';
import { forestViewport } from './ForestViewport';
import { InputState } from './InputState';
import { HUD } from './HUD';
import { Minimap } from './Minimap';
import { Modals, type ModalActions } from './Modals';

const { ccclass } = _decorator;
const storageKey = 'explore.forest.settings.v1';
export type InterfaceSetup = {
  freshSettings?: boolean;
  plazaPreview?: ForestNavigation;
  quit?: () => void;
  words: Record<string, string>; trainerName: string; companionName: string;
  portrait: Texture2D; attribute: Texture2D; camera: Camera; audio: AudioBus;
};

@ccclass('InteractionUI')
export class InteractionUI extends Component {
  hud!: HUD;
  modals!: Modals;
  minimap?: Minimap;
  settings!: ExploreSettings;
  private setup!: InterfaceSetup;
  private root!: Node;
  private frames: SpriteFrame[] = [];
  private controls?: InputState;
  private density = 1;
  private area = { left: 0, top: 0, right: 0, bottom: 0 };
  private pixelsWide = 0;
  private pixelsHigh = 0;
  private width = 0;
  private height = 0;

  // The public panel is also used by the offline acceptance runner to click real Cocos controls.
  get overlay() { return this.modals?.overlay; }
  get companionName() { return this.setup.companionName; }

  init(actions: Omit<ModalActions, 'change'> & { bag(): void }, setup: InterfaceSetup) {
    this.setup = setup;
    this.node.layer = Layers.Enum.UI_2D;
    const canvas = this.node.addComponent(Canvas);
    const cn = new Node('InteractionCamera');
    cn.layer = Layers.Enum.UI_2D;
    this.node.addChild(cn);
    const camera = cn.addComponent(Camera);
    camera.projection = Camera.ProjectionType.ORTHO;
    camera.clearFlags = Camera.ClearFlag.DEPTH_ONLY;
    camera.visibility = Layers.Enum.UI_2D;
    camera.priority = 100;
    camera.near = .1;
    camera.far = 2000;
    canvas.cameraComponent = camera;
    this.root = element(this.node, 'Interface', 0, 0, 960, 640);
    const touchControls = androidForest ? null : document.getElementById('forest-touch');
    const touchLayout = androidForest || (!!touchControls && !touchControls.hidden);
    if (androidForest) {
      const launch = forestLaunch();
      if (launch) {
        this.area = launch.safeArea;
        this.density = launch.displayDensity ?? 1;
      } else {
        this.density = native.reflection.callStaticMethod('cn/xueba/forest/ForestDisplay', 'density', '()F');
      }
      this.controls = this.node.parent!.getComponent(InputState)!;
      this.controls.attachNativeTouch(this.root, camera, setup.words);
    }
    this.hud = new HUD(this.root, setup.words, actions.bag, !touchLayout, androidForest);
    this.setIdentity(setup);
    this.modals = new Modals(this.root, camera, { ...actions, change: patch => this.change(patch) }, setup.words, touchLayout, androidForest,
      setup.quit);
    let saved: unknown;
    if (!setup.freshSettings) {
      try { saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null'); } catch {}
    }
    this.settings = readSettings(saved);
    this.apply();
    this.layout();
  }

  setIdentity(identity: Pick<InterfaceSetup, 'portrait' | 'trainerName' | 'companionName' | 'attribute'>) {
    Object.assign(this.setup, identity);
    const frames = [identity.portrait, identity.attribute].map(texture => {
      const frame = new SpriteFrame();
      frame.texture = texture;
      return frame;
    });
    this.hud.setPortrait(frames[0], identity.trainerName);
    this.hud.setElement(frames[1]);
    for (const frame of this.frames) frame.destroy();
    this.frames = frames;
  }

  async attachMinimap(options: Omit<Parameters<Minimap['init']>[0], 'words'>) {
    this.minimap = this.hud.minimapHost.addComponent(Minimap);
    await this.minimap.init({ ...options, words: this.setup.words });
    if (!this.isValid) return;
    this.minimap.setNorthUp(this.settings.mapNorthUp);
  }
  private change(patch: Partial<ExploreSettings>) {
    this.settings = readSettings({ ...this.settings, ...patch });
    this.apply();
    // In private/embedded browsers a setting can still apply to this session when storage is unavailable.
    if (!this.setup.freshSettings) {
      try { localStorage.setItem(storageKey, JSON.stringify(this.settings)); } catch {}
    }
    this.setup.audio.play('click');
  }
  private apply() {
    this.setup.camera.fov = this.settings.fov;
    const { master, music, sfx } = this.settings;
    this.setup.audio.setVolumes({ master, music, sfx });
    this.hud.minimapHost.active = this.settings.showMinimap;
    this.minimap?.setNorthUp(this.settings.mapNorthUp);
  }
  protected update() { if (this.root) this.layout(); }
  private layout() {
    const size = view.getVisibleSize();
    const pixels = screen.windowSize;
    if (size.width === this.width && size.height === this.height &&
      pixels.width === this.pixelsWide && pixels.height === this.pixelsHigh) return;
    this.pixelsWide = pixels.width; this.pixelsHigh = pixels.height;
    this.width = size.width; this.height = size.height;
    if (androidForest) {
      if (pixels.width <= 0 || pixels.height <= 0) return;
      const v = forestViewport(pixels, size, this.density, this.area);
      this.root.setScale(v.scaleX, v.scaleY, 1);
      this.root.setPosition(v.x, v.y, 0);
      this.root.getComponent(UITransform)!.setContentSize(v.width, v.height);
      this.hud.layout(v.width, v.height, v.compact);
      this.modals.layout(v.width, v.height);
      this.controls!.layoutNativeTouch(v.width, v.height, v.compact);
      return;
    }
    const factor = Math.min(size.width / 780, size.height / 510, 1.3);
    if (!(factor > 0)) return;
    this.root.setScale(factor, factor, 1);
    this.hud.layout(size.width / factor, size.height / factor);
    this.modals.layout(size.width / factor, size.height / factor);
  }
  protected onDestroy() {
    for (const frame of this.frames) frame.destroy();
  }
}
