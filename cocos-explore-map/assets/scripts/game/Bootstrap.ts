import { _decorator, Camera, Component, Director, director, EffectAsset, game, isValid, Layers, Node, profiler, rendering } from 'cc';
import { BuiltinPipelineSettings } from 'db://internal/default_renderpipeline/builtin-pipeline-settings';
import { androidForest, forestLaunch, forestStartupFailed } from '../net/AndroidForest';
import { gameEntry, type ForestLaunch } from '../net/ForestBridge';
import { EXPLORE_MODE } from '../net/LoadoutClient';
import { InputState } from './InputState';
import type { PlazaLimit } from './PlazaDialog';
import { PlazaFlow } from './PlazaFlow';
import { PlazaWorld } from './PlazaWorld';
import { ForestWorld } from './ForestWorld';
import { mobileQuality } from './ForestQuality';

type EntryContext = {
  params?: ForestLaunch;
  preview: URLSearchParams | null;
  tier: ForestLaunch['deviceTier'];
  camera: Camera;
};

const { ccclass, property } = _decorator;

@ccclass('Bootstrap')
export class Bootstrap extends Component {
  @property(EffectAsset) terrainEffect: EffectAsset | null = null;
  @property(EffectAsset) waterEffect: EffectAsset | null = null;
  @property(EffectAsset) propsEffect: EffectAsset | null = null;
  @property(EffectAsset) actorEffect: EffectAsset | null = null;
  private bootError?: HTMLElement;

  protected async start() {
    try {
      game.frameRate = 30;
      profiler.hideStats();
      const params = forestLaunch();
      const preview = EXPLORE_MODE === 'mock' ? new URLSearchParams(location.search) : null;
      const entry = gameEntry(params?.entry ?? preview?.get('entry'));
      const tier = params?.deviceTier ?? (preview?.get('tier') === 'low' ? 'low' :
        preview?.get('tier') === 'medium' ? 'medium' : androidForest ? 'low' : 'high');
      const camera = this.node.scene.getComponentInChildren(Camera)!;
      camera.visibility &= ~Layers.Enum.UI_2D;
      if (entry === 'plaza') await this.openPlaza(params, preview, tier, camera, undefined, true);
      else {
        if (androidForest) this.applyQuality(camera, tier);
        await this.openForest({ params, preview, tier, camera });
      }
    } catch (error) {
      this.failed(error);
    }
  }

  private failed(error: unknown) {
    if (!isValid(this, true)) return;
    const message = error instanceof Error ? error.message : String(error);
    console.error('游戏启动失败', error);
    if (androidForest) { forestStartupFailed(); return; }
    const alert = document.createElement('div');
    alert.setAttribute('role', 'alert');
    alert.style.cssText = 'position:fixed;inset:0;display:grid;place-content:center;background:#17271e;color:white;padding:3rem;font:16px/1.6 sans-serif';
    alert.textContent = message;
    document.body.appendChild(alert);
    this.bootError = alert;
  }

  // Defer the replacement until Cocos has destroyed the previous renderers, camera controller and input.
  private replace(root: Node, open: () => Promise<unknown>) {
    if (!isValid(root, true)) return;
    root.active = false;
    root.destroy();
    director.once(Director.EVENT_AFTER_DRAW, () => {
      if (isValid(this, true)) void open().catch(error => this.failed(error));
    });
  }

  private async openForest(context: EntryContext, fromPlaza = false, matched = false) {
    const { params, preview, tier, camera } = context;
    const { root, controls } = this.createRoot('ForestRoot');
    const navigation = {
      replay: () => this.replace(root, () => this.openForest(context, fromPlaza)),
      plaza: (reason?: PlazaLimit) => this.replace(root, () => this.openPlaza(params, preview, tier, camera, reason)),
    };
    await root.addComponent(ForestWorld).open(params, controls, this, navigation, fromPlaza, matched);
  }

  private applyQuality(camera: Camera, tier: ForestLaunch['deviceTier']) {
    const settings = camera.node.getComponent(BuiltinPipelineSettings) ?? camera.node.addComponent(BuiltinPipelineSettings);
    settings.shadingScale = mobileQuality(tier).scale;
    settings.shadingScaleEnable = settings.shadingScale !== 1;
    rendering.forceResizeAllWindows();
  }

  private createRoot(name: 'ForestRoot' | 'PlazaRoot') {
    const root = new Node(name);
    root.active = false;
    this.node.addChild(root);
    const controls = root.addComponent(InputState);
    controls.moveOnly = name === 'PlazaRoot';
    root.active = true;
    return { root, controls };
  }

  async openPlaza(params: ForestLaunch | undefined, preview: URLSearchParams | null,
    tier: ForestLaunch['deviceTier'], camera: Camera, matchDenied?: PlazaLimit, fromPreparation = false) {
    this.applyQuality(camera, tier);
    const { root, controls } = this.createRoot('PlazaRoot');
    try {
      const world = root.addComponent(PlazaWorld);
      world.open(controls, camera);
      await root.addComponent(PlazaFlow).open(world, controls, camera, params, preview, tier, matched => {
        this.replace(root, () => this.openForest({ params, preview, tier, camera }, true, matched));
      }, matchDenied, fromPreparation);
      return root;
    } catch (error) {
      root.destroy();
      throw error;
    }
  }

  protected onDestroy() { this.bootError?.remove(); }
}
