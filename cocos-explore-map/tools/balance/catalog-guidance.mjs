// A field is described in terms of its consumer, timing and the most relevant failure mode.
export function guidance(group, path, label) {
  const [a, b] = path;
  const is = (...xs) => xs.includes(a);
  if (group === 'TERRAIN') {
    if (/wall|Lift/.test(a))
      return [
        '重建边缘墙时用「' + label + '」确定抬升的区间或上下界，墙体高度沿原始噪声插值。',
        '起升位置侵入可行走区会封住路线，墙太低可能破坏裁切边界的视觉封闭。',
      ];
    if (/ramp|Plateau|Step/.test(a))
      return [
        '从出生点洪泛检查地面连通性，再按「' + label + '」选择或塑造需要重新接通的台地。',
        '门槛或坡道条件过严时可能找不到合适端点，生成器会报告失败。',
      ];
    if (/propTop|landmarkTop/.test(a))
      return [
        '为对应地物写入地面以上的碰撞顶；只有角色脚底高于碰撞顶才可越过。',
        '设得比可见地物矮会穿过树干或地标，过高会出现看不见的阻挡。',
      ];
    if (a === 'pondExtent')
      return [
        '水域有效半径等于池塘源半径乘此值，参与地图截取选择与运行时入水判定。',
        '扩大判定圆后，原本完整的池塘可能无法同时落在裁切框内。',
      ];
    return [
      '用「' + label + '」选择能容纳出生点、三条路线和完整池塘的地形截取窗口。',
      '超出原始网格、要求范围过小或平移不足时，地图生成会失败。',
    ];
  }
  if (group === 'ENEMIES') {
    if (
      is(
        'rateBase',
        'rateLinear',
        'ratePower',
        'rateCurve',
        'bankSeconds',
        'bankFloor',
        'spawnRateLimit',
        'allowanceSeconds',
        'bstCost',
      )
    )
      return [
        '「' + label + '」参与刷怪预算或吞吐计算。导演需要同时有预算、名额和合规落点才会生成敌人。',
        '调高预算后，若已达到目标在场数，画面中的敌人不会继续同比增加；空场后可能集中补怪。',
      ];
    if (is('baseTarget', 'targetLinear', 'targetQuadratic', 'hordeOverflow', 'slots', 'secondsPerMinute'))
      return [
        '「' + label + '」影响随时间增长的目标密度、槽位容量或时间换算。在场数受常规上限及事件类型制约。',
        '满池时正常波次和护卫会争用名额，增加数量需复测浏览器帧耗。',
      ];
    if (/At$|Between$|Period$|lastCard|noElites|miniUntil|earlyHordeEnd/.test(a))
      return [
        '「' + label + '」按本局经过的秒数安排抽卡、解锁或事件。',
        '多个事件调到同一时刻会叠波，晚于守卫时刻的事件可能来不及体验。',
      ];
    if (/Weight|Card|resident|Pool|lateChance|bands|bstBase|bstSpan|individualGrowth|unlockAt/.test(a))
      return [
        '「' + label + '」改变野怪候选、职业分配、能力曲线或抽卡权重；已有个体覆盖优先。',
        '可选物种或出现分布会改变，单局可能看不出概率变化，需在相同阶段比较抽取记录。',
      ];
    if (/shot|Shot|los|ranged|retreat|strafe|enemyMuzzle|targetChest|Attack|blockedRetry/.test(a))
      return [
        '远程攻击按「' + label + '」决定距离、瞄准、发射或重试。',
        '攻击距离与弹速、寿命不匹配时，敌人会开火但弹体在到达前消失。',
      ];
    if (/charge|Rush|Leap|Slam|Ring|ringMin|ringMax/.test(a))
      return [
        '「' + label + '」约束对应的移动、出招或环形候选空间，最终还要通过地形与碰撞判定。',
        '空间过窄会找不到落点，过快或过近的攻击会压缩躲避时间。',
      ];
    if (/support|Support|heal|shield|Heal|Shield|Aid/.test(a))
      return [
        '支援单位按「' + label + '」选择友方并结算治疗或护盾，普通与特殊阶级分别计算。',
        '多只辅助单位可互相延长存活，导致挑战波次迟迟无法清完。',
      ];
    if (/weather|storm/.test(a))
      return [
        '在对应随机天气事件期间，用「' + label + '」安排增援、落雷命中或持续时间。',
        '增援与落雷重叠时会显著增加局部危险；过短预警可能无法躲开。',
      ];
    if (/Lod|lodStep|flash|squash|Pose|deathTime|hovering|wetHeight|bodyWidth|bodyHeight/.test(a))
      return [
        '敌方单位的渲染与动作反馈采用「' + label + '」。',
        '视觉更新或尺寸与物理碰撞不一致时，会误判距离；细节开销随敌人数叠加。',
      ];
    if (/hp|toughness|speed|damage|Divisor|xp|bst|Growth|Radius|radius/.test(a))
      return [
        '生成敌方个体时，将「' + label + '」与个体能力、出现时刻和阶级倍率共同结算。',
        '晚期与精英的最终数值会放大基准变化，也可能被速度或体型上限截断。',
      ];
    if (/Cap|Count|swarms|stampedes|weatherBatch|miniCall/.test(a))
      return [
        '「' + label + '」限制对应遭遇每批或同时可出现的单位。',
        '数量提高后可能占满敌人名额，持续增援会延长清场时间。',
      ];
  }
  if (group === 'BOSS' && path.length > 1 && a !== 'sound' && a !== 'phases') {
    if (/warn|stagger|repeat|cooldown|time|duration|life|tick/i.test(b ?? ''))
      return [
        '守卫按「' + label + '」排定本次招式的预警、命中或下一次出手。',
        '间隔缩短或持续变长会使危险区叠加；检查玩家看到预警后还来不来得及移动。',
      ];
    if (/power|fraction/i.test(b ?? ''))
      return [
        '这类守卫招式命中时按「' + label + '」结算，仍受玩家护甲与受击保护影响。',
        '密集连击的总掉血量可能远大于单击，持续地面伤害尤其明显。',
      ];
    return [
      '守卫发动该招式时，「' + label + '」决定这一轮的分布、移动或命中几何。',
      '视觉预警与真正安全空隙会改变，可能出现无法靠普通移动或跳跃躲开的组合。',
    ];
  }
  if (group === 'BOSS') {
    if (/intro|orbit|banner|Label|sound/.test(a))
      return [
        '守卫出场或提示播放时使用「' + label + '」，直接影响玩家看到或听到事件的方式。',
        '时长或幅度太大会遮住战场信息，过短可能错过提示。',
      ];
    if (/escort|Escorts/.test(a))
      return [
        '「' + label + '」作用于守卫护卫的波次、可用名额或出生位置。',
        '快速反复召援会占住场地或敌人槽位，拖长守卫战。',
      ];
    if (/exhaustion|fightSeconds/.test(a))
      return [
        '守卫持续作战后按「' + label + '」决定疲惫开始及易伤增长。',
        '过早或过陡的易伤会令后续阶段一击即过，太晚会拖长战斗。',
      ];
  }
  if (group === 'WEAPON') {
    if (/projectileSlots|cellSize|maxDt|terrainProbe/.test(a))
      return [
        '弹道模拟按「' + label + '」分配实例或划分每次命中检查。',
        '过粗可能漏判高速弹道，过细会显著增加 1080p 满池场景的耗时。',
      ];
    if (/knock|pullRate|bossPullRate/.test(a))
      return [
        '命中后按「' + label + '」推动或牵引敌人，守卫另有抗性。',
        '位移变强可能把敌人推出下一击范围；定身或高抗目标反馈较弱。',
      ];
    if (/cooldown|retry|Retry|Warmup|warmup|beamTick|skyWarning/.test(a))
      return [
        '自动技能调度使用「' + label + '」决定何时可以开始、重试或再次产生伤害。',
        '缩短间隔会增加同一秒内的技能判定和特效，低帧率设备更敏感。',
      ];
    if (/trail/.test(a))
      return [
        '按「' + label + '」分配连续飞弹尾迹的采样时刻。',
        '尾迹可能过密遮挡本体，或变得断续；飞行判定本身由弹道参数控制。',
      ];
  }
  if (group === 'XP_ORBS') {
    if (/merge|capacity/.test(a))
      return [
        '击杀掉落经验后，按「' + label + '」决定保留独立晶体或并入附近的既有晶体。',
        '晶体扎堆时合并会改变可见数量与分布，核对的是经验总量。',
      ];
    if (/magnet|collect|pickup|target|Response/.test(a))
      return [
        '玩家接近后，「' + label + '」决定何时开始吸附、飞向哪里或什么时候正式入账。',
        '触发半径太大可能无需靠近敌群就能升级，过小会留下难以拾取的经验。',
      ];
    return [
      '经验晶体离开敌人位置后，「' + label + '」参与初抛、落地或停稳运动。',
      '晶体可能飞出可行走区或停留太久，让可见掉落难以收取。',
    ];
  }
  if (group === 'SITES' || group === 'PAD') {
    if (/Radius|reach|altars|radius|footHeight/.test(a))
      return [
        '「' + label + '」决定玩家脚下或交互目标进入触发判定的距离。',
        '多个触发范围重叠时可能优先命中相邻目标；太小会站在模型旁也无法触发。',
      ];
    if (group === 'PAD' && /cooldown|duration|Speed|Height/.test(a))
      return [
        '踏上蘑菇后按「' + label + '」推进弹射和再次触发的时机。',
        '弧线和落地速度配合不当会穿过坡面，或落在下一个障碍内。',
      ];
    return [
      '生成开局点位时，「' + label + '」参与候选数、间距、地面可用性或摆放评分。',
      '生成目标数量不能保证全部落地，候选太少或避让太严格会减少实际数量。',
    ];
  }
  if (group === 'HUD_FEEDBACK')
    return [
      /streak/.test(a)
        ? '「' + label + '」影响连续击杀的展示门槛或延续时间。'
        : /danger|Danger/.test(a)
          ? '「' + label + '」把当前危险值换算为屏幕上的档位与危险条。'
          : '「' + label + '」决定 HUD 反馈出现的时间、长度或阈值。',
      '阈值太近会反复换档；显示时长太短会使玩家错过反馈。',
    ];
  if (group === 'MINIMAP')
    return [
      '「' + label + '」影响小地图上的可视范围、重绘频率或标记位置。',
      '标记可能重叠或被圆盘边缘裁去；刷新过密时应对照满场帧率。',
    ];
  if (group === 'AUDIO')
    return [
      '音频节点按「' + label + '」调整当前总线、声源包络或播放时序。',
      '过短的过渡会产生突变，密集命中或切换曲目时更明显。',
    ];
  if (group === 'ULTIMATE')
    return [
      path.length > 1
        ? '对应属性的大招使用「' + label + '」控制这一击的范围、时序或强度。'
        : '「' + label + '」参与大招的积蓄、命中强度或无伤窗口。',
      '更大范围和更密集的命中可快速清场，改变后续的大招充能与经验节奏。',
    ];
  if (group === 'REWARDS' && /price|Price/.test(a))
    return [
      '「' + label + '」影响已开宝箱数换算出的价格，并间接影响后续碎石金币。',
      '后段价格增长过快时，少数石头即可收获大量金币；务必在开过多只箱子后再验证。',
    ];
  if (group === 'REWARDS' && /rare|rarity|luck|Luck|Offers|offers|blessingScale/.test(a))
    return [
      '「' + label + '」参与生成本次稀有度、候选奖励或祝福强度。',
      '单次抽取波动较大，需要固定等级与幸运值，比较多轮抽取或重复祝福。',
    ];
  return null;
}
