import {
  _decorator, Color, Component, Graphics, isValid, JsonAsset, Layers, Mask, Node,
  resources, Sprite, SpriteFrame, Texture2D, UITransform,
} from 'cc';
import { MINIMAP as M, SITES } from '../core/Constants';
import { minimapHeading, minimapOffset, minimapTerrain, type MinimapGrid } from '../core/MinimapData';
import type { Enemy } from '../core/EnemyWorld';
import type { Kind, Site } from '../core/Interactables';
import type { ForestMap } from '../core/TerrainData';
import { element, label } from './ForestUI';
import type { ChestSlots } from './InteractionView';

type XZ = { x: number; z: number };
export type MinimapSetup = {
  map: ForestMap; grid: MinimapGrid; player: XZ; companion: XZ; camera: { readonly yaw: number };
  sites: readonly Site[]; enemies: readonly Enemy[]; chests: ChestSlots;
  words: Record<string, string>;
};
type Heading = ReturnType<typeof minimapHeading>;
const { ccclass, executionOrder } = _decorator;
const ink = new Color('#1a292d'), pale = new Color('#ece9cf'), gold = new Color('#dec38a');
const siteColors: Partial<Record<Kind, string>> = {
  boss: '#ec775d', portal: '#c18af2', cursed: '#8d789f', challenge: '#ef9b60', cage: '#99aab6',
  rock: '#dca944', shroom: '#ee9260', greed: '#eecc71', berry: '#cd8494', pickup: '#b4c5e2',
};
const cardinals = [['north', 0, -1], ['east', 1, 0], ['south', 0, 1], ['west', -1, 0]] as const;

function disk(g: Graphics, x: number, y: number, r: number, color: Color) {
  g.fillColor = color;
  g.circle(x, y, r);
  g.fill();
}

function polygon(g: Graphics, points: number[][], color: Color) {
  g.fillColor = color;
  g.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) g.lineTo(points[i][0], points[i][1]);
  g.close();
  g.fill();
}

function accentFor(site: Site, chests: ChestSlots) {
  const kind = site.kind;
  if (kind === 'chest' || kind === 'freechest' || kind === 'cursedchest') return chests[kind].colors[2];
  return kind === 'altar' ? SITES.tierColors[site.tier] : siteColors[kind]!;
}

// Empty art slots share the scene's three wooden finishes and its original stone-tablet motif.
function drawSymbol(g: Graphics, site: Site, chests: ChestSlots) {
  const kind = site.kind;
  if (kind === 'chest' || kind === 'freechest' || kind === 'cursedchest') {
    const [wood, lid, binding] = chests[kind].colors.map(hex => new Color(hex));
    g.fillColor = wood; g.roundRect(-4.15, -2.9, 8.3, 5.8, .8); g.fill();
    g.fillColor = lid; g.roundRect(-3.7, .2, 7.4, 2.45, .7); g.fill();
    g.fillColor = binding; g.rect(-3, -2.45, .82, 4.9); g.rect(2.18, -2.45, .82, 4.9);
    g.rect(-.75, -.9, 1.5, 2); g.fill();
  } else if (kind === 'altar') {
    polygon(g, [[-3.8,-3.6],[3.8,-3.6],[3.1,-1.9],[2.3,-1.9],[2.3,2.5],[0,4.2],[-2.3,2.5],[-2.3,-1.9],[-3.1,-1.9]], ink);
    g.strokeColor = new Color(SITES.tierColors[site.tier]); g.lineWidth = .85;
    g.moveTo(0, 2.8); g.lineTo(0, -1.5); g.moveTo(-1.45, .7); g.lineTo(1.45, .7);
    g.moveTo(-1.25, -.95); g.lineTo(0, -.15); g.lineTo(1.25, -.95); g.stroke();
  } else if (kind === 'berry') {
    disk(g, -1.8, -.6, 2.15, new Color('#a4465f')); disk(g, 1.6, -1.15, 2.25, new Color('#c95c74'));
    polygon(g, [[-2.8,2.1],[.1,1.4],[2.7,3.8],[.1,3.65]], new Color('#3a7554'));
  } else if (kind === 'greed') {
    g.fillColor = new Color('#976722'); g.fillRect(-3.9, -2.9, 7.8, 1.8);
    polygon(g, [[0,3.7],[2.7,.5],[0,-1.7],[-2.7,.5]], new Color('#bb842c'));
    polygon(g, [[0,2.7],[1.2,.6],[0,-.2],[-1.2,.6]], new Color('#ffe48d'));
  } else {
    polygon(g, [[0,3.8],[2.9,.35],[0,-3.6],[-2.9,.35]], new Color(accentFor(site, chests)));
  }
}

function sprite(node: Node, frame: SpriteFrame) {
  const s = node.addComponent(Sprite);
  s.sizeMode = Sprite.SizeMode.CUSTOM;
  s.spriteFrame = frame;
}

function frameFor(texture: Texture2D) {
  const frame = new SpriteFrame();
  frame.packable = false;
  frame.texture = texture;
  return frame;
}

@ccclass('Minimap')
@executionOrder(90)
export class Minimap extends Component {
  private data?: MinimapSetup;
  private terrain!: Node;
  private icons!: Node;
  private blips!: Graphics;
  private arrow!: Node;
  private compass!: Node;
  private letters: Node[] = [];
  private north = false;
  private ready = false;
  private elapsed = 0;
  private tiles?: Texture2D;
  private tileFrame?: SpriteFrame;
  private art = new Map<Kind, SpriteFrame>();
  private markers = new Map<number, Node>();
  private elites: number[] = [];
  private majors: number[] = [];
  private challenges = new Set<number>();
  private scratch = { x: 0, y: 0 };
  private occupied = new Set<number>();

  async init(data: MinimapSetup) {
    this.data = data;
    this.node.layer = Layers.Enum.UI_2D;
    const bounds = this.getComponent(UITransform) ?? this.addComponent(UITransform);
    bounds.setContentSize(M.diameter, M.diameter);
    const bezel = element(this.node, 'MinimapBezel', 0, 0, M.diameter, M.diameter).addComponent(Graphics);
    disk(bezel, 0, -1.2, 74.8, ink); disk(bezel, 0, 0, 74.5, gold);
    disk(bezel, 0, 0, 73.2, new Color('#33534a')); disk(bezel, 0, 0, 71.7, new Color('#c7bf94'));
    disk(bezel, 0, 0, M.radius, new Color('#263d36'));
    const clipped = element(this.node, 'MapAperture', 0, 0, M.radius * 2, M.radius * 2);
    clipped.addComponent(Mask).type = Mask.Type.GRAPHICS_ELLIPSE;
    this.terrain = element(clipped, 'MapTerrain', 0, 0, 0, 0);
    this.buildTerrain(data);
    this.icons = element(clipped, 'SiteMarkers', 0, 0, 0, 0);
    this.blips = element(clipped, 'LiveMarkers', 0, 0, 0, 0).addComponent(Graphics);
    this.arrow = element(clipped, 'TrainerHeading', 0, 0, 14, 14);
    const arrow = this.arrow.addComponent(Graphics);
    polygon(arrow, [[0,7.4],[-5.4,-4.75],[0,-2.7],[5.4,-4.75]], ink);
    polygon(arrow, [[0,5.35],[-3.65,-3.2],[0,-1.7],[3.65,-3.2]], new Color('#fffdf0'));
    this.buildCompass();

    const slots = await new Promise<Record<Kind, string>>((resolve, reject) =>
      resources.load('config/minimap-icons', JsonAsset, (error, asset) =>
        error ? reject(error) : resolve(asset.json!.slots)));
    const paths = new Set(Object.values(slots).filter(Boolean));
    const textures = await Promise.all(Array.from(paths, path =>
      new Promise<readonly [string, Texture2D]>((resolve, reject) =>
        resources.load(path + '/texture', Texture2D, (error, value) =>
          error ? reject(error) : resolve([path, value])))));
    if (!isValid(this, true)) return;
    const frames = new Map(textures.map(([path, texture]) => [path, frameFor(texture)] as const));
    for (const [kind, path] of Object.entries(slots)) {
      if (path) this.art.set(kind as Kind, frames.get(path)!);
    }
    this.ready = true;
    this.draw();
  }

  get northUp() { return this.north; }
  setNorthUp(value: boolean) {
    if (this.north === value) return;
    this.north = value;
    if (this.ready) this.draw();
  }

  protected lateUpdate(dt: number) {
    this.elapsed += dt;
    if (!this.ready || this.elapsed < M.interval) return;
    this.elapsed %= M.interval;
    this.draw();
  }

  private buildTerrain({ map, grid }: MinimapSetup) {
    const scale = M.radius / M.range;
    const { res, origin, cell } = grid;
    const width = (res + 1) * cell * scale;
    const tiles = new Texture2D();
    tiles.reset({ width: res + 1, height: res + 1, format: Texture2D.PixelFormat.RGBA8888 });
    tiles.setFilters(Texture2D.Filter.LINEAR, Texture2D.Filter.LINEAR);
    tiles.setWrapMode(Texture2D.WrapMode.CLAMP_TO_EDGE, Texture2D.WrapMode.CLAMP_TO_EDGE);
    tiles.uploadData(minimapTerrain(grid, map.ponds, map.crop.walkLim));
    this.tiles = tiles; this.tileFrame = frameFor(tiles);
    const x = (origin[0] + res * cell / 2) * scale, y = -(origin[1] + res * cell / 2) * scale;
    sprite(element(this.terrain, 'HeightAndWater', x, y, width, width), this.tileFrame);

    const g = element(this.terrain, 'PathsAndBoundary', 0, 0, 0, 0).addComponent(Graphics);
    const limit = map.crop.walkLim * scale;
    g.strokeColor = new Color('#c8b695'); g.lineWidth = 1;
    g.rect(-limit, -limit, 2 * limit, 2 * limit); g.stroke();
    for (const path of map.routes.paths) {
      if (path.length < 2) continue;
      g.moveTo(path[0][0] * scale, -path[0][1] * scale);
      for (let i = 1; i < path.length; i++) g.lineTo(path[i][0] * scale, -path[i][1] * scale);
    }
    g.strokeColor = new Color('#dfc88f'); g.lineWidth = 1.25; g.stroke();
    for (const p of map.routes.nodes) {
      disk(g, p.x * scale, -p.z * scale, 2.1, new Color('#5f5942'));
      disk(g, p.x * scale, -p.z * scale, 1.25, new Color('#f0dba0'));
    }
  }

  private buildCompass() {
    this.compass = element(this.node, 'CompassRose', 0, 0, M.diameter, M.diameter);
    const ticks = this.compass.addComponent(Graphics);
    for (let i = 0; i < 24; i++) {
      const angle = i * Math.PI / 12, x = Math.sin(angle), y = Math.cos(angle);
      const inner = i % 3 === 0 ? 68.1 : 69.7;
      ticks.moveTo(inner * x, inner * y); ticks.lineTo(71.2 * x, 71.2 * y);
    }
    ticks.lineWidth = .9; ticks.strokeColor = pale; ticks.stroke();
    for (const [key, x, z] of cardinals) {
      const text = this.data!.words[key];
      const n = element(this.compass, 'Cardinal' + text, x * 62.6, -z * 62.6, 12, 12);
      disk(n.addComponent(Graphics), 0, 0, 5.9, new Color('#233935ee'));
      const l = label(n, text, 0, 0, 14, 8.7, key === 'north' ? '#ffa483' : '#f4f0d9');
      l.isBold = true;
      this.letters.push(n);
    }
  }

  private createMarker(site: Site) {
    const r = site.kind === 'boss' || site.kind === 'portal' ? M.majorRadius : M.markerRadius;
    const n = element(this.icons, 'MapSite-' + site.kind + '-' + site.id, 0, 0, r * 2, r * 2);
    const g = n.addComponent(Graphics), accent = new Color(accentFor(site, this.data!.chests));
    disk(g, 0, 0, r + .55, ink); disk(g, 0, 0, r, accent); disk(g, 0, 0, r - 1.15, pale);
    const art = this.art.get(site.kind);
    if (art) sprite(element(n, 'Symbol', 0, 0, r * 1.67, r * 1.67), art);
    else drawSymbol(g, site, this.data!.chests);
    this.markers.set(site.id, n);
    return n;
  }

  private draw() {
    const scale = M.radius / M.range;
    const { player, companion, camera, sites } = this.data!;
    const h = minimapHeading(camera.yaw, this.north);
    const origin = minimapOffset(-player.x, -player.z, h, scale);
    this.terrain.setPosition(origin.x, origin.y); this.terrain.angle = h.degrees;
    this.compass.angle = h.degrees;
    for (const node of this.letters) node.angle = -h.degrees;
    this.arrow.angle = h.arrowDegrees;
    this.drawEnemies(player, h);
    const ally = minimapOffset(companion.x - player.x, companion.z - player.z, h, scale);
    disk(this.blips, ally.x, ally.y, 2.7, ink);
    disk(this.blips, ally.x, ally.y, 1.85, new Color('#83f4ab'));
    const markRange2 = ((M.radius - M.markerInset) / scale) ** 2;
    for (const site of sites) {
      const dx = site.x - player.x, dz = site.z - player.z;
      const used = site.used && site.kind !== 'portal' && !this.challenges.has(site.id);
      let node = this.markers.get(site.id);
      if (used || dx * dx + dz * dz > markRange2) {
        if (node?.active) node.active = false;
        continue;
      }
      node ??= this.createMarker(site);
      if (!node.active) node.active = true;
      const p = minimapOffset(dx, dz, h, scale, this.scratch);
      node.setPosition(p.x, p.y);
    }
  }

  private drawEnemies(player: XZ, h: Heading) {
    const scale = M.radius / M.range;
    const g = this.blips, r2 = M.range ** 2, edge = M.radius - M.markerInset;
    g.clear(); this.challenges.clear(); this.occupied.clear();
    this.elites.length = this.majors.length = 0;
    for (const e of this.data!.enemies) {
      if (!e.alive || e.dying > 0) continue;
      if (e.kind === 'challenge' && e.siteId !== undefined) this.challenges.add(e.siteId);
      const major = e.boss || e.kind === 'alpha' || e.kind === 'totem' || e.kind === 'summoner';
      const dx = e.x - player.x, dz = e.z - player.z, d2 = dx * dx + dz * dz;
      if (!major && d2 > r2) continue;
      const p = minimapOffset(dx, dz, h, scale, this.scratch);
      if (major) {
        const factor = Math.min(1, edge / (Math.sqrt(d2) * scale || 1));
        this.majors.push(p.x * factor, p.y * factor);
      } else if (e.elite) this.elites.push(p.x, p.y);
      else {
        // Many enemies can cover the same minimap pixels during a horde.
        const key = Math.floor((p.x + M.radius) / 2) + 128 * Math.floor((p.y + M.radius) / 2);
        if (this.occupied.has(key)) continue;
        this.occupied.add(key); g.rect(p.x - .95, p.y - .95, 1.9, 1.9);
      }
    }
    if (this.occupied.size) { g.fillColor = new Color('#ff7479'); g.fill(); }
    for (let i = 0; i < this.elites.length; i += 2) g.circle(this.elites[i], this.elites[i + 1], 1.95);
    if (this.elites.length) { g.fillColor = new Color('#ffd16c'); g.fill(); }
    for (let i = 0; i < this.majors.length; i += 2) {
      const x = this.majors[i], y = this.majors[i + 1];
      disk(g, x, y, 4.9, ink);
      polygon(g, [[x,y+4.35],[x+4.15,y],[x,y-4.35],[x-4.15,y]], new Color('#ff9c73'));
      disk(g, x, y, 1.25, new Color('#fff3ba'));
    }
  }

  protected onDestroy() {
    for (const frame of new Set(this.art.values())) frame.destroy();
    this.tileFrame?.destroy();
    this.tiles?.destroy();
  }
}
