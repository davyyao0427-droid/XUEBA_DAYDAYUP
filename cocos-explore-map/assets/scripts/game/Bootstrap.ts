import {
  _decorator, Asset, assetManager, AssetManager, Camera, Color, Component, DirectionalLight, EffectAsset, FogInfo, isValid,
  JsonAsset, Layers, Node, Prefab, profiler, Quat, Rect, rendering, resources, SpriteFrame, Texture2D, Vec3,
} from 'cc';
import { BuiltinPipelineSettings } from 'db://internal/default_renderpipeline/builtin-pipeline-settings';
import { mobileQuality } from './ForestQuality';
import { applyBalance, forestLighting, type BalanceConfig } from '../core/Balance';
import { balanceMapKey, balanceMapName } from '../core/BalanceMap';
import { ACTOR, FOREST_VIEW, SITES } from '../core/Constants';
import { populate } from '../core/Interactables';
import { Inventory, type Item } from '../core/Inventory';
import { LocalQuizProvider, type Question } from '../core/QuizProvider';
import type { Selection } from '../core/Loadout';
import { FunForest } from './FunForest';
import { FunSession, type BallKind } from '../net/FunSession';
import type { FunArt } from './FunPanels';
import { androidForest, forestHost, forestLaunch, forestFirstFrame, forestStartupFailed } from '../net/AndroidForest';
import { EXPLORE_MODE, initialLoadout } from '../net/LoadoutClient';
import { Pc } from '../core/Pc';
import { resolveSkill, type VfxMapData } from '../core/VfxMap';
import { Collision } from '../core/Collision';
import { companionSheet, trainerSheet, type CompanionManifest, type TrainerManifest } from '../core/ActorAnimation';
import { FollowBrain } from '../core/FollowBrain';
import { PlayerMotor } from '../core/PlayerMotor';
import { SpawnDirector } from '../core/SpawnDirector';
import { guardianNumber } from '../core/BossBrain';
import { decodeGrid, sampleHeight, type ForestMap } from '../core/TerrainData';
import { FollowCamera } from './FollowCamera';
import { ActorBillboard } from './ActorBillboard';
import { CompanionController } from './CompanionController';
import { EnemyController } from './EnemyController';
import { BossController } from './BossController';
import { EnemyView } from './EnemyView';
import { EncounterLighting } from './EncounterLighting';
import { CombatVfxView } from '../vfx/CombatVfxView';
import { InputState } from './InputState';
import { Interactables } from './Interactables';
import { InteractionUI } from './InteractionUI';
import { AudioBus } from './AudioBus';
import { InteractionView, siteModels, type BerryAtlas, type ChestSlots } from './InteractionView';
import { PlayerController } from './PlayerController';
import { PropsView } from './PropsView';
import { TerrainView } from './TerrainView';
import { WaterView } from './WaterView';
import { MockSession } from './MockSession';

const { ccclass, property } = _decorator;

function load<T extends Asset>(path: string, type: new () => T, bundle: AssetManager.Bundle = resources): Promise<T> {
  return new Promise((resolve, reject) => bundle.load(path, type, (error, asset) =>
    error ? reject(error) : resolve(asset)));
}

function loadBundle(name: string): Promise<AssetManager.Bundle> {
  return new Promise((resolve, reject) => assetManager.loadBundle(name, (error, bundle) =>
    error ? reject(error) : resolve(bundle)));
}

// Manifest paths are relative to the selected skin or companion.
async function loadTrainer(skin: string, id: string) {
  const bundle = await loadBundle('trainers');
  const manifest = await load(skin + '/manifest', JsonAsset, bundle);
  const data = manifest.json as TrainerManifest;
  const sheet = trainerSheet(data, id);
  const actors = manifest.json!.characters as { id: string; label: string; portrait: string }[];
  const actor = actors.find(c => c.id === id)!;
  const [texture, portrait] = await Promise.all([sheet.atlas, actor.portrait].map(path =>
    load(skin + '/' + path.replace(/\.png$/, '/texture'), Texture2D, bundle)));
  return { sheet, texture, portrait, name: actor.label };
}

async function loadCompanionArt(no: number, bundle: AssetManager.Bundle) {
  const [manifest, texture] = await Promise.all([
    load(no + '/animations', JsonAsset, bundle), load(no + '/all_128/texture', Texture2D, bundle),
  ]);
  return { sheet: companionSheet(manifest.json as CompanionManifest, no), texture };
}

async function loadRoster() {
  const bundle = await loadBundle('companions');
  const [catalog, mappings] = await Promise.all([load('catalog', JsonAsset, bundle), load('vfx-map', JsonAsset, bundle)]);
  const entries = catalog.json!.companions as { no: number; name: string; attribute: string }[];
  const roster = new Map(entries.map(c => [c.no, c.name] as const));
  return { entries, roster, skillMap: mappings.json as VfxMapData, bundle };
}

async function loadFunArt(flow: FunForest, library: Awaited<ReturnType<typeof loadRoster>>, partner: number): Promise<FunArt> {
  const kinds: BallKind[] = ['normal', 'advanced', 'master'];
  const numbers = Array.from(new Set([partner, ...flow.session.encounters.map(e => e.cardNo)]));
  const [words, tokens, ballFrames, portraits] = await Promise.all([
    load('fun/strings.zh', JsonAsset), load('fun/tokens', JsonAsset),
    Promise.all(kinds.map(async kind => {
      const frame = new SpriteFrame();
      frame.texture = await load('fun/' + kind + '/texture', Texture2D);
      return [kind, frame] as const;
    })),
    Promise.all(numbers.map(async no => {
      const { sheet, texture } = await loadCompanionArt(no, library.bundle);
      const frame = new SpriteFrame();
      frame.texture = texture;
      frame.rect = new Rect(...sheet.rows[0].idle[0].rect);
      return [no, frame] as const;
    })),
  ]);
  return { partner, words: words.json as Record<string, string>, colors: tokens.json!.colors,
    portraits: new Map(portraits), balls: Object.fromEntries(ballFrames) as Record<BallKind, SpriteFrame>, roster: library.roster };
}

type BalanceLaunch = { snapshot: BalanceConfig; mapUrl?: string; comparison?: boolean };
async function loadBalance(): Promise<BalanceLaunch> {
  const query = androidForest ? null : new URLSearchParams(location.search);
  const mode = query?.get('balance');
  if (EXPLORE_MODE === 'mock' && location.pathname.startsWith('/play/') && mode &&
      (mode === 'draft' || mode === 'default' || mode === 'published')) {
    const url = new URL('/api/balance/launch/' + mode, location.origin);
    if (query?.has('revision')) url.searchParams.set('revision', query.get('revision')!);
    const response = await fetch(url.href, { mode: 'same-origin', cache: 'no-store' });
    if (!response.ok) {
      const failure = await response.json();
      throw new Error(failure.error ?? '读取试玩配置失败');
    }
    return { ...await response.json(), comparison: true };
  }
  return { snapshot: (await load('config/balance', JsonAsset)).json as BalanceConfig };
}

async function loadBalancedForest({ snapshot, mapUrl }: BalanceLaunch) {
  const key = balanceMapKey(snapshot.values);
  let map: ForestMap & { balanceMapKey?: string };
  if (mapUrl) {
    const response = await fetch(mapUrl, { mode: 'same-origin', cache: 'no-store' });
    if (!response.ok) throw new Error('未找到这套配置生成的地图');
    map = await response.json();
  } else {
    map = (await load('maps/' + balanceMapName(key), JsonAsset)).json as typeof map;
  }
  if (key !== '[]' && map.balanceMapKey !== key) throw new Error('地图参数与本局配置不一致，请重新生成地图');
  return map;
}

type AttributeIcon = { name: string; icon: string };
async function loadActors(choice: Selection, library: Awaited<ReturnType<typeof loadRoster>>, types: AttributeIcon[]) {
  const skill = resolveSkill(library.skillMap, choice.companion);
  const icon = types.find(t => t.name === skill.element)!;
  const [trainer, pet, attribute] = await Promise.all([
    loadTrainer(choice.skin, 'trainer_' + choice.trainer), loadCompanionArt(choice.companion, library.bundle),
    load(icon.icon.replace(/\.png$/, '/texture'), Texture2D),
  ]);
  return { trainer, pet, skill, identity: { trainerName: trainer.name, portrait: trainer.portrait,
    companionName: library.roster.get(choice.companion)!, attribute } };
}

async function loadSites() {
  const [models, items, bank, atlas, texture, chests] = await Promise.all([
    Promise.all(Object.values(siteModels).map(async name =>
      [name, await load('models/' + name + '/' + name, Prefab)] as const)),
    load('config/items', JsonAsset), load('quiz/local-bank', JsonAsset), load('textures/common/atlas', JsonAsset),
    load('textures/common/atlas/texture', Texture2D), load('config/chests', JsonAsset),
  ]);
  const slots = chests.json as ChestSlots, prefabs = Object.fromEntries(models);
  await Promise.all((['chest', 'freechest', 'cursedchest'] as const).map(async kind => {
    if (slots[kind].prefab) prefabs[kind] = await load(slots[kind].prefab, Prefab);
  }));
  return { models: prefabs, slots, items: items.json!.items as Item[], bank: bank.json!.questions as Question[],
    atlas: atlas.json as BerryAtlas, texture };
}

function child(parent: Node, name: string) {
  const node = new Node(name);
  parent.addChild(node);
  return node;
}

@ccclass('Bootstrap')
export class Bootstrap extends Component {
  private mock?: MockSession;
  private funFrames: SpriteFrame[] = [];
  @property(EffectAsset) terrainEffect: EffectAsset | null = null;
  @property(EffectAsset) waterEffect: EffectAsset | null = null;
  @property(EffectAsset) propsEffect: EffectAsset | null = null;
  @property(EffectAsset) actorEffect: EffectAsset | null = null;

  protected async start() {
    try { await this.startForest(); }
    catch (error) {
      if (!isValid(this, true)) return;
      const message = error instanceof Error ? error.message : String(error);
      console.error('森林启动失败', error);
      if (androidForest) { forestStartupFailed(); return; }
      const alert = document.createElement('div');
      alert.setAttribute('role', 'alert');
      alert.style.cssText = 'position:fixed;inset:0;display:grid;place-content:center;background:#17271e;color:white;padding:3rem;font:16px/1.6 sans-serif';
      alert.textContent = '森林启动失败。' + message;
      document.body.appendChild(alert);
      this.bootError = alert;
    }
  }

  private bootError?: HTMLElement;

  private async startForest() {
    profiler.hideStats();
    const params = forestLaunch(); // Consume credentials before loading bundles.
    const fun = params && forestHost ? new FunForest(new FunSession(params, forestHost.refreshSession, undefined, undefined, forestHost.reportEvent), forestHost.quitGame) : undefined;
    const opening = fun?.open();
    const quality = androidForest ? mobileQuality(params?.deviceTier ?? 'low') : undefined;
    const [library, siteAssets, enemyEffect, launch, strings, attributes, ground, cliff, path, atlas] = await Promise.all([
      loadRoster(), loadSites(), load('effects/enemy-billboard', EffectAsset),
      loadBalance(),
      load('config/strings.zh', JsonAsset), load('config/attributes', JsonAsset),
      ...['ground', 'cliff', 'path', 'atlas'].map(name => load('textures/forest/' + name + '/texture', Texture2D)),
    ] as const);
    if (!isValid(this, true)) return;
    if (!this.terrainEffect || !this.waterEffect || !this.propsEffect) throw new Error('Explore.scene is missing a forest effect');
    if (!this.actorEffect) throw new Error('Explore.scene is missing the actor effect');
    const map = await loadBalancedForest(launch);
    if (!isValid(this, true)) return;
    applyBalance(launch.snapshot, siteAssets.items, library.entries, library.skillMap);
    const audio = this.node.addComponent(AudioBus);
    const grid = decodeGrid(map.grid);
    const scene = this.node.scene;
    const camera = scene.getComponentInChildren(Camera)!;
    camera.visibility &= ~Layers.Enum.UI_2D;
    if (quality) {
      const settings = camera.node.getComponent(BuiltinPipelineSettings) ?? camera.node.addComponent(BuiltinPipelineSettings);
      settings.shadingScale = quality.scale;
      settings.shadingScaleEnable = quality.scale !== 1;
      rendering.forceResizeAllWindows();
    }
    const light = scene.getComponentInChildren(DirectionalLight)!;
    const presentation = forestLighting(map.lighting);
    const [sx, sy, sz] = presentation.sunDir;
    const sun = new Vec3(sx, sy, sz).normalize();
    // Cocos' light looks along local -Z. A vertical sun needs a separate reference up axis.
    const up = Math.abs(sun.y) > .99 ? Vec3.UNIT_Z : Vec3.UNIT_Y;
    light.node.setWorldRotation(Quat.fromViewUp(new Quat(), sun, up));
    light.color = new Color(map.lighting.sunColor);
    const haze = new Color(FOREST_VIEW.fogColor);
    scene.globals.skybox.enabled = false;
    const fog = scene.globals.fog;
    fog.type = FogInfo.FogType.LINEAR;
    fog.fogStart = presentation.fogNear;
    fog.fogEnd = presentation.fogFar;
    fog.fogColor = haze;
    fog.enabled = true;
    camera.clearFlags = Camera.ClearFlag.SOLID_COLOR;
    camera.clearColor = haze;

    const world = new Collision((x, z) => sampleHeight(grid, x, z), map.ponds, map.colliders, map.crop.walkLim);
    const sites = populate(map, grid, Array.from(library.roster.keys()));
    await opening;
    if (!isValid(this, true)) return;
    let interactions: Interactables;
    fun?.bind(sites, () => { if (interactions && isValid(interactions, true)) interactions.redraw(); });
    const types = attributes.json!.attributes as AttributeIcon[];
    const choice = await initialLoadout(library.roster);
    if (!isValid(this, true)) return;
    if (choice.warning) console.warn(choice.warning);
    const [{ trainer, pet, skill, identity }, captives, funArt] = await Promise.all([
      loadActors(choice.selection, library, types),
      Promise.all(sites.filter(s => s.kind === 'cage').map(async site =>
        ({ site, art: await loadCompanionArt(site.species!, library.bundle) }))),
      fun ? loadFunArt(fun, library, choice.selection.companion) : undefined,
    ]);
    if (!isValid(this, true)) return;
    if (funArt) this.funFrames = [...funArt.portraits.values(), ...Object.values(funArt.balls)];
    const bag = new Inventory(siteAssets.items);
    const motor = new PlayerMotor(world, map.spawn[0], map.spawn[2]);
    const player = child(this.node, 'Trainer');
    player.setPosition(motor.x, motor.y, motor.z);
    child(this.node, 'ForestTerrain').addComponent(TerrainView).build(grid, this.terrainEffect, ground, cliff, path);
    child(this.node, 'ForestWater').addComponent(WaterView).build(grid, map.ponds, this.waterEffect);
    // The exported map already contains vegetation. Honour reserve() for ground cover on the new clearings.
    const clearings = sites.map(p => ({ x: p.x, z: p.z, r: p.r + SITES.clearance }));
    for (const p of sites) {
      if (p.kind === 'challenge') clearings.push({ x: p.x + SITES.challengeOffset, z: p.z + SITES.challengeOffset,
        r: SITES.defaultRadius + SITES.clearance });
    }
    const props = map.props.filter(p => p.colliderR || p.landmark ||
      clearings.every(c => (c.x - p.x) ** 2 + (c.z - p.z) ** 2 >= c.r ** 2));
    child(this.node, 'ForestProps').addComponent(PropsView).build(props, this.propsEffect, atlas, player);

    const wild = child(this.node, 'ForestCombat');
    const enemies = wild.addComponent(EnemyView);
    enemies.init(enemyEffect, no => loadCompanionArt(no, library.bundle));
    const director = new SpawnDirector(library.entries, map.seed);
    const guardian = fun?.guard?.cardNo ?? guardianNumber(library.entries, map.seed);
    const fx = wild.addComponent(CombatVfxView);
    await Promise.all([fx.initialize(camera, world.height, quality?.particles), enemies.prepare(guardian), ...director.cards.map(card => enemies.prepare(card.no))]);
    if (!isValid(this, true)) return;
    fx.setCompanionArt(pet.texture, pet.sheet);
    // Let interaction and combat subscribe together before the first playable frame.
    const controls = this.node.addComponent(InputState);
    const follow = camera.node.addComponent(FollowCamera);
    follow.follow(player, world.height, controls);
    const trainerView = player.addComponent(ActorBillboard);
    trainerView.build(trainer.sheet, trainer.texture, this.actorEffect, world, ACTOR.trainerShadow, quality?.shadow);
    player.addComponent(PlayerController).init(motor, controls, follow, bag, audio);
    const companion = child(this.node, 'Companion');
    const petView = companion.addComponent(ActorBillboard);
    petView.build(pet.sheet, pet.texture, this.actorEffect, world, ACTOR.companionShadow, quality?.shadow);
    const follower = companion.addComponent(CompanionController);
    follower.init(new FollowBrain(world, motor, map.seed), motor, controls, follow);
    const objects = child(this.node, 'ForestInteractions');
    const view = objects.addComponent(InteractionView);
    view.init(siteAssets.models, siteAssets.atlas, siteAssets.texture, this.actorEffect, camera, siteAssets.slots, quality);
    for (const { site, art } of captives) view.addCaptive(site, art.sheet, art.texture, this.actorEffect, world);
    const ui = child(this.node, 'InteractionCanvas').addComponent(InteractionUI);
    interactions = objects.addComponent(Interactables);
    const quizSeed = launch.comparison ? map.seed : androidForest ? Math.floor(Math.random() * 0x100000000) : crypto.getRandomValues(new Uint32Array(1))[0];
    interactions.init(sites, bag, new LocalQuizProvider(siteAssets.bank, new Pc(quizSeed)),
      library.roster, map.seed, world.height, motor, controls, view, ui,
      { words: strings.json as Record<string, string>, ...identity, camera, audio, freshSettings: launch.comparison },
      fun && funArt ? { flow: fun, art: funArt, elapsed: () => director.time } : undefined);
    const battle = wild.addComponent(EnemyController);
    battle.init({ map, terrain: world, director, roster: library.entries, skill, bag, motor,
      trainer: trainerView, companion: follower, controls, camera: follow, sites: interactions, ui, audio, view: enemies, fx,
      lighting: new EncounterLighting(camera, light), guardian: fun?.guard?.cardNo, levelMultiplier: fun?.session.levelMultiplier });
    const boss = wild.addComponent(BossController);
    boss.init({ battle, controls, camera: follow, sites: interactions, ui, audio, motor, fx,
      name: library.roster.get(guardian)!, skill: resolveSkill(library.skillMap, guardian) });
    audio.setScene('field');
    await ui.attachMinimap({ map, grid, player: motor, companion: follower.brain, camera: follow,
      sites: interactions.run.sites, enemies: battle.world.enemies, chests: siteAssets.slots });
    if (!isValid(this, true)) return;
    forestFirstFrame();
    if (choice.warning) ui.hud.toast(choice.warning);
    if (EXPLORE_MODE === 'mock') {
      this.mock = new MockSession({ selection: choice.selection, roster: library.roster, controls, motor, battle, boss,
        notice: message => ui.hud.toast(message),
        prepare: async (next, previous) => {
          const art = await loadActors(next, library, types);
          return () => {
            if (next.trainer !== previous.trainer || next.skin !== previous.skin) {
              trainerView.setArt(art.trainer.sheet, art.trainer.texture);
              trainerView.pose(0, motor, follow.yaw);
            }
            if (next.companion !== previous.companion) {
              petView.setArt(art.pet.sheet, art.pet.texture);
              petView.pose(0, follower.brain, follow.yaw);
              fx.setCompanionArt(art.pet.texture, art.pet.sheet);
              battle.equip(art.skill, art.identity.companionName);
            }
            ui.setIdentity(art.identity);
          };
        },
      });
    }
  }

  protected onDestroy() {
    this.mock?.dispose();
    this.bootError?.remove();
    this.funFrames.forEach(frame => frame.destroy());
  }
}
