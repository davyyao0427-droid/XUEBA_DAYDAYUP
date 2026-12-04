import type { SfxRecipe } from './Sfx';

// Preserve string discriminants and tuple shapes while allowing numerical gameplay settings.
type NumericDefaults<T> = T extends number ? number :
  T extends (...args: any[]) => unknown ? T : T extends object ? { [K in keyof T]: NumericDefaults<T[K]> } : T;
function numericDefaults<T>(defaults: T): NumericDefaults<T> {
  return defaults as NumericDefaults<T>;
}

// Approved loadout contract v1, §8. The local timeout keeps an unresponsive host playable.
export const LOADOUT = numericDefaults({ version: 1, defaultCompanion: 174, timeoutMs: 8000 } as const);

export const TERRAIN = numericDefaults({
  walkLimit: 96,       // Approved 192 m crop; native walk limit is play − 2.
  play: 98,
  gridHalfSize: 110,   // Mesh extends past the fully raised rim.
  maxShift: 30,        // Approved distance from the original spawn.
  wallStart: 94,       // Native generate(): smoothstep(play − 4, play + 10, d).
  wallEnd: 108,
  minWallLift: 18,     // Approved remap of the native seed's signed ridge noise.
  maxWallLift: 26,
  pondExtent: 1.3,     // Native waterAt(): radius × 1.3.
  jumpableHeight: 1.8, // Approved visual-height threshold for low obstacles.
  propTop: 6,          // Native placeEnv().
  landmarkTop: 8,      // Native placeLandmarks().
  maxStep: 0.9,        // Native connectPlateaus(): cardinal neighbour height delta.
  minPlateau: 70,
  rampPasses: 40,
  rampSearch: 34,      // Native connectPlateaus() endpoint search, metres.
  minRampRun: 6,
  rampSlope: 0.42,
  rampWidth: 2.25,     // Native carveRamp(): constant-width centre plus feather.
  rampFeather: 1.6,
  rampMarginCells: 6,
  rampOverhang: 0.06,
} as const);

export const CAMERA = numericDefaults({
  fov: 70, near: 0.1, far: 600,           // Native PerspectiveCamera.
  fovMin: 60, fovMax: 100,                // Native camera settings slider, in whole degrees.
  pitch: 0.45, minPitch: -0.25, maxPitch: 1.25,
  distance: 9, minDistance: 4.5, maxDistance: 26,
  dragSensitivity: 0.0024,               // Native camera update, radians per CSS pixel.
  keyboardOrbit: 1.8,                    // Q/E keyboard alternative specified by the plan (rad/s).
  horizontalRate: 18, verticalRate: 10,  // Native updateCamera(): camTarget smoothing.
  pivotHeight: 1.5, eyeOffset: 0.6, lookOffset: 0.3,
  probes: 4, clearance: 0.8, riseRate: 22, fallRate: 5, liftEpsilon: 0.002,
} as const);

// pN.toast, pN.update, pN.streakHud and g_.danger in the original in-stage HUD.
export const HUD_FEEDBACK = numericDefaults({
  toastLimit: 4, toastSeconds: 2.8,
  hpHold: .4, hpDecay: .9, hpLow: .3, hpMid: .55,
  streakWindow: 3, streakMinimum: 3, streakSteps: [10, 25, 50, 100],
  dangerScale: .5, dangerBands: [0, 1, 2, 3, 4, 5.5, 7], finalDangerSpan: 1.5,
  dangerColors: ['#36c96a', '#9bd23a', '#ffc21a', '#ff8a2a', '#ff4a4a', '#d0206a', '#6a1aa8'],
} as const);

export const FOREST_VIEW = numericDefaults({
  // Shipped seed 1234 map.lighting. These defaults may be overridden at scene startup.
  fogNear: 45, fogFar: 170, sunDirX: .45, sunDirY: .8, sunDirZ: .35,
  texelsPerMetre: 13.5,                  // Native Fl, also used on cliff faces and the path.
  fogColor: '#9ed4ff',                   // Native forest biome fog (10409215).
} as const);

export const MINIMAP = numericDefaults({
  range: 60, interval: .03,               // Native drawMinimap: 200 canvas pixels / 60 m, refresh at 30 ms.
  diameter: 152, radius: 71,              // 144 px compact CSS map plus its surrounding border, in HUD units.
  markerRadius: 5.9, majorRadius: 7.7,    // Native 19/25 px marker radii scaled to the compact dial.
  markerInset: 9.4,                       // Native 26 px inset on the 400 px minimap canvas.
} as const);

export const MOTOR = numericDefaults({
  shoveLimit: 12, shoveDecay: 9, // Native trainer shove() and update() exponential knockback.
  contactPush: 3, contactRadiusGain: 2.5, maxExtraPush: 4, heavyPush: 9,
  walk: 6, run: 9.6,                        // Approved trainer speeds in place of the native slide.
  jump: 11, gravity: 30, radius: 0.5,        // Native jumpHeight=1, e_ and recomputed player radius.
  step: 0.6, probe: 0.8, snap: 0.9,          // Native per-axis height probe and ground adhesion.
  buffer: 0.1, maxStepTime: 1 / 60,          // Approved pre-landing input window; cap each collision step.
  shallowDepth: 0.04, deepDepth: 0.55, sink: 0.5, shallowSpeed: 0.85, deepSpeed: 0.7, // Native waterAt rules.
  stuckTime: 3, stuckRatio: 0.2, retryTime: 1.5, recoveryRate: 2, // Native stuckT.
} as const);

export const FREE_SPOT = numericDefaults({                    // Native walkClear(), normal(), isFlatOpen() and freeSpot().
  exits: 8, exitLength: 4, stride: 0.5, clearance: 0.3, probeRadius: 0.8,
  from: 3, to: 18, ringStep: 1.5, spokes: 16, twist: 0.7,
  maxRise: 8, extraRadius: 0.4, flatNormalY: 0.94, waterMargin: 0.25,
} as const);

export const FOLLOW = numericDefaults({
  slot: 2.6, angle: 0.75, arrive: 0.4, gain: 3, speed: 9, sprint: 1.3,  // Native Ep, slot zero.
  warpDistance: 28, warpHeight: 10, groundRate: 12,
  idleDelay: 4, minWait: 2, maxWait: 4, roamRadius: 1.5,                // Approved idle behaviour.
  roamSpeed: 1.5, roamArrive: 0.08, maxIdleDistance: 3,
} as const);

export const ACTOR = numericDefaults({
  lean: 0.35, cameraNudge: 0.25, alphaCutoff: 0.5, // Native sprite shader and trainer manifest.
  companionMetresPerPixel: 0.042,                // Approved scale target: 54 px cat ≈ 71% of the 107 px trainer.
  trainerWalkRate: 1, companionIdleRate: 1, companionWalkRate: 1, companionAttackRate: 1, // Original manifest timings at 1×.
  trainerTicksPerSecond: 60, airFrame: 2,         // Manifest time unit; hold one walk pose in flight.
  shadowLift: 0.025, shadowFalloff: 0.45,         // Contact shadow narrows as feet leave the surface.
  trainerShadow: 0.52, companionShadow: 0.56,
} as const);

export const SITES = numericDefaults({ // Native populate, randomPoint, reserve and the Qb grouping.
  seedXor: 30634, worldInset: 12, referenceWorld: 280, educationFactor: 1.2, educationCopies: 2,
  inner: 14, outerMargin: 5, bossMin: .55, bossMax: .97, candidates: 30, probes: 300,
  boundsMargin: 6, normalProbe: .5, flat: .94, dryMargin: .25, sideProbe: 2, sideNormal: .9,
  normalPopulation: [['altar',5],['greed',1],['challenge',2],['cursed',1],['freechest',3],
    ['cursedchest',2],['cage',2],['berry',5],['chest',14],['rock',14]], // Native non-endless forest rows.
  clearance: .6, landmarkMargin: 3, same: .5, group: .65, defaultRadius: 2.6, reach: .8,
  rockRadius: 2.2, bossRadius: 4, portalRadius: 3.4, curseRadius: 3, challengeRadius: 3.2,
  altars: [6,5.5,5,4.5], tierColors: ['#2ec8e0','#5ad87a','#c070ff','#ffd23a'],
  challengeOffset: 2.5, pickupRadius: 1.15,
} as const);

export const PAD = numericDefaults({ // Native placeShrooms, shroomUpdate and stepLaunch.
  attempts: 400, inner: 25, margin: 8, spacing: 45, clear: 2, directions: 16,
  approach: 1.5, lip: .6, near: 5, far: 8, minRise: 3.5, maxRise: 7, inset: 1.2,
  radius: 1.4, footHeight: 1, cooldown: 25, duration: .85, arcHeight: 3.2, landingSpeed: -2,
} as const);

export const REWARDS = numericDefaults({ // Native forest, stage one: interact, chestCost, fx tiers and reward gates.
  startGold: 0, // Approved M05: first cage is paid for from rock proceeds.
  evasionCap: .6, attackSpeedFloor: .3, // Native Ug stat clamps.
  sipHealing: .5, flaskHealing: 1, sipProtection: 2, flaskProtection: 4, notesXp: .25,
  hp: 100, stage: 1, quizChest: 2, quizAltar: 3, offers: 3, goldOffers: 4, goldPicks: 2,
  berry: .5, rockChance: .15, rockMin: 6, rockMax: 14, chestBase: 18, rockPriceUnit: 90,
  priceGrowth: 1.22, priceLateGrowth: 1.12, priceLateStart: 12,
  cageBase: 20, cagePerStage: 10, research: 25, cageXp: .5,
  greedDifficulty: 1.2, greedBonus: 1.25, curseEnemies: 1.15, curseDifficulty: 1.1,
  chestDifficulty: 1.05, ambushBase: 4, ambushPerStage: 2, curseTint: '#9a65ff',
  challengeBase: 8, challengePerStage: 3, altarWaves: [0,0,4,6],
  chestRareBase: .4, chestRareCap: .8, rare: 2,
  priceStep: 35, priceDivisor: 30, priceBands: [[10,10,300],[20,20,550],[30,30,1200],[40,30,2400],[50,30,4500]],
  xpBase: 8, xpPerLevel: 5.5, xpPower: 1.8, // Native d_().
  rarityWeights: [70,24,5,.9,.12], rarityLevelGates: [[3,10],[8,18],[14,26]], // Native _y().
  chestLuck: 10, luckLevelDivisor: 8, blessingScale: [1,1.2,1.45,1.75,2.1],
  rarityColors: ['#b8d0dc','#5ad87a','#4aa8ff','#c070ff','#ffc83a'],
} as const);

export const BLESSINGS = numericDefaults([ // Native Ey(), before rarity scaling.
  ['damage','锋芒','总伤害',.12,true], ['attackSpeed','迅击','攻击速度',.1,true],
  ['maxHp','长青','最大生命',20,false], ['moveSpeed','轻步','移动速度',.08,true],
  ['critChance','锐眼','暴击率',.06,false], ['area','远声','作用范围',.12,true],
  ['xpGain','求知','经验收益',.15,true], ['regen','新芽','每秒恢复',.8,false],
  ['armor','坚壳','护甲',8,false], ['luck','拾穗','幸运',15,false],
  ['duration','余响','持续时间',.2,true], ['statusChance','共鸣','状态命中',.2,true],
] as const);

export const XP_ORBS = numericDefaults({ // Native pickups.spawnMerged / update; range from the base player stats.
  capacity: 2500, mergeAfter: 500, mergeRadius: 4, mergeSamples: 48,
  lift: 0.6, groundClearance: 0.45, launchMin: 4, launchMax: 7, driftMin: 1, driftMax: 3.5,
  gravity: 20, drag: 3, bounce: 0.3, restSpeed: 1, restHorizontalSq: 0.04,
  pickupRange: 6, targetLift: 0.7, magnetDelay: 0.35, collectRange: 0.9,
  magnetSpeed: 16, magnetGain: 6, velocityResponse: 9,
} as const);

// Attacking rows and defending columns follow 钢、土、雷、水、一般 in the original chart.
export const DAMAGE_TABLE = numericDefaults([
  [.5, 1, .5, .5, 1], [2, 1, 2, 1, 1], [1, 0, .5, 2, 1], [1, 2, 1, .5, 1], [.5, 1, 1, 1, 1],
] as const);

export const COMBAT = numericDefaults({
  // Native strike(), Hg(), hurt() and Kg(). Elite, alpha and boss share a single equipment multiplier.
  stab: 1.25, critChance: .05, critDamage: 1.75, armorScale: 45,
  hitProtection: .45, dodgeProtection: .25, incomingTypeMin: .5, incomingTypeMax: 1.6, maximumHit: 1e30,
} as const);

// 原版 zc/Gc/Kc/Yc/$c/Zc 图集、实例池、预警与受击浮字。
export const COMBAT_VFX = numericDefaults({
  cell: 64, columns: 8, rows: 18, shapes: 139,
  add: 12000, norm: 5000, ground: 1500, groundN: 800,
  beams: 512, rings: 600, projectiles: 3000, glyphs: 3000, numbers: 400,
  burstAmount: 1, burstSize: 1, burstLife: 1, // 1× preserves the native explosion particle recipes.
  particleFadeIn: 0.10, particleFadeOut: 0.55, particleFadePower: 1.5,
  numberLife: 0.85, numberRise: 3.2, numberDrag: 5,
  groundLift: 0.14, lightningJitter: 0.12,
  // Zc 有独立浮字池。经验晶体是本移植的实例批，容量与原版弹道实例池一致。
  gems: 3000,
} as const);

export const ENEMIES = numericDefaults({
  // Stage-one director: g_.update, news.kt(seconds), addCard, hpCurve, toughness, dmgMult, speedMult.
  seedXor: 859847, worldSeedXor: 28903, cap: 1400, slots: 2200, hordeOverflow: 200,
  baseTarget: 10, targetLinear: .65, targetQuadratic: 4.5, secondsPerMinute: 60,
  rateBase: .7, rateLinear: .014, ratePower: 1.75, rateCurve: .5, bankSeconds: 2, bankFloor: 10,
  spawnRateLimit: 1800, allowanceSeconds: .1, initialCards: 3, bstCost: 220, oldWeight: .85, newWeight: 1.4,
  cardPeriod: [48,72], lastCard: 576, residentInterval: 3, residentIndex: 1, latePoolAt: 240, lateChance: .4,
  noElitesUntil: 90, eliteChance: .012, elitePerMinute: .004, eliteDifficulty: .05,
  hpBase: 12, hpBst: .055, hpLinear: .3, hpKnee: 1.5, hpCurve: .15,
  toughnessBase: 1.35, toughnessEarly: 1.05, toughnessEnd: 480, damageGrowth: .13, speedGrowth: .02, speedCap: 1.3,
  speedBase: 3, speedStatDivisor: 55, speedLimit: 6.2, damageBase: 5, attackDivisor: 16, specialDivisor: 24,
  xpDivisor: 300, xpToughness: .35, bodyWidth: 1.4, bodyHeight: 1.6, bodyRadius: .42, minRadius: .45, maxRadius: 4,
  // Multipliers are [body scale, health, damage, XP, speed] from enemies.spawn flags.
  ranks: { wild:[1,1,1,1,1], elite:[1.35,4.5,1.4,6,1], alpha:[2,22,1.8,25,.9],
    totem:[2.2,30,1.6,35,.9], summoner:[1.9,14,1.2,20,0] },
  // User roster has no battle sheet. Map the number range of each attribute to a monotonically increasing native-scale BST.
  // Within each attribute's sorted catalogue unlock its three thirds at 0/120/240 s; roles rotate by ID plus attribute salt.
  bands: { '钢':[129,133,36,0], '土':[136,168,24,2], '雷':[170,183,16,3], '水':[185,231,12,5], '一般':[233,252,0,1] }, // First no, last no, BST offset, role offset.
  bstBase: 235, bstSpan: 265, individualGrowth: 30, unlockAt: [0,120,240],
  roleCycle: ['melee','ranged','charger','healer','melee','shielder','ranged'],
  // Local atk/spa/spe profiles preserve the original ranged and fast physical aisles; all art IDs stay in the user's catalogue.
  roleStats: {melee:[63,46,54], ranged:[41,76,62], charger:[75,42,96], healer:[45,63,49], shielder:[66,40,42]},
  // Native spawnPoint tries a 24–36 m ring; clipped terrain also checks slope and props at the body's full radius.
  ringMin: 24, ringMax: 36, samples: 16, spawnInset: 4.5, probe: .5, normalY: .72, propCell: 8,
  // Native enemies.update, lineClear, enemyShot and enemySupport.
  tick: .05, gridCell: 3, acceleration: 10, knockDrag: 7, separation: 6,
  rangedRadius: 18, retreatRadius: 8, strafeRadius: 13, strafeFactor: .6, losStep: .5, losMargin: .15,
  firstAttack: [1,3], rangedCooldown: [3,4.8], blockedRetry: .4, enemyMuzzle: .6, targetChest: .8,
  shotSpeed: 11, shotLife: 3, shotRadius: .45, shotDamage: .75, shotPose: .4, shotHeight: 1.5, shotCap: 3000,
  chargeRadius: 14, chargeWarn: .4, chargeWindSpeed: .15, chargeTime: .6, chargeSpeed: 2.4, chargeRecovery: 1.2, chargeNext: [2.5,4.5],
  firstSupport: [1,4], supportEvery: 4.5, supportRadius: 8, supportCount: 8, heal: .15, shield: .2, shieldCap: .4,
  specialHeal: .03, specialShield: .06, specialShieldCap: .12, specialAidWait: 5,
  waterFast: 1.2, waterSlow: .6, swimDepth: .2, wadeDepth: .6, wetHeight: .3,
  flashFade: 6, squash: .6, squashFade: 10, hitStun: .12, knockEvery: .6, knock: 1.5, knockSpeed: 4, knockSpeedCap: 2,
  heavyKnock: .2, eliteKnock: .6, fixedKnock: .05, deathTime: .35, contactPose: .35,
  // g_.timeline and fire, minibosses and weather. Task-card 255 s replaces the original stage-one 290 s first totem.
  alphaAt:[150,330,480], hordesAt:[235,390,520], elitesAt:[330,450], totemsAt:[255,420], summonerAt:360,
  randomBetween:[170,300], alphaRing:[20,28], summonerRing:[34,46], earlyHordeEnd:300,
  swarms:[40,58], swarmRing:[24,28], swarmHp:.6, stampedes:[30,42], stampedeHp:.8, stampedeDamage:1.3, stampedeSpeed:1.9,
  stampedeWidth:17, stampedeSpacing:2.2, stampedeDepth:3, stampedeBack:34, eliteWaveCount:6,
  // Native startChallenge, altarWave and ambush. A failed reserved wave placement retries until terrain and pool space allow it.
  challengeRing:[8,11], altarRing:[9,12], ambushRing:[6,8], waveStep:.08, challengeLead:.15, waveRetry:.25,
  miniFirstCall: {totem:7,summoner:1.5}, miniCall: {totem:13,summoner:4.5}, miniCap:{totem:10,summoner:12},
  miniCallCount:4, escortRing:[2.5,5], totemMinionHp:1.25, summonerLife:75, relocateRing:[22,30],
  miniFirstAttack:3, miniRingRange:10, miniRingCount:12, miniEnragedShots:16, miniRingWarn:.35,
  miniShotSpeed:9, miniShotLife:3.5, miniShotRadius:.55, miniShotDamage:.7, miniRingEvery:4.2, summonerRingEvery:3.6,
  totemFury:.5, totemFurySpeed:1.2, totemFuryTempo:1.35, totemSlamRadius:3.2, totemSlamWait:1.1, totemSlamDamage:1.4,
  totemLeapTime:1.07, totemLeapSpeed:16, totemLeapRadius:4.5, totemLeapDamage:1.5,
  totemRushTime:.95, totemRushSpeed:34, totemRushLimit:24, totemRushBeyond:6, totemRushDamage:1.8,
  miniRetry:20, miniUntil:570, aoeCeiling:2.5, nearLod:14, middleLod:24, lodStep:.08,
  weatherKinds:['fog','storm','eclipse'], weatherLength:{fog:45,storm:40,eclipse:40}, weatherElite:.12,
  weatherFirst:2, weatherEvery:4, weatherLimit:30, weatherBatch:4, weatherStop:6, weatherRing:[20,27],
  stormFirst:3, stormEvery:[.9,1.6], stormRadius:3, stormDamage:16, stormNormalHp:.3, stormMajorHp:.04,
  stormNearChance:.35, stormNearWarn:1.1, stormFarWarn:.6, stormSearch:26, hovering:1.1,
} as const);

// Native sg template values. Range is the argument to aimDir/aimTarget in Rg, except for self-centred pulses.
export const WEAPON_BASE = numericDefaults({
  strike: {damage:17, cd:.95, count:1, area:3.3, speed:0, duration:0, range:6,
    upgrades:['damage','cooldown','area','count','crit']},
  spin: {damage:9, cd:.8, count:1, area:3.2, speed:0, duration:0, range:0,
    upgrades:['damage','cooldown','area','crit']},
  nova: {damage:22, cd:2.6, count:1, area:6.5, speed:0, duration:0, range:0,
    upgrades:['damage','cooldown','area','crit']},
  bolt: {damage:13, cd:1, count:1, area:.5, speed:24, duration:.8, range:16,
    upgrades:['damage','cooldown','count','pierce','speed','crit','bounce']},
  beam: {damage:7, cd:2.2, count:1, area:1.1, speed:18, duration:.45, range:15,
    upgrades:['damage','cooldown','area','duration','count','crit']},
  dash: {damage:20, cd:2.3, count:1, area:1.8, speed:13, duration:0, range:13,
    upgrades:['damage','cooldown','area','count','speed','crit']},
  chain: {damage:13, cd:1.4, count:3, area:8, speed:0, duration:0, range:14,
    upgrades:['damage','cooldown','count','area']},
  smite: {damage:24, cd:1.7, count:2, area:1.9, speed:0, duration:0, range:14,
    upgrades:['damage','cooldown','area','count','crit']},
  vortex: {damage:34, cd:3.6, count:1, area:5, speed:7, duration:2.2, range:14,
    upgrades:['damage','cooldown','area','duration','count']},
  wave: {damage:15, cd:2.4, count:1, area:4, speed:13, duration:1.1, range:14,
    upgrades:['damage','cooldown','area','speed','count']},
  homing: {damage:9, cd:1.25, count:2, area:.5, speed:15, duration:1.6, range:20,
    upgrades:['damage','cooldown','count','speed','crit']},
} as const);

export const WEAPON = numericDefaults({
  // Cg, Rg, Tg and Eg: starting delay, aim retries, scaling, stat increments and geometry.
  warmup:.4, cooldownFloor:.12, retry:.2, strikeRetry:.15, smiteRetry:.25, originHeight:.9,
  basePower:1.3, damagePerLevel:.04, upgradePower:.08, offers:3, strikeMargin:3,
  strikeOffset:.6, strikeRadius:.75, secondaryAim:3, secondaryRange:4,
  beamLength:14, beamAreaGrowth:.5, beamTick:.09, beamFlare:.05, beamStart:.6,
  dashBack:1, raySpread:.35, chainFalloff:.9, skyWarning:.22, smiteScatter:.5,
  shotSpread:.18, homingSpread:.9, vortexSpread:.6, waveSpread:.5, waveLift:.6,
  waveLimit:12, laneLimit:9, minLanes:3, laneDensity:1.4, laneStep:.9, laneOverlap:.6,
  knock:{strike:2.2,dash:2.5,spin:3,nova:2,beam:.5,smite:1.5,projectile:1,wave:2.5,vortex:.2},
  // Native $c projectile pool, homing, nextBounce, explosion and terrain contact. Sweeps cover long frame intervals.
  projectileSlots:3000, maxDt:1/60, cellSize:8, targetHeight:1.8, maxAimSlope:1.2,
  homingRate:7, reacquire:25, reboundRange:14, reboundLife:.8, explosionPower:.85,
  pullRate:9, bossPullRate:.5, vortexBody:1.2, explosiveOrbRadius:2.6, heightPadding:.6,
  // $c/Zf: thin trails in large volleys, staggered by a low-discrepancy phase for a smooth deterministic result.
  trailReference:48, trailPhase:(Math.sqrt(5)-1)/2, trailPeriod:.06, terrainProbe:.45, floorClearance:.2, slopeRatio:.8, slopePadding:.05, propRadiusScale:.5,
} as const);

export const WEAPON_UPGRADES = numericDefaults({ // Native first-tier Tg increments, applied to the active companion skill.
  damage: {value:.22,name:'技能伤害',description:'伤害加成 +22%'},
  cooldown: {value:.08,name:'施放冷却',description:'冷却时间缩短 8%'},
  count: {value:1,name:'攻击数量',description:'每次施放额外增加一击'},
  area: {value:.15,name:'效果范围',description:'作用范围 +15%'},
  speed: {value:.15,name:'攻击速度',description:'弹道速度或冲刺距离 +15%'},
  duration: {value:.2,name:'持续时间',description:'效果持续时间 +20%'},
  pierce: {value:1,name:'穿透',description:'弹道可多穿过一个目标'},
  crit: {value:.05,name:'暴击率',description:'暴击率 +5 个百分点'},
  bounce: {value:1,name:'弹跳',description:'命中后可多反弹一次'},
} as const);

// Native UC: charge by elapsed play, HP lost and credited kills. Vm fallback kits use the companion's element.
export const ULTIMATE = numericDefaults({
  seconds: 95, normalKill: .004, normalBudget: .024, eliteKill: .03, majorKill: .08, bossKill: .2,
  hurtFraction: .35, baseDamage: 40, levelBonus: .1, protectionTail: .6,
  duration: { 钢: 1.8, 土: 2, 雷: 2.6, 水: 1.6, 一般: 1.8 },
  // Vm.normal/Vm.steel showers (Om), Vm.electric storm (Dm), Em water wave and Tm ground fissures.
  normal: { radius: 12, power: 2.2, knock: 6, drops: 8, spread: 1, range: 14, delay: .45, splash: 3, dropPower: 1.1 },
  steel: { drops: 10, spread: 1.2, range: 15, delay: .5, splash: 3.4, dropPower: 1.5 },
  storm: { time: 2.4, interval: .12, range: 15, power: .75, splash: 2.6,
    finale: 2.45, finalRange: 16, finalCount: 3, finalRadius: 4.5, finalPower: 2.2 },
  wave: { radius: 16, time: .9, power: 1.8, knock: 6, edge: .8 },
  earth: { rays: 8, length: 16, step: 1.5, speed: 24, width: 1.9, power: 1.6,
    wander: .55, persistence: .6, jitter: .15, pulseAt: .2, pulseRadius: 6, pulsePower: 1.2 },
} as const);

// Native Jv.look and Xv.update() blend from the current forest over three seconds.
export const ENCOUNTER_LOOK = numericDefaults({
  fade: 3,
  fog: { near: 2, far: 26, haze: '#5a5274', sun: '#b8a8ff', light: .62 },
  storm: { near: 22, far: 110, haze: '#56627a', sun: '#c8d8ff', light: .58 },
  eclipse: { near: 26, far: 120, haze: '#3a2234', sun: '#ff7a5a', light: .42 },
} as const);

// Forest stage one. spawnBoss uses (seed + stage) % pool.length; our pool is the 96 owned species by number.
// enemies.spawn's Boss flag supplies the rank factors; this port uses the approved 1.6× art scale.
export const BOSS = numericDefaults({
  stage: 1, deadline: 600, spawnRing: [6, 10], zoneHp: .8, scale: 1.6,
  hpMinimumMinutes: 2.5, // Sv.spawn calls hpMult(dv) for a regional guardian, including an early altar summon.
  rankHp: 70, rankDamage: 2.2, rankXp: 60, baseSpeed: .85,
  // introBoss, Sv.update/exhaust, uv.guardian[0], stage-one escorts and phase pips.
  intro: 2.6, introBurst: .35, orbitRate: .3, orbitPitch: .12, orbitBase: 4.5, orbitHeight: 1.4,
  phases: [.66, .33], fury: .5, furySpeed: 1.35, farDistance: 30, pursuit: 1.4,
  fightSeconds: 40, exhaustionDelay: 2, exhaustionDouble: 20, exhaustionCap: 1e9,
  firstCast: 2.5, furyCast: 1.4, escortEvery: 22, furyEscortEvery: 16,
  escortCount: 3, eliteEscorts: 1, escortCap: 6, escortRing: [3, 6],
  bannerSeconds: 3.2, moveLabel: 2.2,
  patterns: ['slams', 'ring', 'charge', 'volley', 'wave'], furyPatterns: ['spiral', 'meteor', 'pools'],
  // Native Sv.slams/ring/charge/volley/wave/startSpiral/meteor/hostileGround.
  slam: { count: 3, radius: 3.6, scatter: 7, warn: 1.1, repeat: .7, power: 1.6, cooldown: 3, furyCooldown: 3.8 },
  ring: { rays: 14, furyRays: 18, furyBursts: 3, warn: .4, warnRadius: 3, repeat: .5, speed: 10, power: .8, cooldown: 2.8 },
  rush: { warn: .75, length: 22, speed: 30, time: .75, radius: 1.3, power: 1.5, cooldown: 3.2, furyCooldown: 4.4 },
  volley: { bursts: 3, furyBursts: 4, warn: .45, repeat: .4, spread: .17, halfFan: 2, speed: 15, life: 3, power: .6, cooldown: 2.6 },
  wave: { warn: .8, warnRadius: 4.5, bursts: 2, furyBursts: 3, repeat: .55, speed: 13, end: 26, thickness: .6, jump: 1.3, power: 1.3, cooldown: 3 },
  spiral: { warn: .6, warnRadius: 4, duration: 2.6, rate: 9, arms: 3, spin: 1.9, speed: 8.5, life: 3.6, power: .5, cooldown: 3.8 },
  meteor: { count: 10, repeat: .2, radius: 2.6, scatter: 9, height: 18, warn: 1.1, power: 1.2, cooldown: 3.6 },
  pool: { count: 3, scatter: 6, warn: 1, radius: 3.1, initial: 3.4, life: 6, tick: .5, healthFraction: .04, ceiling: 1, cooldown: 2.8 },
  // Elemental signatures use the native cross, leap, line strike and wave geometry with the local skill artwork.
  signature: { line: 10, width: 1.3, warn: 1.05, stagger: .2, power: 1.2, leapTime: 1.07, leapHeight: 16,
    leapRadius: 5, leapPower: 1.5, cooldown: 3.2, furyCooldown: 3.8 },
  shotRadius: .6, shotLife: 4, hitCeiling: 2,
  // bossStart(): descending bass, three square notes and one low-pass noise sweep on the master/SFX buses.
  sound: { bass: 55, bassEnd: .8, bassTime: 1.4, bassGain: .25, notes: [220, 207, 196],
    noteTime: .4, noteGain: .1, interval: .35, noiseTime: 1.2, noiseGain: .2, cutoff: 400, cutoffEnd: .3,
    gain: .8 * .7, attack: .004, floor: .0001 },
} as const);

// N.build/applyVolumes/playTrack and ms. The approved loop points are in seconds.
export const AUDIO = numericDefaults({
  volumes: { master: .8, music: .5, sfx: .7 },
  busGain: { music: .32, sfx: .55 },
  compressor: { threshold: -14, ratio: 4, attack: .003, release: .2 },
  loops: { menu: 70.18, ingame1: 79.93, ingame2: 48.38, ingame3: 47.84, ingame4: 65.43, boss: 8.96 },
  fieldTracks: ['ingame1', 'ingame2', 'ingame3', 'ingame4'],
  trackGain: .75, fadeIn: .8, fadeOut: .6, stopTail: .05, retrySeconds: 8,
  // N.toneNow / noiseNow: oscillator and filter sweeps are exponential.
  envelope: { floor: .0001, minLevel: .0002, attack: .004, stopTail: .02, minHz: 20, minCutoff: 40 },
  noiseSeconds: 1, noiseOffset: .5, voices: { desktop: 56, touch: 26 },

  // Each score is the named one-shot in N. Frequencies are Hz, durations and offsets are seconds.
  // The four generic release/latch sounds retain the authored oscillator/noise scores.
  recipes: {
    hit(s, p) {
      if (p.mega && s.ok('mega', .09)) {
        s.tone(1568, .1, 'triangle', .13, 1.2);
        s.tone(2093, .14, 'sine', .1, 1, .05);
        s.tone(110, .16, 'sine', .2, .5);
      }
      if (!s.ok('hit', .035)) return;
      const multiplier = p.effectiveness ?? 1;
      const hz = multiplier > 1.01 ? 520 : multiplier < .99 ? 220 : 360;
      s.tone(hz * (.9 + s.random() * .2), .07, 'square', .12, .5);
      s.noise(.05, .15, 3000, 'highpass');
      if (p.critical) s.tone(1200, .12, 'triangle', .12, 1.5, .01);
    },
    pop(s) { if (s.ok('pop', .03)) s.tone(700 + s.random() * 300, .08, 'sine', .12, 2); },
    xp(s, p) {
      if (!s.ok('xp', .035)) return;
      const scale = [0, 2, 4, 7, 9], n = Math.min(14, Math.max(0, Math.floor(p.count ?? 1) - 1));
      const hz = 784 * 2 ** ((scale[n % 5] + 12 * Math.floor(n / 5)) / 12);
      s.tone(hz, .08, 'triangle', .09, 1.02);
      s.tone(hz * 2, .05, 'sine', .035, 1, .015);
    },
    coin(s) {
      if (!s.ok('coin', .05)) return;
      s.tone(1319, .06, 'square', .06);
      s.tone(1976, .18, 'square', .06, 1, .06);
    },
    heal(s) { s.notes([523, 659, 784, 1047], .06, .25, 'triangle', .1); },
    charge(s, p) {
      if (!s.ok('charge', .22)) return;
      const hz = 330 * 2 ** ((p.strength ?? 1) * 1.5);
      s.tone(hz, .2, 'sine', .05, 1.04);
      s.tone(hz * 1.5, .14, 'triangle', .02, 1, .03);
    },
    overtake(s) {
      if (!s.ok('overtake', .4)) return;
      s.tone(880, .09, 'square', .045);
      s.tone(1319, .16, 'square', .045, 1, .08);
    },
    power(s) { s.notes([392, 523, 659, 784, 1047], .05, .2, 'square', .06); },
    boom(s, p) {
      if (!s.ok('boom', .06)) return;
      const power = p.strength ?? 1;
      s.noise(.35 + power * .3, .4 * (.5 + power * .5), 1200, 'lowpass', 0, .1);
      s.tone(110, .3 + power * .2, 'sine', .35 * power, .3);
    },
    shot(s, p) {
      const element = p.element ?? '一般', power = p.strength ?? .5;
      if (!s.ok('shot' + element, .05)) return;
      if (element === '水') {
        s.tone(600, .12, 'sine', .12 * power, .4);
        s.noise(.1, .08 * power, 1800, 'bandpass');
      } else if (element === '雷') {
        s.tone(1400, .08, 'sawtooth', .07 * power, .3);
        s.noise(.06, .1 * power, 5000, 'highpass');
      } else {
        s.tone(700, .08, 'square', .07 * power, .6);
      }
    },
    beam(s) {
      // All five supported elements select the 300 Hz branch of the original.
      s.tone(300, .5, 'sawtooth', .1, 1.5);
      s.noise(.5, .1, 2000, 'bandpass');
    },
    cone(s, p) {
      if (s.ok('cone', .2)) s.noise(p.duration ?? .8, .16, 3000, 'bandpass', 0, .6);
    },
    nova(s, p) {
      if (!s.ok('nova', .1)) return;
      s.tone(p.element === '土' ? 80 : 200, .4, 'sine', .3, .4);
      s.noise(.35, .2, 900, 'lowpass', 0, .2);
    },
    slash(s) { if (s.ok('slash', .05)) s.noise(.12, .2, 5000, 'highpass', 0, .3); },
    melody(s, p) {
      const interval = p.spacing ?? .1;
      if (s.ok('melody', .3)) s.notes(p.pitches ?? [76, 79, 84], interval, interval * 1.6, 'triangle', .08);
    },
    whoosh(s) { if (s.ok('whoosh', .08)) s.noise(.25, .14, 800, 'bandpass', 0, 4); },
    zap(s) {
      if (!s.ok('zap', .05)) return;
      s.tone(2000, .12, 'sawtooth', .06, .2);
      s.noise(.1, .12, 6000, 'highpass');
    },
    hurt(s) {
      if (!s.ok('hurt', .1)) return;
      s.tone(220, .2, 'square', .18, .4);
      s.noise(.12, .2, 1500);
    },
    dodge(s) { if (s.ok('dodge', .1)) s.tone(1500, .1, 'sine', .08, 1.5); },
    jump(s, p) { if (s.ok('jump', .05)) s.tone(330 * (p.strength ?? 1), .14, 'square', .06, 2); },
    land(s) { if (s.ok('land', .1)) s.noise(.1, .12, 600); },
    dive(s) {
      if (!s.ok('dive', .2)) return;
      s.tone(1100, .32, 'sine', .07, .35);
      s.noise(.3, .1, 1800, 'bandpass', 0, 2);
    },
    slam(s, p) {
      if (!s.ok('slam', .15)) return;
      const power = p.strength ?? 1;
      s.tone(70 + 30 * (1 - power), .35 + .35 * power, 'sine', .42, .45);
      s.tone(150, .12, 'square', .12, .5);
      s.noise(.3 + .45 * power, .32 + .15 * power, 900, 'lowpass', 0, .2);
      s.noise(.12, .18, 3500, 'highpass', .03);
    },
    alarm(s) {
      for (let i = 0; i < 3; i++) {
        s.tone(660, .14, 'square', .1, 1, i * .22);
        s.tone(440, .14, 'square', .1, 1, i * .22 + .11);
      }
    },
    bossStart(s) {
      const b = BOSS.sound;
      s.tone(b.bass, b.bassTime, 'sawtooth', b.bassGain, b.bassEnd);
      s.noise(b.noiseTime, b.noiseGain, b.cutoff, 'lowpass', 0, b.cutoffEnd);
      s.notes(b.notes, b.interval, b.noteTime, 'square', b.noteGain);
    },
    encounter(s) { s.notes([659, 784, 988, 1319], .08, .15, 'square', .08); },
    toss(s) { s.noise(.3, .12, 1200, 'bandpass', 0, 3); },
    unseal(s) {
      s.tone(520, .22, 'square', .07, 2.4);
      s.tone(1040, .18, 'sine', .05, 2, .04);
      s.noise(.25, .08, 2500, 'bandpass', 0, 2);
    },
    latch(s) {
      s.noise(.05, .3, 4000, 'highpass');
      s.tone(180, .08, 'square', .14, .6);
      s.notes([1568, 2093, 2637], .07, .14, 'sine', .05, .12);
    },
    rattle(s) {
      s.tone(300, .08, 'square', .12);
      s.tone(250, .1, 'square', .1, 1, .09);
    },
    caught(s) { s.notes([523, 659, 784, 1047, 784, 1047, 1319], .11, .22, 'square', .09); },
    chest(s) {
      s.notes([784, 988, 1175, 1568], .07, .18, 'triangle', .1);
      s.noise(.4, .08, 6000, 'highpass', .2);
    },
    slotTick(s) { if (s.ok('slotTick', .05)) s.tone(1400 + s.random() * 200, .025, 'square', .025); },
    slotStop(s) {
      s.tone(260, .08, 'square', .12, .7);
      s.noise(.06, .14, 3000, 'highpass');
    },
    slotLever(s) {
      s.tone(140, .12, 'square', .14, .6);
      s.noise(.08, .16, 900, 'bandpass');
      for (let i = 0; i < 4; i++) s.tone(900 - i * 90, .02, 'square', .04, 1, .1 + i * .035);
    },
    slotTease(s, p) {
      const count = Math.round((p.duration ?? .9) / .09);
      for (let i = 0; i < count; i++) s.tone(520 + 700 / count * i, .06, 'square', .035, 1, i * .09);
    },
    slotCoins(s, p) {
      for (let i = 0; i < (p.count ?? 12); i++) {
        s.tone(1500 + s.random() * 900, .05, 'square', .03, 1.3, .05 + i * .06 + s.random() * .03);
      }
    },
    slotCurse(s) {
      s.notes([392, 330, 262], .2, .22, 'sawtooth', .07, 0, .85);
      s.noise(.9, .06, 500, 'lowpass', 0, .4);
    },
    jackpot(s) {
      s.notes([523, 659, 784, 1047, 784, 1047, 1319, 1568], .09, .2, 'square', .08);
      for (let i = 0; i < 10; i++) {
        s.tone(1976, .05, 'square', .04, 1, .75 + i * .07);
        s.tone(2637, .08, 'square', .035, 1, .78 + i * .07);
      }
    },
    deny(s) {
      s.tone(200, .15, 'square', .1);
      s.tone(150, .2, 'square', .1, 1, .12);
    },
    levelUp(s) {
      s.notes([523, 659, 784, 1047, 1319], .07, .3, 'square', .08);
      s.notes([262, 330, 392], 0, .6, 'triangle', .1, .3);
    },
    evolve(s, p) {
      const duration = p.duration ?? 3.5, steps = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26, 28, 31];
      for (let delay = 0, i = 0; delay < duration - .15; i++) {
        const progress = delay / duration;
        const hz = 392 * 2 ** (steps[i % steps.length] / 12 + Math.floor(i / steps.length) * .25);
        s.tone(hz, .14, 'triangle', .05 + progress * .05, 1, delay);
        if (i % 2 === 0) s.tone(hz * 2, .08, 'sine', .03, 1, delay + .02);
        delay += .2 - progress * .15;
      }
      s.noise(duration, .05, 400, 'bandpass', 0, 12);
      s.tone(110, duration, 'sawtooth', .04, 2);
    },
    evolveDone(s) {
      s.noise(.5, .18, 3000, 'highpass', 0, .3);
      s.notes([523, 659, 784, 1047], .07, .16, 'square', .08);
      s.notes([523, 659, 784, 1047, 1319], 0, 1.6, 'triangle', .07, .32, 1, .02);
      s.notes([262, 392], 0, 1.6, 'square', .04, .32);
      for (let i = 0; i < 8; i++) s.tone(1568 + s.random() * 1500, .08, 'sine', .035, 1, .4 + i * .08);
    },
    shiny(s, p) {
      for (const [hz, time] of [[1568, 0], [2093, .09], [2637, .18], [3136, .3], [2637, .42], [3136, .5]]) {
        s.tone(hz, .22, 'sine', .06, 1, time);
      }
      s.noise(.5, .05, 7000, 'highpass', .1);
      if (p.extended) {
        s.notes([523, 659, 784, 1047, 1319, 1568, 2093], .05, .3, 'triangle', .05, .62);
        s.notes([1047, 1319, 1568], 0, 1.1, 'sine', .035, 1);
        s.noise(.9, .04, 9000, 'highpass', .95);
      }
    },
    streak(s, p) {
      if (s.ok('streak', .06)) s.tone(440 * 2 ** (Math.min(24, (p.count ?? 1) % 25) / 12), .06, 'square', .025, 1.2);
    },
    streakMilestone(s) {
      s.notes([784, 988, 1175, 1568], .06, .18, 'square', .06);
      s.tone(392, .4, 'triangle', .08, 1, .1);
    },
    click(s) { s.tone(900, .04, 'square', .05); },
    hover(s) { if (s.ok('hover', .04)) s.tone(1300, .025, 'sine', .03); },
    victory(s) { s.notes([523, 523, 523, 659, 784, 659, 784, 1047], .14, .25, 'square', .09); },
    bell(s) {
      for (const [hz, weight] of [[196, 1], [233, .5], [392, .45], [523, .3], [740, .18]]) {
        s.tone(hz, 2.6, 'sine', .16 * weight, .995);
      }
      s.noise(.08, .2, 3000, 'bandpass');
    },
    scope(s) { if (s.ok('scope', .3)) s.notes([880, 1175, 1568], .05, .25, 'sine', .04, 0, 1.02); },
    defeat(s) { s.notes([392, 370, 349, 330, 311], .25, .4, 'triangle', .1); },
  } satisfies Record<string, SfxRecipe>,
} as const);

// Each cue has independent controls; 1× preserves the original live and baked score.
export const SFX_TUNING = Object.fromEntries(
  Object.keys(AUDIO.recipes).map(cue => [cue, { gain: 1, pitch: 1, duration: 1 }]),
) as Record<keyof typeof AUDIO.recipes, { gain: number; pitch: number; duration: number }>;
