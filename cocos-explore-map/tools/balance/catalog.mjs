import { readFileSync } from 'node:fs';
import '../../tests/_loader.mjs';
import { explainParameter } from './effects.mjs';
import { guidance } from './catalog-guidance.mjs';
import { groups } from './catalog-groups.mjs';
import { words, kindNames, stats } from './catalog-names.mjs';
const { getBalanceDefaults, resolveBalanceValues, validateBalance, skillUsesParameter, runtimeBalanceRange } =
  await import('../../assets/scripts/core/Balance.ts');
const { resolveSkill } = await import('../../assets/scripts/core/VfxMap.ts');
const C = await import('../../assets/scripts/core/Constants.ts');
const asset = (file) => new URL('../../assets/' + file, import.meta.url);
const json = (file) => JSON.parse(readFileSync(asset(file), 'utf8'));
const items = json('resources/config/items.json').items;
const itemById = new Map(items.map((it) => [it.id, it]));
const roster = json('bundles/companions/catalog.json').companions;
const vfx = json('bundles/companions/vfx-map.json');
const companions = roster.map((c) => ({
  no: c.no,
  name: c.name,
  element: c.attribute,
  archetype: resolveSkill(vfx, c.no).archetype,
}));
const byNo = new Map(companions.map((c) => [String(c.no), c]));
const elements = ['钢', '土', '雷', '水', '一般'];
const empty = { version: 1, values: {} };
const baseline = getBalanceDefaults(items, roster, vfx);
const kinds = (x) => kindNames[x] ?? stats[x] ?? words[x] ?? x;
const n = (x) => Number(x.toFixed(4));

function oggSeconds(name) {
  const file = readFileSync(asset('resources/audio/music/' + name + '.ogg'));
  const codec = file.indexOf(Buffer.from([1, ...Buffer.from('vorbis')]));
  const end = file.lastIndexOf('OggS');
  if (codec < 0 || end < 0) throw new Error('音乐没有可识别的采样率或末页 ' + name);
  return Number(file.readBigInt64LE(end + 6)) / file.readUInt32LE(codec + 12);
}
const tracks = Object.fromEntries(Object.keys(C.AUDIO.loops).map((k) => [k, oggSeconds(k)]));
const uniqueLabels = {
  'FOREST_VIEW.fogNear': '普通森林开始起雾距离',
  'FOREST_VIEW.fogFar': '普通森林完全遮蔽距离',
  'FOREST_VIEW.sunDirX': '普通森林太阳方向 X 分量',
  'FOREST_VIEW.sunDirY': '普通森林太阳方向 Y 分量',
  'FOREST_VIEW.sunDirZ': '普通森林太阳方向 Z 分量',
  'PAD.cooldown': '蘑菇再次触发冷却',
  'MOTOR.radius': '训练家碰撞半径',
  'MOTOR.step': '可迈上的台阶高度',
  'MOTOR.probe': '前方探测距离与身体半径之比',
  'FREE_SPOT.maxRise': '脱困允许的最大高差',
  'FOLLOW.gain': '距离转追赶速度系数',
  'TERRAIN.maxShift': '截取中心最大平移',
  'PAD.near': '近端落点探测距离',
  'PAD.far': '远端落点探测距离',
  'CAMERA.near': '相机近裁切面',
  'CAMERA.far': '相机远裁切面',
  'FOLLOW.speed': '搭档追赶速度保底',
  'MINIMAP.range': '小地图可视距离',
  'MINIMAP.radius': '小地图绘制半径',
  'BOSS.wave.jump': '跳过守卫波前所需离地高度',
  'ULTIMATE.earth.step': '地裂采样步距',
  'HUD_FEEDBACK.hpDecay': '损血残影每秒衰减比例',
  'SITES.same': '同类交互点距离评分权重',
  'SITES.group': '同组交互点距离评分权重',
};
const skillDetails = {
  damage: [
    '基础伤害',
    '点',
    '计入威力、等级、装备、属性克制与暴击之前的单次伤害基数。',
    '伤害提升会缩短击杀时间，从而加快经验回收。',
  ],
  cd: [
    '施放冷却',
    '秒',
    '数值越小，攻击机会越密；最终间隔还受攻速和全局最低冷却限制。',
    '过短会让动画重叠，密集弹道可能填满实例池。',
  ],
  count: [
    '每轮攻击数量',
    '个',
    '增加同一轮的攻击数量；连锁套路按此数量额外计一次首击。',
    '大数量会放大清群能力，增长也受可选目标数限制。',
  ],
  area: [
    '作用范围',
    '米',
    '决定范围判定的几何大小；连锁套路用它查找下一跳。',
    '过大时会隔开多个敌群仍能命中，过小会令后续跳跃中断。',
  ],
  range: [
    '起手搜敌距离',
    '米',
    '控制多远的敌人可以触发自动施放；挥击还取范围加余量的较大值。',
    '只增大搜敌范围，弹体寿命不足时仍可能落空。',
  ],
  duration: [
    '持续时间',
    '秒',
    '决定光束持续命中时间或弹体的存活时长。',
    '延长会增加持续命中或在场实例，需连同速度、射程复测。',
  ],
  speed: [
    '弹道速度',
    '米/秒',
    '改变飞行速度以及寿命内能抵达的距离。',
    '过慢时搜到的目标可能走出射程，过快时需检查跨障碍碰撞。',
  ],
};
const wildDetails = {
  bst: [
    '综合能力',
    '点',
    '参与卡片消耗、野怪生命和击杀经验的换算。',
    '数值抬升可能让单只更硬，但预算每次能刷出的数量变少。',
  ],
  atk: [
    '物攻能力',
    '点',
    '代入野怪伤害公式中的物攻项，再叠加时间与阶级倍率。',
    '普通敌人可承受的改动，经精英阶级倍率放大后可能明显致命。',
  ],
  spa: ['特攻能力', '点', '代入野怪伤害公式中的特攻项。', '会与基础伤害、时间成长和敌人阶级一同放大。'],
  spe: [
    '速度能力',
    '点',
    '折算移动速度，并受速度封顶、阶段和敌人类型修正。',
    '升到速度封顶后继续增加，实测移速可能没有变化。',
  ],
  unlockAt: [
    '加入候选池时间',
    '秒',
    '到该秒后才可进入随机刷怪候选池；抽卡与生成仍有其他条件。',
    '太晚可能整场不出现，太早会挤占早期物种的出场机会。',
  ],
};
function labels(group, p) {
  const [a, b, c] = p;
  const full = [group, ...p].join('.');
  if (group === 'BOSS' && b === 'cooldown') return kinds(a) + ' · 施放间隔';
  if (uniqueLabels[full]) return uniqueLabels[full];
  if (group === 'DAMAGE_TABLE') return elements[+a] + '攻 → ' + elements[+b] + '守';
  if (group === 'BLESSINGS') return C.BLESSINGS[+a][1] + ' · ' + C.BLESSINGS[+a][2] + '增量';
  if (group === 'WEAPON_UPGRADES') return C.WEAPON_UPGRADES[a].name + ' · 单次升级增量';
  if (group === 'SITES' && a === 'normalPopulation') return kinds(C.SITES.normalPopulation[+b][0]) + '基础摆放数';
  if (group === 'ENEMIES' && a === 'ranks')
    return kinds(b) + ' · ' + ['体型', '生命', '伤害', '经验', '移速'][c] + '倍率';
  if (group === 'ENEMIES' && a === 'bands')
    return b + '系 · ' + ['能力折算起始编号', '能力折算结束编号', '综合能力偏移', '职业循环偏移'][c];
  if (group === 'ENEMIES' && a === 'roleStats') return kinds(b) + ' · ' + ['物攻', '特攻', '速度'][c] + '基数';
  if (group === 'REWARDS' && a === 'priceBands')
    return '宝箱加价第' + (+b + 1) + '档 · ' + ['启用箱数', '计费起始箱数', '每箱增量'][c];
  if (group === 'REWARDS' && a === 'rarityLevelGates')
    return '稀有度第' + (+b + 2) + '档 · ' + ['解锁起点', '权重升满等级'][c];
  if (a === 'rarityWeights' || a === 'blessingScale')
    return words[a] + ' · ' + ['普通', '优秀', '稀有', '史诗', '传说'][b];
  if (a === 'phases') return '进入第' + (+b + 2) + '阶段的剩余生命比例';
  if (group === 'WEAPON' && a === 'knock') return kinds(b) + '击退力度';
  if (group === 'ULTIMATE' && a === 'duration') return b + '系大招持续时间';
  if (group === 'ULTIMATE' && a === 'storm') return '雷系大招 · ' + kinds(b);
  if (group === 'AUDIO' && a === 'loops') return kinds(b) + '音乐循环起点';
  if (group === 'AUDIO' && a === 'voices') return kinds(b) + '同时发声上限';
  if (a === 'unlockAt') return '第' + (+b + 1) + '批野怪解锁时间';
  if (a === 'altars' || a === 'altarWaves') return b + '级祭坛 · ' + (a === 'altars' ? '触发半径' : '增援数');
  if (/^\d+$/.test(b ?? '')) {
    const range =
      /Ring$|^cardPeriod$|^firstAttack$|^rangedCooldown$|^chargeNext$|^firstSupport$|^randomBetween$|^stormEvery$|^swarms$|^stampedes$/.test(
        a,
      );
    return kinds(a) + ' · ' + (range ? (+b === 0 ? '下限' : '上限') : '第' + (+b + 1) + '档');
  }
  return p.map((k) => (/^\d+$/.test(k) ? '第' + (+k + 1) + '项' : kinds(k))).join(' · ');
}

function domain(label, key, value) {
  let unit = '系数',
    min = value < 0 ? -1e5 : 0,
    max = Math.max(10000, Math.abs(value) * 10),
    step = 0.01;
  const has = (pattern) => pattern.test(label);
  if (
    has(
      /概率|暴击率|闪避率|剩余生命比例|占寿命比例|生命色阈值|普通单位护盾上限|特殊单位护盾上限|生命伤害比例|概率上限|基础精英概率/,
    )
  ) {
    unit = '比例';
    max = 1;
    step = 0.01;
  } else if (has(/倍率|比例|达成率|阈值|权重|亮度|系数|密度|增幅|衰减|阻尼|压缩比|坡度|法线|响应|保留|增益/))
    unit = '系数';
  else if (has(/视野角/)) {
    unit = '度';
    min = 1;
    max = 179;
    step = 1;
  } else if (has(/弧度|偏角|俯仰|散角|相位|转角/)) unit = '弧度';
  else if (has(/时间|时刻|等待|间隔|寿命|时长|周期|延迟|冷却|子步长|延时|起点.*循环|音乐循环起点/)) unit = '秒';
  else if (has(/频率|音高/)) unit = 'Hz';
  else if (has(/速度|移速|抬升速率/)) unit = '米/秒';
  else if (has(/半径|距离|范围|高度|长度|宽度|厚度|边长|留白|高差|墙顶抬升|水平步距|探测步距|落差/)) unit = '米';
  else if (
    has(
      /数量|条数|个数|层数|容量|方向数|格数|次数|端点采样数|槽数|点数|门槛箱数|最小格数|列数|行数|最多|上限.*数|角色帧序|编号|^每级|阶段$|波次数|敌人数|触发条数|^连击里程碑|摆放数|发声上限|放置随机种子|随机种子扰动/,
    )
  ) {
    unit = '个';
    step = 1;
  }
  if (/^MINIMAP\.(diameter|radius|markerRadius|majorRadius|markerInset)$/.test(key)) unit = '界面像素';
  if (key === 'MOTOR.gravity' || key === 'XP_ORBS.gravity') unit = '米/秒²';
  if (key === 'CAMERA.dragSensitivity') unit = '弧度/像素';
  if (key === 'CAMERA.keyboardOrbit') unit = '弧度/秒';
  if (key.startsWith('AUDIO.volumes.')) {
    unit = '比例';
    max = 1;
  }
  if (key.startsWith('AUDIO.loops.')) {
    unit = '秒';
    max = Math.floor(tracks[key.split('.')[2]] * 1000 - 1) / 1000;
  }
  if (key.startsWith('AUDIO.compressor.')) {
    const prop = key.split('.').pop();
    const limits = {
      threshold: [-100, 0, 'dB'],
      ratio: [1, 20, '比值'],
      attack: [0, 1, '秒'],
      release: [0, 1, '秒'],
    };
    [min, max, unit] = limits[prop];
  }
  if (key === 'CAMERA.pitch' || key === 'CAMERA.minPitch' || key === 'CAMERA.maxPitch') {
    min = -1.55;
    max = 1.55;
  }
  if (key === 'ACTOR.companionMetresPerPixel') unit = '米/像素';
  if (key.endsWith('.startGold') || key.startsWith('REWARDS.rockM') || /^REWARDS.cage(Base|PerStage)$/.test(key)) {
    unit = '金币';
    step = 1;
  }
  if (groupIsInteger(key)) {
    step = 1;
    if (unit === '系数') unit = '个';
  }
  if (step === 1 && !Number.isInteger(value)) step = 0.01;
  if (step !== 1 && value !== 0) step = Math.min(step, 10 ** Math.floor(Math.log10(Math.abs(value))));
  return { unit, min, max, step };
}
function groupIsInteger(key) {
  return (
    /^(ENEMIES\.(seedXor|worldSeedXor|initialCards|residentIndex|residentInterval|slots|hordeOverflow|cap|samples|supportCount|shotCap|roleStats\.|bands\.|miniCallCount|miniCap\.|miniRingCount|miniEnragedShots|eliteWaveCount|swarms\.|stampedes\.|weatherLimit|weatherBatch)|COMBAT_VFX\.(beams|rings|projectiles|add|norm|ground|groundN|glyphs|numbers|gems|cell|columns|rows|shapes)|HUD_FEEDBACK\.(toastLimit|streakMinimum|streakSteps\.)|TERRAIN\.(minPlateau|rampPasses|rampMarginCells)|WEAPON\.(offers|projectileSlots|minLanes|laneLimit|waveLimit)|XP_ORBS\.(capacity|mergeAfter|mergeSamples)|BOSS\.(eliteEscorts|escortCount|escortCap)|REWARDS\.(offers|goldOffers|goldPicks|rare|quizChest|quizAltar|altarWaves\.|stage|startGold)|SITES\.(normalPopulation\.|candidates|probes|educationCopies)|PAD\.(attempts|directions)|FREE_SPOT\.(exits|spokes)|CAMERA.probes|ACTOR.airFrame)/.test(
      key,
    ) ||
    /^(COMPANION\.\d+|WEAPON_BASE\.[a-z]+)\.count$|^ITEMS\.[\w-]+\.(max|rarity)$/.test(key) ||
    /\.(count|rays|drops|bursts|furyBursts|furyRays|arms|halfFan|finalCount)$/.test(key)
  );
}
const specific = {
  'TERRAIN.play': [
    '重算后写入地图。开局交互物按这块参考区域计算选址范围和摆放密度，玩家实际活动边界另由可行走区半宽控制。',
    '设得与玩家可行走区差别过大，可能减少可用点位或改变首个祭坛与出生点的距离。',
    'TERRAIN.walkLimit SITES.worldInset SITES.bossMin',
  ],
  'MOTOR.jump': [
    '提高起跳初速度能跨过更高的矮障碍，平地理论跳高为初速平方除以两倍重力。',
    '从 11 调至 9 米/秒且重力为 30 时，理论高度从 2.02 米降至 1.35 米，原 1.5 米矮台可能无法越过。',
    'MOTOR.gravity TERRAIN.jumpableHeight BOSS.wave.jump',
  ],
  'MOTOR.gravity': [
    '重力越大，同一起跳速度下的最高点越低、滞空越短。',
    '调高后原来能跳过的障碍或守卫波前可能无法躲避。',
    'MOTOR.jump BOSS.wave.jump TERRAIN.jumpableHeight',
  ],
  'MOTOR.walk': [
    '在平地、空背包、未按奔跑键时，每秒移动的米数。',
    '提高会更快离开敌人攻击范围，水域速度也会按比例上升。',
    'MOTOR.run MOTOR.shallowSpeed MOTOR.deepSpeed',
  ],
  'MOTOR.run': [
    '决定按住奔跑键时的平地基础移速；水域再乘地形倍率。',
    '提高会缩短赶路时间，搭档追赶和敌人的有效攻击窗口也会变化。',
    'FOLLOW.sprint MOTOR.shallowSpeed MOTOR.deepSpeed',
  ],
  'MOTOR.step': [
    '前方地面高出脚底超过此值时挡住移动。',
    '调高可能直接走上原本必须跳跃的矮台，调低会被路面小落差卡住。',
    'MOTOR.snap MOTOR.probe',
  ],
  'MOTOR.shallowDepth': [
    '水深达到门槛时从陆地移动切入浅水减速。',
    '高于深水分界会使部分水深分类不合预期。',
    'MOTOR.deepDepth MOTOR.shallowSpeed',
  ],
  'MOTOR.deepDepth': [
    '进入深水后使用深水倍率并禁跳。',
    '调低后禁跳区域扩大，可能更难从岸边脱水。',
    'MOTOR.shallowDepth MOTOR.deepSpeed MOTOR.sink',
  ],
  'MOTOR.deepSpeed': [
    '深水中的实际移速等于平地当前移速乘该倍率。',
    '调得过低会拖长渡水时间，并连带影响搭档追赶。',
    'MOTOR.walk MOTOR.run MOTOR.deepDepth',
  ],
  'MOTOR.shallowSpeed': [
    '浅水中的实际移速等于平地当前移速乘该倍率。',
    '浅水过慢时，岸边的敌人会更容易追上。',
    'MOTOR.walk MOTOR.run MOTOR.shallowDepth',
  ],
  'FOLLOW.warpDistance': [
    '搭档离目标跟随点超过此距离会立刻移到跟随位。',
    '调低后绕弯时会频繁闪现，调高后可能允许长时间掉队。',
    'FOLLOW.sprint FOLLOW.slot',
  ],
  'TERRAIN.jumpableHeight': [
    '低于此视觉高度的指定地物，重算后以真实高度作为碰撞顶。',
    '调高不会直接增加训练家跳高；部分标为低矮的地物仍可能跳不过。',
    'MOTOR.jump MOTOR.gravity TERRAIN.propTop',
  ],
  'REWARDS.rockChance': [
    '每次成功砸石时，额外掉落道具的概率；碎石金币另行结算。',
    '从 15% 调到 30% 会增加预计道具数量，不会直接把开笼金币翻倍。',
    'REWARDS.rockMin REWARDS.rockMax REWARDS.cageBase',
  ],
  'REWARDS.rockMin': [
    '决定碎石金币随机区间的下端，与上限、阶段和开箱价格共同结算。',
    '降低保障收入会使最慢情况下开第一只笼子所需的碎石次数增加。',
    'REWARDS.rockMax REWARDS.cageBase REWARDS.startGold',
  ],
  'REWARDS.rockMax': [
    '决定碎石金币随机区间的上端，再按阶段或宝箱价格换算。',
    '抬高后最快可以更早开笼，但玩家间开笼时机的差异也会变大。',
    'REWARDS.rockMin REWARDS.cagePerStage',
  ],
  'REWARDS.cageBase': [
    '开笼价格等于基础金币加上阶段数乘每阶段增价。',
    '提高可能让已找到笼子的玩家必须先绕路砸更多石头。',
    'REWARDS.cagePerStage REWARDS.stage REWARDS.rockMin REWARDS.rockMax',
  ],
  'REWARDS.cagePerStage': [
    '与当前阶段相乘后计入开笼支付金币。',
    '关卡阶段调高时，开笼费用也会跟着增加。',
    'REWARDS.cageBase REWARDS.stage REWARDS.rockMax',
  ],
  'REWARDS.berry': [
    '实际治疗量按最大生命、该比例和装备治疗倍率计算，最多回到满血。',
    '比例过高时小额和大额治疗的差别会被生命上限抹平。',
    'REWARDS.hp',
  ],
  'REWARDS.startGold': [
    '开局直接进入背包的金币，可抵扣第一只笼子的费用。',
    '达到开笼价时可直接释放，砸石赚金币的前置体验会改变。',
    'REWARDS.cageBase REWARDS.cagePerStage REWARDS.rockMin',
  ],
  'BOSS.deadline': [
    '计时达到该秒时自动唤醒守卫，同时改变 HUD 倒计时；祭坛仍可提前唤醒。',
    '提前后，原排在守卫之前的敌潮可能来不及发生。',
    'ENEMIES.hordesAt.2 ENEMIES.summonerAt',
  ],
  'ENEMIES.cap': [
    '常态刷怪无法超过该在场目标上限；敌潮和守卫另占额外槽。',
    '调高会增加 AI、碰撞和绘制负担，必须留出敌潮与守卫名额。',
    'ENEMIES.slots ENEMIES.hordeOverflow',
  ],
  'COMBAT.critChance': [
    '无加成时每次命中成为暴击的概率，再与道具和技能加成合并。',
    '接近 100% 时，继续添加暴击装备将很少有额外收益。',
    'COMBAT.critDamage',
  ],
  'COMBAT.stab': [
    '搭档招式属性与自身一致时，对基础伤害乘此倍率。',
    '它与克制和暴击连乘，小幅变化也会改变高伤害上限。',
    'COMBAT.critDamage',
  ],
  'CAMERA.fov': [
    '设置新玩家的默认视野角，存过暂停设置的玩家使用个人值。',
    '变宽会让远处物体看起来更小，普通玩家可能看不出默认值已经变化。',
    'CAMERA.fovMin CAMERA.fovMax',
  ],
  'COMBAT_VFX.projectiles': [
    '决定一帧最多绘制多少枚弹体，包括敌我双方可见弹道。',
    '低于活跃弹量时，仍有伤害判定的弹体可能不可见。',
    'WEAPON.projectileSlots ENEMIES.shotCap',
  ],
};
const sfxNames =
  'hit=命中 pop=弹出 xp=获得经验 coin=金币 heal=治疗 charge=蓄力 overtake=超越 power=力量 boom=爆炸 shot=射击 beam=光束 cone=锥形攻击 nova=震荡 slash=斩击 melody=旋律 whoosh=呼啸 zap=电击 hurt=受伤 dodge=闪避 jump=跳跃 land=落地 dive=俯冲 slam=砸地 alarm=警报 bossStart=守卫入场 encounter=遭遇 toss=抛投 unseal=解封 latch=开锁 rattle=摇动 caught=释放精灵 chest=宝箱 slotTick=抽奖跳动 slotStop=抽奖停止 slotLever=抽奖拉杆 slotTease=抽奖悬念 slotCoins=抽奖金币 slotCurse=抽奖诅咒 jackpot=稀有奖励 deny=拒绝 levelUp=升级 evolve=成长 evolveDone=成长完成 shiny=闪耀 streak=连击 streakMilestone=连击里程碑 click=点击 hover=指针悬停 victory=胜利 bell=钟鸣 scope=瞄准 defeat=失败';
const cues = Object.fromEntries(sfxNames.split(' ').map((k) => k.split('=')));
const readonly = new Set([
  'COMBAT_VFX.cell',
  'COMBAT_VFX.columns',
  'COMBAT_VFX.rows',
  'COMBAT_VFX.shapes',
  'BOSS.sound.gain',
  'BOSS.sound.attack',
  'BOSS.sound.floor',
]);
function field(key, def) {
  const [group, ...p] = key.split('.');
  const [a, b, c] = p;
  const g = groups[group] ?? (group === 'CLIP' ? groups.ACTOR : group === 'SFX_TUNING' ? groups.AUDIO : null);
  if (!g) throw Error('未归类的参数 ' + key);
  let [category, scope, effect, risk, verify, consumer] = g;
  let label = labels(group, p),
    unit,
    related = [],
    status = 'editable',
    apply = group === 'TERRAIN' ? 'regenerate' : 'restart',
    condition = '进入新局后使用本次配置。';
  let riskLevel = ['TERRAIN', 'COMBAT_VFX', 'BOSS', 'ENEMIES', 'DAMAGE_TABLE'].includes(group) ? 'high' : 'medium';
  if (group === 'FOREST_VIEW' && (a.startsWith('fog') || a.startsWith('sunDir'))) {
    const fog = a.startsWith('fog');
    scope = fog ? '普通森林地形、水面和公告板的可见距离' : '森林主方向光与地形明暗';
    unit = fog ? '米' : '方向分量';
    if (fog) {
      effect = a === 'fogNear' ? '从镜头前方该距离开始混入森林雾色。数值越小，近景越早泛白。'
        : '超过该距离的地形、水面和公告板全部混入雾色。数值越大，玩家看得越远。';
      risk = '两端太近会形成生硬的雾带。能见距离过短可能遮住远处提示或敌人，伤害与刷怪判定照常进行。';
      verify = '在同一观察点对照池塘远岸、树林和山脊，再度过一次天气事件，检查正常天气的能见距离。';
      related = [a === 'fogNear' ? 'FOREST_VIEW.fogFar' : 'FOREST_VIEW.fogNear','CAMERA.far','ENCOUNTER_LOOK.fog.near','ENCOUNTER_LOOK.fog.far'];
    } else {
      const axis = a.slice(-1);
      effect = '与另外两个分量合成指向太阳的世界方向，归一化后送入主光。' +
        (axis === 'Y' ? '提高 Y 分量会使光线更接近头顶。' : '改变 ' + axis + ' 分量会移动迎光坡面和背光坡面的位置。');
      risk = '低角度或由下方照射会让大片坡地落入暗色带。三个分量同时为零没有方向。';
      verify = '固定镜头在同一处山脊比较迎光和背光坡面，再检查角色附近的可读性。';
      related = ['X','Y','Z'].filter(v => v !== axis).map(v => 'FOREST_VIEW.sunDir' + v);
    }
    consumer = fog ? 'Bootstrap.ts、EncounterLighting.ts、forest-fog.chunk' : 'Bootstrap.ts、terrain.effect';
    condition = '新局读取本局数值；只改画面，无需重新生成地图。' + (fog ? '天气结束恢复到本局普通森林雾距。' : '');
  } else if (group === 'CLIP') {
    const c = byNo.get(a),
      action = { idleRate: '待机', walkRate: '走路', attackRate: '攻击' }[b];
    label = c.name + ' · ' + action + '动画倍率';
    unit = '倍';
    scope = c.name + '（搭档及敌方同编号角色动画）';
    effect = '以这只搭档素材的逐帧时长为基础，倍率越大，' + action + '动作播放越快。';
    risk = '视觉动作与释放技能的实际冷却独立，过快会在攻击判定结束前播完。';
    condition = '默认继承该动作的公共倍率，覆盖后同编号搭档与野怪会使用相同的动作时长。';
    related = [
      'ACTOR.companion' + { idleRate: 'Idle', walkRate: 'Walk', attackRate: 'Attack' }[b] + 'Rate',
      'ANIMATION.' + a + '.' + b.replace('Rate', ''),
    ];
  } else if (group === 'WEAPON_BASE' || group === 'COMPANION') {
    const arch = group === 'COMPANION' ? byNo.get(a).archetype : a;
    const users = companions.filter((c) => c.archetype === arch);
    const d = skillDetails[b];
    label = (group === 'COMPANION' ? byNo.get(a).name : kinds(arch)) + ' · ' + d[0];
    [unit, effect, risk] = d.slice(1);
    scope =
      group === 'COMPANION' ? byNo.get(a).name + '（出战搭档）' : kinds(arch) + '模板 · ' + users.length + ' 只搭档';
    condition =
      group === 'COMPANION'
        ? '单独填写后覆盖模板；恢复继承后会跟随模板。'
        : '只有继承此项的搭档随模板改变，逐只覆盖优先。';
    related =
      group === 'COMPANION' ? ['WEAPON_BASE.' + arch + '.' + b] : users.map((c) => 'COMPANION.' + c.no + '.' + b);
    if (!skillUsesParameter(arch, b)) {
      related = [];
      status = 'readonly';
      condition = '该套路没有消费这个数值。';
    }
    if (arch === 'dash' && b === 'speed') {
      label = label.replace('弹道速度', '冲刺判定长度');
      unit = '米';
      effect = '决定从搭档位置向前延伸的冲刺扫掠长度。';
    }
  } else if (group === 'WILD') {
    const d = wildDetails[b];
    label = byNo.get(a).name + ' · ' + d[0];
    [unit, effect, risk] = d.slice(1);
    scope = byNo.get(a).name + '（敌方个体）';
    related =
      b === 'bst'
        ? ['ENEMIES.bstBase', 'ENEMIES.bstSpan']
        : b === 'unlockAt'
          ? ['ENEMIES.unlockAt.0', 'ENEMIES.unlockAt.1', 'ENEMIES.unlockAt.2']
          : ['ENEMIES.individualGrowth'];
    condition = '没有个体覆盖时，数值来自所属属性和职业的公共规则。';
  } else if (group === 'ITEMS') {
    const it = itemById.get(a);
    scope = '持有「' + it.name + '」的角色';
    if (b === 'mods') {
      const stat = it.mods[+c].stat,
        isMul = p[3] === 'mul',
        name = stats[stat] ?? kinds(stat);
      label = it.name + ' · 每层' + name + (isMul ? '倍率' : '增量');
      unit = isMul ? '倍' : /率|暴击伤害/.test(name) ? '比例' : stat === 'pickupRange' ? '米' : '点';
      effect = isMul
        ? '每层按此倍率调整' + name + '；大于 1 的同组加成累加百分比，小于 1 的因子相乘。'
        : '每层将此数值加到' + name + '上，再结算其他倍率。';
      if (['statusDamage', 'statusChance'].includes(stat)) {
        status = 'readonly';
        condition = '目前仅累加背包属性，没有对应状态结算。';
      }
    } else {
      label = it.name + ' · ' + (b === 'max' ? '最多持有层数' : '掉落稀有度');
      unit = b === 'max' ? '层' : '档';
      effect =
        b === 'max'
          ? '达到上限后该道具退出可叠加的奖励候选。'
          : '控制该道具参与哪一档稀有度抽取；等级与幸运度会影响该档权重。';
    }
  } else if (group === 'BLESSINGS' && +a === 11) {
    status = 'readonly';
    condition = '状态命中目前尚无实际状态系统消费者。';
  } else if (group === 'SFX_TUNING') {
    label = (cues[a] ?? a) + '音效 · ' + { gain: '响度', pitch: '音高', duration: '时长' }[b] + '倍率';
    unit = '倍';
    scope = '单种合成音效「' + (cues[a] ?? a) + '」';
    effect = {
      gain: '缩放该音效的振幅；设为 0 可静音。',
      pitch: '按倍率缩放音高及滤波频率；更高时音色更尖。',
      duration: '按倍率拉伸音符时长、包络和音符间距。',
    }[b];
    risk = '过响、过尖或过长的声音会盖住同一时刻的受击和交互提示。';
  } else if (group === 'DAMAGE_TABLE') {
    unit = '倍';
    scope = elements[a] + '系攻击命中' + elements[b] + '系目标';
  } else if (group === 'AUDIO' && a === 'loops') {
    effect = '原曲播放到结尾后，回到设置的秒数继续。';
    risk = '起点靠近结尾会造成很短的重复，超过曲长将无法播放。';
    condition = '此曲实测时长为 ' + n(tracks[b]) + ' 秒。';
  } else if (group === 'AUDIO' && a === 'volumes') {
    effect = '设定没有个人偏好时的默认' + kinds(b) + '，0 为静音，1 为满幅。';
    risk = '过高可能掩盖战斗提示；改默认音量不会重置玩家已保存的偏好。';
  } else if (group === 'ENEMIES' && a === 'ranks') {
    unit = '倍';
    effect =
      '普通模板的' +
      ['外观体型', '生命值', '攻击伤害', '击杀经验', '移动速度'][c] +
      '乘以此' +
      kinds(b) +
      '阶级倍率。';
  } else if (group === 'ENEMIES' && a === 'roleStats') {
    unit = '点';
    scope = kinds(b) + '职业的野怪';
    effect = '此职业的' + ['物攻', '特攻', '速度'][c] + '从该基数开始，再加编号进度带来的个体成长。';
  } else if (group === 'ENEMIES' && a === 'bands') {
    unit = '点';
    effect = '用于由精灵编号推算该属性的基础能力和职业；会共同影响未设个体覆盖的野怪。';
  } else if (group === 'BOSS' && a === 'phases') {
    unit = '比例';
    effect = '守卫当前生命与最大生命的比值低于此值时切换阶段，HUD 刻度同步移动。';
    risk = '两个阶段线过近时可在一次高伤害后跨过整段阶段。';
    related = ['BOSS.phases.' + (+b === 0 ? 1 : 0), 'BOSS.fury'];
  } else if (group === 'SITES' && a === 'normalPopulation') {
    unit = '个';
    effect = '开局按此基础数结合裁切面积、教育模式倍率及地形选址生成对应交互物。';
    risk = '基础数不是地图实放数，数量增加可能挤占其他点位。';
    related = ['SITES.educationFactor', 'SITES.educationCopies'];
  } else if (group === 'SFX_TUNING' || (group === 'COMBAT_VFX' && a.startsWith('burst'))) {
    unit = '倍';
    effect =
      '缩放每次爆散的粒子' +
      { burstLife: '寿命', burstSize: '显示尺寸', burstAmount: '数量' }[a] +
      '，命中判定独立计算。';
  } else if (group === 'LOADOUT' || readonly.has(key)) {
    status = 'readonly';
    condition =
      group === 'LOADOUT'
        ? '出战接口或默认资源标识。'
        : key.startsWith('COMBAT_VFX.')
          ? '内置图集和着色器使用固定格位。'
          : key.startsWith('BOSS.sound.')
            ? '音频实现没有读取此字段。'
            : key === 'TERRAIN.play'
              ? '地图中记录的参考半宽；实际边界由可行走半宽和墙带决定。'
              : key === 'ENEMIES.residentIndex'
                ? '固定的常驻候选索引属于内部选择约定。'
                : '内部采样或时间单位约定。';
  }
  if (effect === g[2] && risk === g[3]) {
    const expert = explainParameter({ key, label, unit: unit ?? domain(label, key, def).unit, scope, default: def });
    if (expert) {
      effect = expert.effect;
      risk = expert.risk;
      verify = expert.verify;
    } else {
      const contextual = guidance(group, p, label);
      if (contextual) [effect, risk] = contextual;
    }
  }
  const details = specific[key];
  if (details) {
    [effect, risk] = details;
    related = details[2].split(' ');
  }
  if (status === 'readonly') {
    apply = 'reference';
    risk = '此项只展示当前基准。' + condition;
  }
  const limit = domain(label, key, def);
  if (unit) limit.unit = unit;
  Object.assign(limit, overrides(key, def));
  const runtime = runtimeBalanceRange(key);
  if (runtime) {
    limit.min = Math.max(limit.min, runtime.min);
    limit.max = Math.min(limit.max, runtime.max);
    if (runtime.integer) limit.step = 1;
  }
  if (
    status === 'editable' &&
    riskLevel === 'medium' &&
    ['AUDIO', 'HUD_FEEDBACK', 'MINIMAP', 'ACTOR'].includes(group)
  )
    riskLevel = 'low';
  return {
    key,
    category,
    label,
    default: def,
    ...limit,
    scope,
    effect: !details && effect === g[2] ? label + '。' + effect : effect,
    risk,
    riskLevel,
    verify,
    apply,
    status,
    source: (['ITEMS', 'COMPANION', 'WILD'].includes(group) ? '' : 'Constants.ts → ') + consumer,
    related,
    condition,
  };
}

function overrides(key, def) {
  if (/^FOREST_VIEW\.sunDir[XYZ]$/.test(key)) return {min:-1,max:1,step:.01};
  if (/^FOREST_VIEW\.fog(Near|Far)$/.test(key)) return {min:0,max:2000,step:.1};
  if (key.startsWith('CLIP.')) return { min: 0.1, max: 8, step: 0.01 };
  if (/^SFX_TUNING\./.test(key)) return key.endsWith('.gain') ? { min: 0, max: 2 } : { min: 0.25, max: 4 };
  if (key === 'COMBAT_VFX.burstAmount') return { min: 0, max: 4 };
  if (/^COMBAT_VFX\.burst(Size|Life)$/.test(key)) return { min: 0.1, max: 4 };
  if (/^ITEMS\..+\.rarity$/.test(key)) return { min: 0, max: 4, step: 1 };
  if (/^ITEMS\..+\.max$/.test(key)) return { min: 1, max: 1000, step: 1 };
  if (/^DAMAGE_TABLE\./.test(key)) return { min: 0, max: 100, step: 0.05 };
  if (/^(COMPANION\.\d+|WEAPON_BASE\.\w+)\.cd$/.test(key)) return { min: 0.01, max: 600, step: 0.01 };
  if (/^(COMPANION\.\d+|WEAPON_BASE\.\w+)\.count$/.test(key)) return { min: 1, max: 256, step: 1 };
  if (key === 'MOTOR.gravity') return { min: 0.1, max: 250 };
  if (
    /^(FREE_SPOT\.(ringStep|stride)|WEAPON\.(terrainProbe|laneStep|cellSize)|ENEMIES\.(losStep|gridCell|propCell))$/.test(
      key,
    )
  )
    return { min: 0.05, max: 100 };
  if (/^(MOTOR.maxStepTime|ENEMIES.tick|WEAPON.maxDt)$/.test(key)) return { min: 0.001, max: 0.25, step: 0.001 };
  if (/^(ULTIMATE\.earth\.step|ULTIMATE\.storm\.interval|BOSS\.pool\.tick|BOSS\.exhaustionDouble)$/.test(key))
    return { min: 0.01, max: 600, step: 0.01 };
  if (key === 'ENEMIES.cardPeriod.0' || key === 'ENEMIES.cardPeriod.1') return { min: 1, max: 3600 };
  if (key === 'AUDIO.noiseSeconds') return { min: 0.01, max: 10 };
  if (
    key === 'TERRAIN.play' ||
    key === 'TERRAIN.gridHalfSize' ||
    key === 'TERRAIN.walkLimit' ||
    key === 'TERRAIN.wallStart' ||
    key === 'TERRAIN.wallEnd'
  )
    return { min: 1, max: 166 };
  if (key === 'CAMERA.probes' || key === 'PAD.directions' || key === 'FREE_SPOT.spokes')
    return { min: 1, max: 256, step: 1 };
  if (/^ACTOR\.(trainerWalkRate|companion(Idle|Walk|Attack)Rate)$/.test(key)) return { min: 0.1, max: 8, unit: '倍' };
  if (/^REWARDS\.quiz(Altar|Chest)$/.test(key)) return { min: 1, max: 100, step: 1 };
  if (
    /^COMBAT_VFX\.(add|norm|groundN?|rings|beams|projectiles|glyphs|numbers|gems)$|^ENEMIES\.(cap|slots|shotCap)$|^WEAPON.projectileSlots$|^XP_ORBS.capacity$/.test(
      key,
    )
  )
    return { min: 1, max: Math.max(4000, def * 4), step: 1 };
  if (key === 'COMBAT.critChance' || key === 'BOSS.fury' || key.startsWith('BOSS.phases.') || key === 'REWARDS.berry')
    return { min: 0, max: 1, step: 0.01 };
  return {};
}
const fields = Object.entries(baseline).map(([k, v]) => field(k, v));
function reference(key, label, value, unit, scope, effect, risk, source) {
  return {
    key,
    category: '资源与技术契约',
    label,
    default: value,
    unit,
    min: value,
    max: value,
    step: 0,
    scope,
    effect,
    risk,
    riskLevel: 'medium',
    verify: '对照本地源资产与实际显示，必要时重新导入并回归检查。',
    apply: 'reference',
    status: 'readonly',
    source,
    related: [],
    condition: '由已交付的资源决定。',
  };
}
fields.push(
  reference(
    'SOURCE.seed',
    '森林原始种子',
    1234,
    '编号',
    '森林原始导出',
    '决定高度、地物、池塘及路线的输入基准。',
    '更换种子需要重新离线导出和验收地图。',
    'tools/map-export/out/forest_1234_raw.json',
  ),
);
for (const c of companions) {
  const path = 'bundles/companions/' + c.no + '/animations.json';
  const directions = json(path).directions;
  for (const action of ['idle', 'walk', 'attack']) {
    const times = directions.S.clips[action].frames.map((frame) => frame.duration_ms);
    const total = times.reduce((a, b) => a + b, 0);
    const ref = reference(
      'ANIMATION.' + c.no + '.' + action,
      c.name + ' · ' + { idle: '待机', walk: '行走', attack: '攻击' }[action] + '原始时长',
      total,
      '毫秒',
      c.name + '的正面动作',
      '正面动作按素材逐帧播放，各帧时长为 ' + times.join('、') + ' 毫秒。显示速率可用动作倍率调整。',
      '提高播放速率不会缩短技能的实际冷却，画面和出手节奏可能脱节。',
      'assets/' + path,
    );
    ref.related = [
      'CLIP.' + c.no + '.' + action + 'Rate',
      'ACTOR.companion' + { idle: 'Idle', walk: 'Walk', attack: 'Attack' }[action] + 'Rate',
    ];
    fields.push(ref);
  }
}
const fieldByKey = new Map(fields.map((f) => [f.key, f]));
export function getCatalog() {
  return { version: 1, fields, companions };
}
export function resolveValues(snapshot = empty) {
  return resolveBalanceValues(snapshot, items, roster, vfx);
}
const ordered = [
  'HUD_FEEDBACK.dangerBands',
  'HUD_FEEDBACK.streakSteps',
  'REWARDS.priceBands',
  'ENEMIES.unlockAt',
  'ENEMIES.alphaAt',
  'ENEMIES.hordesAt',
  'ENEMIES.totemsAt',
];
export function validateSnapshot(snapshot) {
  const errors = validateBalance(snapshot, items, roster, vfx),
    warnings = [];
  if (!snapshot?.values || typeof snapshot.values !== 'object' || Array.isArray(snapshot.values))
    return { ok: false, errors, warnings };
  for (const [key, val] of Object.entries(snapshot.values)) {
    const f = fieldByKey.get(key);
    if (!f || !Number.isFinite(val)) continue;
    if (f.status === 'readonly') errors.push(f.label + '为只读字段。');
    else if (val < f.min || val > f.max)
      errors.push(f.label + '超出可调范围 ' + f.min + ' 至 ' + f.max + ' ' + f.unit + '。');
    else if (f.step === 1 && !Number.isSafeInteger(val)) errors.push(f.label + '须为整数。');
    if (val !== f.default && f.riskLevel === 'high') warnings.push(f.label + '：' + f.risk);
  }
  if (errors.length) return { ok: false, errors: [...new Set(errors)], warnings };
  const v = resolveValues(snapshot),
    gt = (a, b) => v[a] > v[b];
  if (
    !(
      v['TERRAIN.wallStart'] < v['TERRAIN.wallEnd'] &&
      v['TERRAIN.wallEnd'] <= v['TERRAIN.gridHalfSize'] &&
      v['TERRAIN.walkLimit'] < v['TERRAIN.gridHalfSize']
    )
  )
    errors.push('地形需满足墙起升距离 < 墙顶距离 ≤ 网格半宽，且可行走区在网格内。');
  if (v['ENEMIES.residentIndex'] >= v['ENEMIES.residentInterval']) errors.push('常驻物种槽位需小于常驻抽样间隔。');
  if (v['TERRAIN.play'] > v['TERRAIN.gridHalfSize']) errors.push('交互物参考区域半宽不能超过地图网格半宽。');
  if (v['TERRAIN.rampFeather'] <= 0 || v['TERRAIN.rampSlope'] <= 0) errors.push('坡道边缘过渡宽度和坡度必须大于零。');
  if (v['MOTOR.deepDepth'] <= v['MOTOR.shallowDepth']) errors.push('深水阈值必须高于浅水阈值。');
  for (const name of ordered) {
    const seq =
      name === 'REWARDS.priceBands'
        ? C.REWARDS.priceBands.map((_, i) => v[name + '.' + i + '.0'])
        : Object.keys(baseline)
            .filter((k) => k.startsWith(name + '.'))
            .map((k) => v[k]);
    if (seq.some((val, i) => i > 0 && val < seq[i - 1]))
      errors.push((fieldByKey.get(name + '.0')?.label ?? '宝箱价格') + '的分档值必须从小到大排列。');
  }
  for (const name of ['fog', 'storm', 'eclipse'])
    if (!gt('ENCOUNTER_LOOK.' + name + '.far', 'ENCOUNTER_LOOK.' + name + '.near'))
      errors.push('天气的远雾界必须大于近雾界。');
  if (
    Object.keys(snapshot.values).some((k) => /^(MOTOR\.(jump|gravity)|TERRAIN\.jumpableHeight)$/.test(k)) &&
    v['MOTOR.jump'] ** 2 / (2 * v['MOTOR.gravity']) < 1.5
  )
    warnings.push('基于平地、无额外加成的计算，跳高低于原验收的 1.5 米矮台。');
  if (v['WEAPON.projectileSlots'] > v['COMBAT_VFX.projectiles'])
    warnings.push('有效弹道槽超过可绘制弹体数；满负荷时可能出现看不见的攻击。');
  if (gt('ENEMIES.hordesAt.2', 'BOSS.deadline')) warnings.push('末次敌潮排在守卫自动唤醒之后。');
  return { ok: errors.length === 0, errors: [...new Set(errors)], warnings: [...new Set(warnings)] };
}

function metrics(v) {
  const get = (k) => v[k];
  const maxHp = get('REWARDS.hp'),
    cage = get('REWARDS.cageBase') + get('REWARDS.stage') * get('REWARDS.cagePerStage');
  const stage = get('REWARDS.stage'),
    priceRatio = get('REWARDS.chestBase') / get('REWARDS.rockPriceUnit');
  const floor = Math.round(get('REWARDS.rockMin') * Math.max(stage, priceRatio)),
    ceil = Math.round(get('REWARDS.rockMax') * Math.max(stage, priceRatio));
  const coinsNeeded = Math.max(0, cage - get('REWARDS.startGold'));
  const rocks = (income) => (coinsNeeded === 0 ? 0 : income > 0 ? Math.ceil(coinsNeeded / income) : null);
  return [
    [
      'jumpHeight',
      '平地理论跳高',
      n(get('MOTOR.jump') ** 2 / (2 * get('MOTOR.gravity'))),
      '米',
      '起跳速度² ÷ (2 × 重力)，假设未涉水且从静止地面起跳。',
    ],
    [
      'shallowRun',
      '浅水跑速',
      n(get('MOTOR.run') * get('MOTOR.shallowSpeed')),
      '米/秒',
      '空背包时的平地跑速 × 浅水倍率。',
    ],
    ['deepRun', '深水跑速', n(get('MOTOR.run') * get('MOTOR.deepSpeed')), '米/秒', '空背包时的平地跑速 × 深水倍率。'],
    [
      'berry',
      '浆果基础回血',
      n(maxHp * get('REWARDS.berry')),
      '点',
      '无装备时的最大生命 × 浆果恢复比例，实际治疗量受已损生命限制。',
    ],
    ['cageCost', '首只笼子价格', cage, '金币', '基础费用 + 每阶段增价 × 阶段。'],
    [
      'rockGoldMin',
      '开局每块碎石最低收入',
      floor,
      '金币',
      '尚未开箱、无金币加成时，随机下限 × 阶段或价格折算两者中的较大值，再取整。',
    ],
    ['rockGoldMax', '开局每块碎石最高收入', ceil, '金币', '尚未开箱、无金币加成时按随机上端推算。'],
    [
      'rocksBest',
      '开首笼最快所需碎石',
      rocks(ceil),
      '块',
      '按每块都取最高金币估算，扣除开局金币。无收益且有缺口时无法靠碎石达成。',
    ],
    [
      'rocksWorst',
      '开首笼保守所需碎石',
      rocks(floor),
      '块',
      '按每块都取最低金币估算，期间没有开箱、额外消费或收益。',
    ],
    [
      'nextLevel',
      '从一级升到二级',
      Math.round(get('REWARDS.xpBase') + get('REWARDS.xpPerLevel') + 1),
      '经验',
      '空背包下，基础值 + 一级的线性成长 + 1 的成长指数次方。',
    ],
    [
      'chainMembers',
      '共享连锁模板的搭档数',
      companions.filter((c) => c.archetype === 'chain').length,
      '只',
      '包括单只设有覆盖的搭档；只有继承字段会同步改变。',
    ],
    [
      'catCd',
      '电纹猫未加成施放间隔',
      n(Math.max(get('WEAPON.cooldownFloor'), get('COMPANION.174.cd'))),
      '秒',
      '174 号搭档继承或覆盖后的冷却，与全局冷却下限取较大值。',
    ],
  ];
}
export function describeChanges(snapshot, against = empty) {
  const old = resolveValues(against),
    now = resolveValues(snapshot);
  const keys = new Set([...Object.keys(against.values), ...Object.keys(snapshot.values)]);
  const changes = Array.from(keys)
    .filter(
      (k) =>
        fieldByKey.has(k) &&
        (now[k] !== old[k] || Object.hasOwn(snapshot.values, k) !== Object.hasOwn(against.values, k)),
    )
    .map((key) => {
      const { label, scope, risk, riskLevel, apply } = fieldByKey.get(key);
      return { key, label, before: old[key], after: now[key], scope, risk, riskLevel, apply };
    });
  const dependent = {
    jumpHeight: ['MOTOR.jump', 'MOTOR.gravity', 'TERRAIN.jumpableHeight', 'BOSS.wave.jump'],
    shallowRun: ['MOTOR.run', 'MOTOR.shallowSpeed'],
    deepRun: ['MOTOR.run', 'MOTOR.deepSpeed'],
    berry: ['REWARDS.berry', 'REWARDS.hp'],
    cageCost: ['REWARDS.stage', 'REWARDS.cageBase', 'REWARDS.cagePerStage'],
    nextLevel: ['REWARDS.xpBase', 'REWARDS.xpPerLevel', 'REWARDS.xpPower'],
    chainMembers: fields
      .filter((f) => f.key.startsWith('WEAPON_BASE.chain.') || f.key.startsWith('COMPANION.174.'))
      .map((f) => f.key),
    catCd: ['WEAPON_BASE.chain.cd', 'COMPANION.174.cd', 'WEAPON.cooldownFloor'],
  };
  const gold = ['REWARDS.rockMin', 'REWARDS.rockMax', 'REWARDS.rockPriceUnit', 'REWARDS.stage', 'REWARDS.chestBase'];
  dependent.rockGoldMin = gold;
  dependent.rockGoldMax = gold;
  dependent.rocksBest = [...gold, ...dependent.cageCost, 'REWARDS.startGold'];
  dependent.rocksWorst = dependent.rocksBest;
  const prev = metrics(old);
  return {
    changes,
    metrics: metrics(now).map(([key, label, after, unit, explanation], i) => ({
      key,
      label,
      before: prev[i][2],
      after,
      unit,
      explanation,
      related: dependent[key],
    })),
  };
}
