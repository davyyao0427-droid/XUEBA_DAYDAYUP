import { ImageAsset, Texture2D } from 'cc';
import { COMBAT_VFX } from '../core/Constants';
import { ATLAS_PIXELS } from './AtlasPixels';

// Slot numbers preserve the reference UV layout. The forest markers replace all
// external item/species icon slots. Unpainted slots in the source carry extra FX.
export const SHAPES = [
  'Soft',
  'Star',
  'Spark',
  'Ring',
  'Leaf',
  'Flame',
  'Bubble',
  'Flake',
  'Bolt',
  'Rock',
  'Heart',
  'Skull',
  'Note',
  'Swirl',
  'Square',
  'Drop',
  'Claw',
  'Fang',
  'Fist',
  'Crescent',
  'Cross',
  'Eye',
  'Moon',
  'Sound',
  'Feather',
  'Twinkle',
  'Crack',
  'Tongue',
  'Spore',
  'Shard',
  'Palm',
  'Wisp',
  'Gem',
  'PixFlame',
  'PixPuff',
  'PixBone',
  'PixHorn',
  'PixFinger',
  'PixDragonFire',
  'PixSlash',
  'PixBolt',
  'PixRock',
  'PixDrop',
  'PixFist',
  'PixClaw',
  'PixWave',
  'PixCrack',
  'PixSpike',
  'PixSpore',
  'PixBubble',
  'PixSleepZ',
  'PixSnow',
  'PixCoin',
  'PixCoinMid',
  'PixCoinEdge',
  'PixKey',
  'ForestSeed',
  'IronLoop',
  'MistVial',
  'HoneyDrop',
  'CopperShard',
  'CopperCluster',
  'StormCrystal',
  'PixRoot',
  'PixLeaf',
  'PixFeather',
  'PixStinger',
  'PixStar',
  'PixMoon',
  'PixWeb',
  'PixButterfly',
  'PixFang',
  'PixToxic',
  'PixSludge',
  'PixHeart',
  'PixTornado',
  'PixEye',
  'PixSand',
  'PixSparkle',
  'PixPetal',
  'PixShroom',
  'PixSpoon',
  'PixNote',
  'PixSpiral',
  'PixTentacle',
  'PixGem',
  'PixLeek',
  'PixMagnet',
  'PixShell',
  'Dust',
  'Splinter',
  'Trail',
  'Vapor',
  'Grain',
  'PixPincer',
  'PixEggSmall',
  'Pebbles',
  'Gust',
  'Plume',
  'Silt',
  'Fiber',
  'Flint',
  'PixEggLarge',
  'PixStarCore',
  'PixInk',
  'Cinder',
  'Pollen',
  'FoamCrown',
  'Current',
  'Impact',
  'PixPane',
  'PixCube',
  'PixLips',
  'PixFish',
  'Splashes',
  'FrostShard',
  'ShockLines',
  'Chips',
  'PixSeaShell',
  'PixIceFeather',
  'PixScythe',
  'PixAmber',
  'RippleMark',
  'DropletPair',
  'Clay',
  'DustFan',
  'PixWaterBall',
  'PixFoam',
  'PixPuddle',
  'PixWaterSwirl',
  'PixWaterArc',
  'PixSplash',
  'PixWaterBlob',
  'BladeMark',
  'WindMark',
  'AlloyMark',
  'StormMark',
  'TrailMark',
  'PixEgg',
] as const;
export type ShapeName = (typeof SHAPES)[number];
export const SHAPE = Object.fromEntries(SHAPES.map((name, index) => [name, index])) as Record<ShapeName, number>;

const paths: Record<string, string> = {
  Leaf: 'M-17 22 Q-27 -8 20 -27 Q29 6 -17 22Z',
  Flame: 'M0 -30 Q6 -12 17 -5 Q30 15 11 25 Q-17 37 -22 10 Q-19 2 -13 -9 Q-12 0 -6 -1Z',
  Bolt: 'M6 -30 L-12 4 L0 4 L-6 30 L14 -6 L2 -6Z',
  Rock: 'M-20 -10 L-4 -24 L20 -14 L24 10 L4 24 L-22 14Z',
  Heart: 'M0 24 C-36 0 -23 -32 0 -13 C24 -32 36 0 0 24Z',
  Skull:
    'M-16 13 C-36 -16 -14 -30 2 -27 C29 -28 33 2 16 13 L13 25 H-12Z M-15 -7 A6 7 0 1 0 -3 -7 A6 7 0 1 0 -15 -7 M3 -7 A6 7 0 1 0 15 -7 A6 7 0 1 0 3 -7',
  Note: 'M2 -24 H22 V-16 H8 V13 C8 29 -20 32 -20 16 C-19 8 -9 5 2 8Z',
  Drop: 'M0 -28 Q30 10 9 24 Q-3 30 -13 19 Q-24 7 0 -28Z',
  Claw: 'M-27 -24 Q-4 -4 -20 26 Q-14 0 -27 -24Z M-10 -28 Q12 -5 -5 27 Q1 -1 -10 -28Z M7 -29 Q31 -3 11 27 Q19 -3 7 -29Z',
  Fang: 'M-24 -26 H-8 L-15 -2Z M8 -26 H24 L14 -2Z M-22 24 H-7 L-13 3Z M7 24 H23 L14 2Z',
  Fist: 'M-23 -9 Q-20 -20 -12 -13 Q-8 -26 -1 -15 Q6 -27 12 -13 Q21 -20 23 -8 V8 L15 23 H-9 L-26 8Z',
  Crescent: 'M-16 -24 Q32 -17 21 12 Q12 30 -14 26 Q6 17 6 1 Q4 -13 -16 -24Z',
  Cross: 'M-27 -21 L0 -5 L27 -21 L5 0 L27 21 L0 5 L-27 21 L-5 0Z',
  Eye: 'M-29 0 Q0 -27 29 0 Q0 27 -29 0Z M-8 0 A8 8 0 1 0 8 0 A8 8 0 1 0 -8 0 M-4 0 A4 4 0 1 0 4 0 A4 4 0 1 0 -4 0',
  Moon: 'M10 -26 A27 27 0 1 0 25 12 Q-9 19 1 -12Z',
  Feather: 'M-6 21 C-27 7 -7 -21 22 -28 Q24 -3 5 12 L13 -2 L1 15 L-15 29 L-18 26Z',
  Tongue: 'M-15 -20 Q19 -28 24 -8 Q30 11 8 25 Q-6 32 -10 20 Q8 14 3 1 Q-1 -7 -20 -9Z',
  Spore: 'M-28 5 Q-19 -28 4 -24 Q25 -23 29 2 Q9 11 -28 5Z M-4 6 H6 L11 23 H-12Z',
  Shard: 'M0 -29 L14 2 L5 29 L-16 10Z',
  Palm: 'M-14 6 L-23 -7 Q-23 -14 -16 -11 L-9 -1 L-14 -20 Q-12 -28 -7 -20 L-2 -6 L-3 -25 Q0 -31 5 -24 L7 -5 L11 -21 Q17 -27 19 -17 L14 -2 L21 -12 Q27 -13 26 -6 L17 17 Q10 28 -5 23Z',
  Wisp: 'M4 -29 Q1 -15 12 -9 Q30 4 17 20 Q-2 38 -21 18 Q-27 3 -13 -11 Q-14 7 -2 0Z',
  Gem: 'M0 -29 L19 -14 L19 12 L0 29 L-19 12 L-19 -14Z',
  PixCoin: 'M-19 -21 L2 -27 L21 -16 L26 3 L17 22 L-5 27 L-22 15 L-26 -3Z M-8 -1 L0 -13 L9 -1 L0 12Z',
  PixCoinMid: 'M-9 -25 Q19 -28 15 3 Q17 26 -6 26 Q-22 23 -16 -6Z M-4 -14 L4 -15 L7 11 L-2 14Z',
  PixCoinEdge: 'M-6 -25 L2 -29 L8 -23 L8 23 L2 29 L-5 23Z',
  PixKey:
    'M-25 -14 A13 13 0 1 0 -1 -8 L24 12 L22 20 L15 15 L10 21 L4 16 L8 10 L-7 -2Z M-18 -15 A5 5 0 1 0 -8 -15 A5 5 0 1 0 -18 -15',
  ForestSeed: 'M-13 19 Q-24 -4 1 -8 Q9 -24 24 -25 Q21 -10 9 -7 Q25 18 3 25Z',
  IronLoop: 'M-27 -6 L-13 -20 L13 -20 L26 -6 L13 18 L-12 18Z M-13 -4 L-7 6 L9 6 L14 -4 L8 -8 L-6 -8Z',
  MistVial: 'M-8 -26 H8 V-15 L19 -1 V20 L14 25 H-14 L-20 20 V-1 L-8 -15Z',
  HoneyDrop: 'M2 -26 Q8 -5 24 3 L20 18 L3 27 L-18 19 L-23 4Z',
  CopperShard: 'M-26 14 L-9 -13 L17 -25 L24 0 L6 22 L-14 24Z',
  CopperCluster: 'M-25 19 L-22 -10 L-9 -2 L-4 -25 L7 -15 L13 1 L21 -13 L27 -3 L18 20Z',
  StormCrystal: 'M0 -29 L22 -10 L12 18 L-3 28 L-20 6 L-15 -14Z M5 -20 L-5 2 L2 2 L-4 16 L10 -5 H3Z',
  PixLeek: 'M-17 26 L-22 22 L-7 -4 L-2 -24 L5 -17 L13 -27 L13 -17 L22 -23 L14 -4 L2 2Z',
  PixMagnet: 'M-21 -19 H-8 V2 Q0 18 8 2 V-19 H21 V8 Q0 39 -21 8Z',
  PixShell: 'M-25 8 Q-19 -17 -3 -24 Q17 -29 24 -8 Q30 15 12 21 L-14 21Z M-13 10 L0 -12 L-5 12Z',
  Dust: 'M-27 13 Q-31 3 -18 1 Q-24 -12 -9 -12 Q-1 -27 12 -15 Q22 -17 24 -4 Q35 5 21 15 Q-4 23 -27 13Z',
  Splinter: 'M-27 -14 L8 -4 L28 14 L-7 5Z M-17 5 L-1 9 L9 20 L-9 13Z',
  Trail: 'M-29 9 Q-9 -8 30 -15 Q10 2 -29 12Z',
  Vapor: 'M-22 23 Q15 12 -10 1 Q-28 -13 12 -27 Q-11 -9 5 0 Q26 15 -22 23Z',
  Grain: 'M-21 -9 L-14 -19 L-6 -11 L-11 -1Z M3 3 L15 -4 L22 7 L6 15Z M-19 14 L-9 13 L-14 22Z',
  PixPincer: 'M-21 -24 Q-15 -17 -5 -3 L-3 -19 L13 -27 Q30 -4 13 9 L8 24 L-6 21 L-2 8 Q-26 7 -21 -24Z',
  PixEggSmall: 'M-17 14 Q-22 -1 -8 -21 Q1 -32 12 -17 Q33 18 11 24 Q-8 30 -17 14Z',
  Pebbles: 'M-29 6 L-17 -2 L-4 6 L-8 16 L-23 16Z M-3 -12 L10 -22 L21 -12 L15 -4 H2Z M12 15 L24 10 L29 16 L20 22Z',
  Gust: 'M-29 0 Q-5 -19 24 -12 Q2 -9 -8 0Z M-18 13 Q2 0 27 -1 Q7 6 2 13Z',
  Plume: 'M-13 27 Q-21 11 -8 -1 Q-17 -11 -9 -21 Q-3 -27 14 -25 Q4 -17 14 -8 Q24 2 8 10 L0 26Z',
  Silt: 'M-27 -4 L-11 -11 L14 -9 L26 0 L18 12 L-2 15 L-22 6Z',
  Fiber: 'M-25 24 Q-13 -6 24 -25 Q2 -7 -19 26Z M-13 19 Q3 -7 26 -9 Q6 -1 -13 22Z',
  Flint: 'M-24 6 L-10 -23 L10 -21 L5 -3 L24 -2 L11 18 L-13 24Z',
  PixEggLarge: 'M-22 6 Q-14 -25 -1 -27 Q15 -25 22 7 Q26 29 -1 28 Q-25 28 -22 6Z',
  PixStarCore: 'M0 -28 L7 -9 L27 -8 L13 5 L18 25 L0 14 L-18 25 L-13 5 L-27 -8 L-7 -9Z M0 -8 L9 1 L0 9 L-9 1Z',
  PixInk:
    'M-25 -15 L-10 -9 L-7 -25 L1 -14 L13 -20 L16 -8 L28 -3 L16 6 L23 17 L4 12 L-7 25 L-10 11 L-24 16 L-18 1Z',
  Cinder: 'M-18 19 Q-12 4 -15 -4 L2 -25 L3 -13 L16 -20 Q24 8 7 19Z',
  Pollen: 'M-19 -17 L-11 -23 L-5 -15 L-12 -8Z M8 -1 L18 -8 L25 1 L18 10Z M-13 13 L-4 7 L2 16 L-7 23Z',
  FoamCrown: 'M-28 13 L-23 -7 L-14 1 L-5 -18 L3 0 L12 -12 L16 1 L25 -1 L22 16Z',
  Current: 'M-28 6 Q-13 -13 3 -6 Q16 -1 27 -14 Q14 8 0 2 Q-14 -2 -28 12Z',
  Impact: 'M-26 -16 L-6 -7 L1 -28 L5 -8 L24 -18 L13 -1 L29 6 L9 8 L11 27 L-2 11 L-20 22 L-11 5 L-29 2 L-12 -2Z',
  PixPane: 'M-25 -18 L23 -23 L26 20 L-24 24Z M-16 -10 L-13 10 L-7 9 L-9 -11Z',
  PixCube: 'M0 -27 L24 -14 V14 L0 27 L-24 14 V-14Z M-17 -12 L0 -2 L16 -12 L0 -7Z',
  PixLips: 'M-26 1 Q-10 -17 -1 -9 Q5 -21 26 -1 Q8 20 -10 15Z M-17 0 Q-1 7 18 -2 Q1 2 -17 0Z',
  PixFish: 'M-25 -6 L-10 -1 Q2 -22 20 -11 L27 -1 Q18 12 3 12 Q-6 12 -12 6 L-25 14Z',
  Splashes: 'M-25 15 Q-20 -2 -8 2 Q-7 13 -25 15Z M-3 -9 Q-4 -22 4 -27 Q15 -20 4 -9Z M8 8 Q19 -4 27 4 Q21 12 8 8Z',
  FrostShard: 'M-15 23 L-6 -16 L9 -28 L13 -10 L0 18Z M8 15 L20 -5 L24 2 L16 18Z',
  ShockLines: 'M-27 -13 L-5 -6 L-23 -7Z M-29 1 L-6 1 L-27 5Z M-22 17 L-5 7 L-17 18Z M7 -1 L23 -12 L16 -1 L27 8Z',
  Chips: 'M-25 -5 L-10 -19 L-9 -3Z M3 -14 L17 -20 L14 -5Z M-6 6 L7 1 L4 15Z M11 17 L25 5 L23 23Z',
  PixSeaShell: 'M-26 8 Q-15 -18 4 -23 Q22 -21 25 -3 Q27 16 9 17 L-5 26Z M-13 6 L0 -10 L-6 8Z',
  PixIceFeather: 'M-25 26 L-13 4 L-15 -4 L-5 -6 L-4 -16 L7 -15 L20 -28 L20 -6 L10 2 L16 4 L-2 15Z',
  PixScythe: 'M-22 24 L-5 -6 Q5 -23 27 -26 Q9 -13 5 -2 L-15 26Z',
  PixAmber: 'M-22 -7 L-6 -24 L13 -19 L25 -1 L13 18 L-7 26 L-24 12Z M-2 -9 L7 -4 L-1 6 L-8 4Z',
  RippleMark: 'M-27 1 Q0 -18 27 1 Q0 23 -27 1Z M-18 1 Q0 12 18 1 Q0 -9 -18 1Z',
  DropletPair: 'M-9 -25 Q-5 -9 2 -2 Q4 10 -9 11 Q-22 9 -17 -4Z M12 2 Q16 11 22 15 Q24 23 13 25 Q5 24 6 18Z',
  Clay: 'M-24 11 Q-24 -4 -9 -13 Q2 -22 14 -12 Q26 -11 25 8 Q19 20 4 18 L-10 23Z',
  DustFan: 'M-24 22 L-28 -3 L-18 8 L-16 -16 L-4 4 L4 -25 L8 4 L24 -14 L17 9 L28 4 L19 21Z',
  PixPuddle: 'M-28 3 Q-19 -12 -6 -10 Q0 -21 10 -10 Q23 -12 28 1 Q27 15 9 16 Q-15 22 -28 3Z',
  PixWaterArc: 'M-26 19 Q-16 -27 17 -25 L26 -18 Q-10 -16 -26 19Z',
  PixSplash:
    'M-26 21 Q-18 11 -22 -5 Q-14 -11 -9 6 Q-6 -8 -4 -25 Q4 -25 5 -2 Q13 -18 19 -17 Q24 -12 15 5 Q24 0 28 6 Q16 16 19 23Z',
  PixWaterBlob: 'M-24 11 Q-29 -9 -14 -13 Q-7 -28 4 -19 Q20 -21 22 -7 Q31 1 24 15 Q17 27 6 18 Q-12 27 -24 11Z',
  BladeMark: 'M-27 11 L-7 -6 L0 -3 L18 -25 L25 -23 L14 -5 L4 5 L7 11 L-13 23 L-10 12Z',
  WindMark: 'M-28 17 Q-14 -5 1 -7 L-1 -16 L25 -23 L12 -5 L14 -1 Q-6 1 -28 17Z',
  AlloyMark: 'M-25 -9 L-12 -22 H14 L26 -8 L18 16 L1 25 L-18 14Z M-10 -5 L0 10 L12 -5Z',
  StormMark: 'M-22 -7 L3 -26 L-1 -9 L22 -15 L7 3 L15 4 L-15 25 L-7 8 L-23 13Z',
  TrailMark: 'M-27 16 L-11 -2 L-2 1 L9 -19 L19 -17 L11 3 L21 5 L0 22 L-2 14 L-16 22Z',
  PixEgg: 'M-23 11 Q-20 -9 -10 -21 Q-1 -32 8 -23 Q25 -5 23 14 Q18 27 -1 27 Q-19 27 -23 11Z',
};

function star(ctx: CanvasRenderingContext2D, points: number, outer: number, inner: number) {
  ctx.beginPath();
  for (let n = 0; n < points * 2; n++) {
    const angle = (n * Math.PI) / points - Math.PI / 2;
    const radius = n % 2 ? inner : outer;
    ctx.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius);
  }
  ctx.closePath();
  ctx.fill();
}

const coloredInk: Record<string, string> = {
  ForestSeed: '#a4e59a',
  IronLoop: '#c2dbeb',
  MistVial: '#a3e6d9',
  HoneyDrop: '#f7c665',
  CopperShard: '#efa473',
  CopperCluster: '#eab48a',
  StormCrystal: '#adbbf9',
  PixFish: '#8dbcbc',
  PixEgg: '#bbddd2',
  PixWaterArc: '#80cfff',
  PixSplash: '#8ddaff',
  PixWaterBlob: '#70bfff',
  PixPuddle: '#78ceff',
  PixWaterSwirl: '#96dfff',
  PixCoin: '#ffcc66',
  PixCoinMid: '#e7b164',
  PixCoinEdge: '#c49956',
  PixKey: '#eace83',
};

function drawSymbol(ctx: CanvasRenderingContext2D, name: ShapeName, index: number) {
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  if (name === 'Soft') {
    const light = ctx.createRadialGradient(0, 0, 0, 0, 0, 30);
    light.addColorStop(0, '#fff');
    light.addColorStop(0.4, 'rgba(255,255,255,.6)');
    light.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = light;
    ctx.fillRect(-32, -32, 64, 64);
  } else if (name === 'Spark') {
    ctx.fill(new Path2D('M0 -30 L5 0 L0 30 L-5 0Z M-30 0 L0 -4 L30 0 L0 4Z'));
  } else if (name === 'Star' || name === 'Twinkle') {
    star(ctx, name === 'Star' ? 5 : 4, 30, name === 'Star' ? 11 : 4);
  } else if (name === 'Ring' || name === 'Bubble') {
    ctx.lineWidth = name === 'Ring' ? 6 : 4;
    ctx.beginPath();
    ctx.arc(0, 0, name === 'Ring' ? 26 : 22, 0, Math.PI * 2);
    ctx.stroke();
    if (name === 'Bubble') {
      ctx.beginPath();
      ctx.arc(-8, -8, 6, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (name === 'Flake') {
    for (let i = 0; i < 3; i++) {
      ctx.rotate(Math.PI / 3);
      ctx.beginPath();
      ctx.moveTo(-26, 0);
      ctx.lineTo(26, 0);
      ctx.stroke();
    }
  } else if (name === 'Swirl' || name === 'PixSpiral' || name === 'PixWaterSwirl') {
    ctx.strokeStyle = coloredInk[name] ?? '#fff';
    ctx.lineWidth = name === 'PixWaterSwirl' ? 7 : 5;
    ctx.beginPath();
    for (let i = 0; i < 64; i++) {
      const angle = i * (name === 'PixSpiral' ? 0.24 : 0.18),
        radius = i * 0.42;
      ctx.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius * (name === 'PixWaterSwirl' ? 0.63 : 1));
    }
    ctx.stroke();
  } else if (name === 'Crack') {
    ctx.lineJoin = 'round';
    ctx.stroke(new Path2D('M-28 4 L-12 -4 L-2 8 L12 -6 L28 2 M-2 8 L2 26 M-12 -4 L-16 -24 M12 -6 L18 -26'));
  } else if (name === 'Sound') {
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.lineWidth = 6 - i;
      ctx.arc(-21, 0, 12 + i * 12, -0.8, 0.8);
      ctx.stroke();
    }
  } else if (name === 'Square') {
    ctx.fillRect(-18, -18, 36, 36);
  } else {
    if (!paths[name]) throw new Error('Missing combat atlas cell ' + index + ' ' + name);
    const path = new Path2D(paths[name]);
    if (index < 32) {
      ctx.fill(path, 'evenodd');
      return;
    }
    const shade = ctx.createLinearGradient(-17, -22, 18, 23);
    shade.addColorStop(0, '#fff');
    shade.addColorStop(0.33, coloredInk[name] ?? '#edf2f1');
    shade.addColorStop(0.35, coloredInk[name] ?? '#aabcbf');
    shade.addColorStop(0.72, coloredInk[name] ?? '#d9e0db');
    shade.addColorStop(0.74, '#90a4af');
    shade.addColorStop(1, '#607984');
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#314052';
    ctx.stroke(path);
    ctx.fillStyle = shade;
    ctx.fill(path, 'evenodd');
  }
}

export function buildCombatAtlasCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = COMBAT_VFX.columns * COMBAT_VFX.cell;
  canvas.height = COMBAT_VFX.rows * COMBAT_VFX.cell;
  const ctx = canvas.getContext('2d')!;
  const stamp = document.createElement('canvas');
  stamp.width = stamp.height = 16;
  const low = stamp.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  SHAPES.forEach((name, index) => {
    const x = (index % COMBAT_VFX.columns) * COMBAT_VFX.cell,
      y = Math.floor(index / COMBAT_VFX.columns) * COMBAT_VFX.cell;
    const mask = ATLAS_PIXELS[index];
    if (mask) {
      const step = COMBAT_VFX.cell / mask.rows.length;
      mask.rows.forEach((row, iy) =>
        Array.from(row).forEach((symbol, ix) => {
          if (!mask.palette[symbol]) return;
          ctx.fillStyle = mask.palette[symbol];
          ctx.fillRect(x + ix * step, y + iy * step, step, step);
        }),
      );
    } else if (index < 33) {
      ctx.save();
      ctx.translate(x + 32, y + 32);
      drawSymbol(ctx, name, index);
      ctx.restore();
    } else {
      low.clearRect(0, 0, 16, 16);
      low.save();
      low.translate(8, 8);
      low.scale(0.25, 0.25);
      drawSymbol(low, name, index);
      low.restore();
      ctx.drawImage(stamp, x, y, 64, 64);
    }
  });
  return canvas;
}

export const GLYPHS = '0123456789!+-';
export function glyphCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = 64 * GLYPHS.length;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 54px system-ui,sans-serif';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 7;
  ctx.strokeStyle = '#261c2c';
  ctx.fillStyle = '#fff';
  Array.from(GLYPHS).forEach((char, i) => {
    ctx.strokeText(char, i * 64 + 32, 33);
    ctx.fillText(char, i * 64 + 32, 33);
  });
  return canvas;
}

export function canvasTexture(canvas: HTMLCanvasElement) {
  const texture = new Texture2D();
  texture.image = new ImageAsset(canvas);
  texture.setFilters(Texture2D.Filter.NEAREST, Texture2D.Filter.NEAREST);
  texture.setMipFilter(Texture2D.Filter.NONE);
  texture.setWrapMode(Texture2D.WrapMode.CLAMP_TO_EDGE, Texture2D.WrapMode.CLAMP_TO_EDGE);
  return texture;
}
