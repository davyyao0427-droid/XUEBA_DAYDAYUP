// Labels describe the consumer of each setting. The key is also displayed to aid source tracing.
export const words = {};
function define(text) {
  for (const token of text.trim().split(/\s+/)) {
    const [key, label] = token.split('=');
    if (!label) throw new Error('缺少参数中文名 ' + key);
    words[key] = label;
  }
}
define(`
walkLimit=可行走区半宽 play=边界参考半宽 gridHalfSize=地形网格半宽 maxShift=截图中心最大平移 wallStart=悬崖起升距离 wallEnd=悬崖升至墙顶距离 minWallLift=最低墙顶抬升 maxWallLift=最高墙顶抬升 pondExtent=水域判定半径倍率 jumpableHeight=可跳障碍高度分界 propTop=高障碍碰撞高度 landmarkTop=地标碰撞高度 maxStep=连通性判定高度差 minPlateau=需补坡的最小格数 rampPasses=最多补坡条数 rampSearch=坡道端点搜索距离 minRampRun=坡道最短水平长度 rampSlope=坡道最大坡度 rampWidth=坡道中心宽度 rampFeather=坡道边缘过渡宽度 rampMarginCells=坡道边缘留白格数 rampOverhang=坡道端点延伸
fov=默认视野角 fovMin=可选最小视野角 fovMax=可选最大视野角 near=近端距离 far=远端距离 pitch=默认俯仰角 minPitch=最低俯仰角 maxPitch=最高俯仰角 distance=初始跟随距离 minDistance=最近缩放距离 maxDistance=最远缩放距离 dragSensitivity=鼠标转镜灵敏度 keyboardOrbit=键盘绕转角速度 horizontalRate=水平跟随响应 verticalRate=垂直跟随响应 pivotHeight=跟随目标高度 eyeOffset=相机高度偏移 lookOffset=视线目标偏移 probes=探测次数 clearance=净空距离 riseRate=避障抬升响应 fallRate=避障回落响应 liftEpsilon=停止抬升的最小位移
toastLimit=同时提示条数 toastSeconds=提示停留时间 hpHold=损血残影保持时间 hpDecay=损血残影衰减速度 hpLow=低生命色阈值 hpMid=中生命色阈值 streakWindow=续连击时限 streakMinimum=显示连击门槛 streakSteps=连击里程碑 dangerScale=危险条显示倍率 dangerBands=危险等级分界 finalDangerSpan=最高危险档跨度 texelsPerMetre=地形每米纹素数 interval=间隔 diameter=小地图外径 radius=半径 markerRadius=普通标记半径 majorRadius=重点标记半径 markerInset=标记距边缘留白
shoveLimit=击退速度上限 shoveDecay=击退衰减率 contactPush=接触基础推力 contactRadiusGain=体型转推力倍率 maxExtraPush=额外推力上限 heavyPush=重击推力 walk=行走速度 run=奔跑速度 jump=起跳速度 gravity=重力加速度 step=步进高度 probe=探测距离 snap=贴地吸附距离 buffer=落地前跳跃缓存 maxStepTime=最大碰撞子步长 shallowDepth=浅水深度门槛 deepDepth=深水深度门槛 sink=深水下沉量 shallowSpeed=浅水移速倍率 deepSpeed=深水移速倍率 stuckTime=卡住恢复等待 stuckRatio=卡住移动达成率 retryTime=脱困重试时间 recoveryRate=脱困计时恢复速度
exits=通路探测方向数 exitLength=通路探测长度 stride=沿通路采样步距 probeRadius=探测半径 from=搜索起始半径 to=搜索终止半径 ringStep=逐圈搜索步距 spokes=每圈探测方向数 twist=相邻圈转角 maxRise=候选点最大高差 extraRadius=角色额外留白 flatNormalY=可站立法线门槛 waterMargin=避水留白
slot=跟随位置距离 angle=跟随方位偏角 arrive=跟随停止半径 gain=距离转追赶速度系数 speed=移动速度 sprint=按玩家速度追赶倍率 warpDistance=水平瞬移阈值 warpHeight=高差瞬移阈值 groundRate=垂直贴地响应 idleDelay=开始闲逛等待 minWait=两次闲逛最短间隔 maxWait=两次闲逛最长间隔 roamRadius=闲逛最大步距 roamSpeed=闲逛速度 roamArrive=闲逛停止半径 maxIdleDistance=闲逛离主人最远距离
lean=朝镜头倾斜量 cameraNudge=角色向镜头偏移 alphaCutoff=像素透明度裁切阈值 companionMetresPerPixel=搭档每像素显示高度 trainerTicksPerSecond=训练家帧时钟频率 airFrame=空中固定动作帧 shadowLift=阴影离地高度 shadowFalloff=离地后阴影缩小率 trainerShadow=训练家阴影大小 companionShadow=搭档阴影大小 trainerWalkRate=训练家步行动画速率 companionIdleRate=搭档待机动画速率 companionWalkRate=搭档行走动画速率 companionAttackRate=搭档攻击动画速率
seedXor=放置随机种子扰动 worldSeedXor=敌群随机种子扰动 worldInset=地图尺寸扣减量 referenceWorld=数量换算参考边长 educationFactor=教育模式数量倍率 educationCopies=教育模式重复份数 inner=出生点避让范围 outerMargin=外围留白 bossMin=祭坛离中心最小比例 bossMax=祭坛离中心最大比例 candidates=评分候选点数 boundsMargin=边界留白 normalProbe=坡面探测距离 flat=可用坡面法线门槛 dryMargin=水面安全留白 sideProbe=周边坡面探测距离 sideNormal=周边法线门槛 normalPopulation=基础摆放数 landmarkMargin=地标留白 same=同类摆放间距权重 group=同组摆放间距权重 defaultRadius=默认交互半径 reach=互动距离余量 rockRadius=石头互动半径 bossRadius=守卫祭坛互动半径 portalRadius=传送门互动半径 curseRadius=诅咒互动半径 challengeRadius=挑战点互动半径 altars=祭坛触发半径 challengeOffset=挑战宝箱生成偏移 pickupRadius=掉落物拾取半径
attempts=最多选址次数 margin=边缘留白 spacing=最小间距 clear=落点净空 directions=跳向候选数 approach=起跳点靠近距离 lip=台地边缘探测距离 minRise=目标最小落差 maxRise=目标最大高差 inset=落点向内偏移 footHeight=踩中时容许脚高 cooldown=冷却时间 duration=持续时间 arcHeight=抛物线额外高度 landingSpeed=落地竖直速度
hp=训练家初始生命 stage=关卡阶段 quizChest=宝箱答题数 quizAltar=祭坛答题数 offers=每次候选数 goldOffers=金色祭坛候选数 goldPicks=金色祭坛可选次数 berry=浆果恢复生命比例 rockChance=碎石道具掉落概率 rockMin=碎石金币随机下限 rockMax=碎石金币随机上限 chestBase=宝箱价格基数 rockPriceUnit=宝箱价格折算碎石金币的单位 priceGrowth=宝箱价格增长倍率 priceLateGrowth=后段价格增长倍率 priceLateStart=后段价格起始箱数 cageBase=开笼基础金币 cagePerStage=每阶段开笼加价 research=释放精灵所得研究度 cageXp=开笼所得升级经验比例 greedDifficulty=贪婪难度倍率 greedBonus=贪婪经验与金币倍率 curseEnemies=诅咒敌群数量倍率 curseDifficulty=诅咒难度倍率 chestDifficulty=诅咒宝箱难度倍率 ambushBase=伏击基础敌人数 ambushPerStage=伏击每阶段增加敌人数 challengeBase=挑战基础敌人数 challengePerStage=挑战每阶段增加敌人数 altarWaves=祭坛增援数量 chestRareBase=宝箱稀有奖励基础概率 chestRareCap=宝箱稀有奖励概率上限 rare=稀有道具最低档位 priceStep=开箱计数价格增量 priceDivisor=价格增量除数 priceBands=分段开箱加价 xpBase=升级基础经验 xpPerLevel=升级线性增长 xpPower=升级幂指数 rarityWeights=掉落权重 rarityLevelGates=稀有度解锁门槛 chestLuck=开箱额外幸运 luckLevelDivisor=幸运折算等级除数 blessingScale=祝福强度倍率
capacity=容量 mergeAfter=合并启动数量 mergeRadius=经验晶体合并半径 mergeSamples=合并候选采样数 lift=初始离地高度 groundClearance=落地显示高度 launchMin=初始竖直速度下限 launchMax=初始竖直速度上限 driftMin=初始水平速度下限 driftMax=初始水平速度上限 drag=空气阻尼 bounce=反弹系数 restSpeed=静止速度阈值 restHorizontalSq=静止水平速度平方门槛 pickupRange=开始吸附距离 targetLift=吸附终点离地高度 magnetDelay=开始吸附前等待 collectRange=收取经验距离 magnetSpeed=吸附基础速度 magnetGain=吸附距离增速系数 velocityResponse=吸附速度响应
stab=同属性伤害倍率 critChance=基础暴击率 critDamage=暴击伤害倍率 armorScale=护甲公式常数 hitProtection=命中后保护时间 dodgeProtection=闪避后保护时间 incomingTypeMin=玩家受属性伤害倍率下限 incomingTypeMax=玩家受属性伤害倍率上限 maximumHit=单次伤害数值保险上限
cell=图集单格边长 columns=图集列数 rows=图集行数 shapes=内置图形数 add=发光粒子容量 norm=普通粒子容量 ground=发光贴地粒子容量 groundN=普通贴地粒子容量 beams=光束实例容量 rings=地环实例容量 projectiles=弹体绘制容量 glyphs=浮字字符容量 numbers=浮字组容量 particleFadeIn=粒子淡入占寿命比例 particleFadeOut=粒子淡出占寿命比例 particleFadePower=粒子淡出曲线指数 numberLife=伤害浮字寿命 numberRise=伤害浮字上升速度 numberDrag=伤害浮字阻尼 groundLift=贴地特效高度 lightningJitter=闪电偏折系数 gems=经验晶体绘制容量
damage=基础伤害 cd=施放冷却 count=每轮数量 area=作用范围 duration=持续时间 range=目标搜索范围 atk=物攻能力值 spa=特攻能力值 spe=速度能力值 bst=综合能力值 unlockAt=进入刷怪池时间
`);
define(`
cap=常态敌人上限 slots=敌人数据槽数 hordeOverflow=大型敌潮额外名额 baseTarget=基础敌群目标数 targetLinear=敌群目标数线性增长 targetQuadratic=敌群目标数二次增长 secondsPerMinute=刷怪曲线每单位时长 rateBase=初始预算增长率 rateLinear=预算线性增长 ratePower=预算增长指数 rateCurve=预算曲线系数 bankSeconds=可积攒预算秒数 bankFloor=预算池最低容量 spawnRateLimit=刷怪吞吐限制 allowanceSeconds=刷怪配额计时窗口 initialCards=初始卡片数 bstCost=能力值折算刷怪价格除数 oldWeight=旧卡权重衰减 newWeight=新卡抽取权重 cardPeriod=新卡抽取间隔 lastCard=最后抽卡时刻 residentInterval=常驻物种抽样间隔 residentIndex=常驻物种槽位 latePoolAt=扩展物种池开启时间 lateChance=选择后期物种池概率 noElitesUntil=允许刷精英的最早时间 eliteChance=基础精英概率 elitePerMinute=每分钟精英概率增量 eliteDifficulty=难度对精英概率增幅 hpBase=基础生命 hpBst=能力值生命加成 hpLinear=生命线性增长 hpKnee=生命曲线转折时间 hpCurve=转折后生命增幅 toughnessBase=基础强韧倍率 toughnessEarly=初期强韧倍率 toughnessEnd=强韧过渡结束时刻 damageGrowth=每分钟伤害增长 speedGrowth=每分钟移速增长 speedCap=时间移速增幅上限 speedBase=基础移速 speedStatDivisor=速度能力值折算除数 speedLimit=基础速度上限 damageBase=伤害基数 attackDivisor=物攻折算除数 specialDivisor=特攻折算除数 xpDivisor=能力值折算经验除数 xpToughness=强韧折算经验比例 bodyWidth=模型基础宽度 bodyHeight=模型基础高度 bodyRadius=基础碰撞半径 minRadius=体型半径下限 maxRadius=体型半径上限 ranks=敌人强度 bands=属性能力分布 bstBase=种族综合能力基数 bstSpan=种族综合能力跨度 individualGrowth=进度带来的个体能力增量 roleStats=职业战斗能力
ringMin=刷怪环内半径 ringMax=刷怪环外半径 samples=刷怪落点尝试数 spawnInset=刷怪边界留白 normalY=可刷怪地面法线门槛 propCell=障碍索引网格尺寸 tick=逻辑步长 gridCell=邻敌索引网格尺寸 acceleration=速度跟随响应 knockDrag=击退速度阻尼 separation=敌人分离力 rangedRadius=远程敌人攻击距离 retreatRadius=远程敌人后撤距离 strafeRadius=远程敌人横移距离 strafeFactor=横移速度倍率 losStep=视线射线步距 losMargin=视线避障余量 firstAttack=首次攻击等待 rangedCooldown=远程攻击冷却 blockedRetry=视线受阻重试时间 enemyMuzzle=敌弹发射高度 targetChest=瞄准训练家胸口高度 shotSpeed=敌弹速度 shotLife=弹体寿命 shotRadius=弹体碰撞半径 shotDamage=弹体伤害倍率 shotPose=远程出手动作时间 shotHeight=弹体命中垂直容差 shotCap=敌弹同时存活上限 chargeRadius=冲锋启动距离 chargeWarn=冲锋预警时间 chargeWindSpeed=蓄力移动倍率 chargeTime=冲锋持续时间 chargeSpeed=冲锋速度倍率 chargeRecovery=冲锋后恢复时间 chargeNext=再次冲锋间隔 firstSupport=首次支援等待 supportEvery=支援间隔 supportRadius=支援半径 supportCount=每次支援目标上限 heal=普通单位治疗比例 shield=普通单位护盾比例 shieldCap=普通单位护盾上限 specialHeal=特殊单位治疗比例 specialShield=特殊单位护盾比例 specialShieldCap=特殊单位护盾上限 specialAidWait=特殊单位重复受援间隔 waterFast=擅水移速倍率 waterSlow=不擅水移速倍率 swimDepth=游泳深度门槛 wadeDepth=深涉水门槛 wetHeight=涉水模型高度 flashFade=受击闪白衰减 squash=受击压扁强度 squashFade=形变恢复速率 hitStun=受击硬直时间 knockEvery=击退触发间隔 knock=基础击退力 knockSpeed=击退基础速度 knockSpeedCap=击退速度增幅上限 heavyKnock=重型单位击退倍率 eliteKnock=精英击退倍率 fixedKnock=固定单位击退倍率 deathTime=死亡动作时间 contactPose=接触攻击动作时间
alphaAt=首领登场时刻 hordesAt=敌潮到来时刻 elitesAt=精英波次时间 totemsAt=图腾登场时刻 summonerAt=召唤者登场时刻 randomBetween=随机事件时间窗口 alphaRing=首领生成距离 summonerRing=召唤者生成距离 earlyHordeEnd=早期敌潮结束时间 swarms=虫潮敌人数 swarmRing=虫潮生成距离 swarmHp=虫潮敌人生命倍率 stampedes=奔袭敌人数 stampedeHp=奔袭敌人生命倍率 stampedeDamage=奔袭敌人伤害倍率 stampedeSpeed=奔袭敌人速度倍率 stampedeWidth=奔袭阵形宽度 stampedeSpacing=奔袭阵形间距 stampedeDepth=奔袭阵形纵深 stampedeBack=奔袭起点后退距离 eliteWaveCount=精英波次数量 challengeRing=挑战波次生成距离 altarRing=祭坛波次生成距离 ambushRing=伏击波次生成距离 waveStep=波次逐只生成间隔 challengeLead=挑战启动等待 waveRetry=波次落点重试间隔 miniFirstCall=首次召援时间 miniCall=重复召援冷却 miniCap=召援存活上限 miniCallCount=每轮召援数量 escortRing=护卫生成距离 totemMinionHp=图腾随从生命倍率 summonerLife=召唤者停留时间 relocateRing=重新布置距离 miniFirstAttack=精英首次攻击等待 miniRingRange=精英环弹触发距离 miniRingCount=精英环弹数量 miniEnragedShots=狂暴精英环弹数量 miniRingWarn=精英环弹预警时间 miniShotSpeed=精英弹速度 miniShotLife=精英弹寿命 miniShotRadius=精英弹判定半径 miniShotDamage=精英弹伤害倍率 miniRingEvery=图腾环弹间隔 summonerRingEvery=召唤者环弹间隔 totemFury=图腾狂暴生命比例 totemFurySpeed=图腾狂暴移动倍率 totemFuryTempo=图腾狂暴节奏倍率 totemSlamRadius=图腾砸地半径 totemSlamWait=图腾砸地延迟 totemSlamDamage=图腾砸地伤害倍率 totemLeapTime=图腾跳跃时间 totemLeapSpeed=图腾跳跃速率 totemLeapRadius=图腾落地命中半径 totemLeapDamage=图腾落地伤害倍率 totemRushTime=图腾冲刺时间 totemRushSpeed=图腾冲刺速度 totemRushLimit=图腾冲刺距离上限 totemRushBeyond=图腾冲过目标距离 totemRushDamage=图腾冲刺伤害倍率 miniRetry=特殊单位替补等待 miniUntil=特殊单位替补截止时刻 aoeCeiling=地面范围攻击高度上限 nearLod=近景精细显示距离 middleLod=中景简化显示距离 lodStep=远景显示更新间隔
weatherLength=天气持续时间 weatherElite=天气增援精英概率 weatherFirst=首轮天气增援等待 weatherEvery=天气增援间隔 weatherLimit=天气增援总数上限 weatherBatch=每波天气增援数 weatherStop=天气结束前停援时间 weatherRing=天气增援生成距离 stormFirst=首次落雷等待 stormEvery=两次落雷间隔 stormRadius=落雷伤害半径 stormDamage=落雷对玩家伤害 stormNormalHp=落雷对普通敌人生命伤害比例 stormMajorHp=落雷对强敌生命伤害比例 stormNearChance=落雷瞄准玩家附近概率 stormNearWarn=近处落雷预警时间 stormFarWarn=远处落雷预警时间 stormSearch=落雷目标搜索半径 hovering=悬浮高度
warmup=开局首次施放等待 cooldownFloor=最终冷却下限 retry=无目标重试间隔 strikeRetry=挥击重试间隔 smiteRetry=落击重试间隔 originHeight=发射点高度 basePower=所有搭档技能威力倍率 damagePerLevel=技能每级伤害增幅 upgradePower=升级基础伤害增幅 strikeMargin=挥击命中余量 strikeOffset=挥击中心偏移 strikeRadius=挥击判定半径 secondaryAim=次目标瞄准距离 secondaryRange=次目标搜索范围 beamLength=光束长度 beamAreaGrowth=范围对光束长度增幅 beamTick=光束伤害间隔 beamFlare=光束视觉闪烁间隔 beamStart=光束起点偏移 dashBack=冲刺起点后移 raySpread=射线散角 chainFalloff=连锁逐段伤害保留比例 skyWarning=落击预警时间 smiteScatter=落点击散布 shotSpread=连射散角 homingSpread=追踪弹散角 vortexSpread=漩涡散角 waveSpread=波浪散角 waveLift=波浪离地高度 waveLimit=波浪数量上限 laneLimit=横向轨迹上限 minLanes=最小横向轨迹数 laneDensity=横向轨迹密度 laneStep=横向轨迹步距 laneOverlap=轨迹重叠比例 projectileSlots=有效弹道槽数 maxDt=弹道最大模拟子步长 cellSize=命中索引网格宽度 targetHeight=目标命中高度 maxAimSlope=最大瞄准仰角斜率 homingRate=追踪弹转向速率 reacquire=重新搜敌距离 reboundRange=弹跳搜敌距离 reboundLife=反弹追加寿命 explosionPower=爆炸溅射伤害倍率 pullRate=漩涡牵引速度 bossPullRate=守卫受牵引速度 vortexBody=漩涡中心尺寸 explosiveOrbRadius=爆炸弹作用半径 heightPadding=高度判定余量 trailReference=尾迹抽样参考弹数 trailPhase=尾迹交错相位 trailPeriod=尾迹绘制周期 terrainProbe=弹道地形采样步距 floorClearance=飞弹离地余量 slopeRatio=弹道坡度门槛 slopePadding=弹道坡度余量 propRadiusScale=障碍碰撞半径倍率
seconds=自然蓄满所需时间 normalKill=普通击杀充能刻度 normalBudget=普通击杀每秒充能预算 eliteKill=精英击杀充能 majorKill=强敌击杀充能 bossKill=守卫击杀充能 hurtFraction=损失生命折算充能倍率 baseDamage=基础伤害 levelBonus=每级伤害加成 protectionTail=大招结束后保护时间 power=命中伤害倍率 drops=落点数量 spread=散布幅度 delay=命中延迟 splash=溅射半径 dropPower=单次落击伤害倍率 time=动作持续时间 finale=终结打击时刻 finalRange=终结目标搜索距离 finalCount=终结目标数量 finalRadius=终结命中半径 finalPower=终结伤害倍率 edge=波前判定厚度 rays=放射方向数 length=长度 width=宽度 wander=地裂偏移 jitter=地裂扰动 persistence=地裂停留时间 pulseAt=脉冲触发时间 pulseRadius=脉冲命中半径 pulsePower=脉冲伤害倍率
fade=天气光照过渡时间 light=光照亮度倍率 deadline=自动唤醒守卫时刻 spawnRing=守卫生成距离 zoneHp=区域守卫生命倍率 scale=守卫体型倍率 hpMinimumMinutes=守卫生命最低折算分钟数 rankHp=守卫生命阶级倍率 rankDamage=守卫伤害阶级倍率 rankXp=守卫经验阶级倍率 baseSpeed=守卫基础速度倍率 intro=入场镜头时长 introBurst=入场爆发提示时刻 orbitRate=镜头环绕速度 orbitPitch=镜头俯仰增量 orbitBase=环绕镜头基础距离 orbitHeight=镜头目标高度 phases=进入阶段的剩余生命比例 fury=狂暴剩余生命比例 furySpeed=狂暴移动倍率 farDistance=加速追赶距离 pursuit=远距追赶倍率 fightSeconds=疲惫基准战斗时长 exhaustionDelay=疲惫伤害加深延迟 exhaustionDouble=疲惫易伤翻倍时间 exhaustionCap=疲惫易伤倍率上限 firstCast=首次施放等待 furyCast=狂暴后首次施放等待 escortEvery=召护卫间隔 furyEscortEvery=狂暴召护卫间隔 escortCount=每轮普通护卫数 eliteEscorts=每轮精英护卫数 escortCap=同时存活护卫上限 bannerSeconds=守卫横幅时长 moveLabel=招式提示时长 scatter=落点散布距离 warn=命中前预警时间 repeat=轮内间隔 furyCooldown=狂暴技能冷却 furyRays=狂暴放射方向数 furyBursts=狂暴连发轮数 warnRadius=预警圈半径 bursts=连发轮数 halfFan=扇面单侧弹数 life=持续寿命 end=波前最远距离 thickness=命中带厚度 rate=每秒发射轮数 arms=螺旋臂数 spin=旋转角速度 height=高度 initial=初击作用半径 healthFraction=每跳生命伤害比例 ceiling=离地免伤高度 line=签名攻击延伸距离 stagger=多条攻击线间隔 leapTime=跳跃时间 leapHeight=跳跃高度 leapRadius=着地命中半径 leapPower=着地伤害倍率 hitCeiling=地面打击命中高度
bass=低音起始频率 bassEnd=低音结束频率倍率 bassTime=低音时长 bassGain=低音振幅 notes=入场旋律音高 noteTime=旋律单音时长 noteGain=旋律单音振幅 noiseTime=噪声时长 noiseGain=噪声振幅 cutoff=滤波起始截止频率 cutoffEnd=滤波结束频率倍率 gain=增益 attack=起音时间 floor=最低包络电平 threshold=压缩起始电平 ratio=压缩比 release=释放时间 master=主音量 music=音乐音量 sfx=音效音量 menu=菜单 ingame1=林间曲一 ingame2=林间曲二 ingame3=林间曲三 ingame4=林间曲四 boss=守卫 trackGain=音乐轨增益 fadeIn=淡入时长 fadeOut=淡出时长 stopTail=停止前尾音时间 retrySeconds=音乐失败重试间隔 minLevel=最低有效音量 minHz=最低振荡频率 minCutoff=最低滤波截止频率 noiseSeconds=噪声片段长度 noiseOffset=噪声起点随机范围 desktop=桌面端 touch=触控端
`);
export const kindNames = {
  strike: '挥击',
  spin: '旋击',
  nova: '震荡',
  bolt: '直射',
  beam: '光束',
  dash: '冲刺',
  chain: '连锁',
  smite: '落击',
  vortex: '漩涡',
  wave: '波浪',
  homing: '追踪',
  projectile: '弹体',
  normal: '一般',
  steel: '钢',
  storm: '雷暴',
  earth: '地裂',
  fog: '迷雾',
  eclipse: '蚀影',
  slam: '连环砸地',
  ring: '环形弹幕',
  rush: '直线冲锋',
  volley: '扇形齐射',
  spiral: '螺旋弹幕',
  meteor: '陨石',
  pool: '持续地面伤害',
  signature: '属性签名招式',
  sound: '守卫入场音效',
  wild: '普通',
  elite: '精英',
  alpha: '首领',
  totem: '图腾',
  summoner: '召唤者',
  melee: '近战',
  ranged: '远程',
  charger: '冲锋',
  healer: '治疗',
  shielder: '护盾',
  chest: '普通宝箱',
  freechest: '免费宝箱',
  cursedchest: '诅咒宝箱',
  altar: '祭坛',
  greed: '贪婪',
  challenge: '挑战',
  cursed: '诅咒',
  cage: '笼子',
  berry: '浆果',
  rock: '石头',
  volumes: '玩家默认音量',
  busGain: '总线增益',
  compressor: '总线压缩',
  loops: '循环起点',
  envelope: '音效包络',
  voices: '同时发声上限',
};
export const stats = {
  damage: '总伤害',
  attackSpeed: '攻击速度',
  maxHp: '最大生命',
  moveSpeed: '移动速度',
  critChance: '暴击率',
  area: '作用范围',
  xpGain: '经验收益',
  regen: '每秒恢复生命',
  armor: '护甲',
  luck: '幸运',
  duration: '持续时间',
  statusChance: '状态命中',
  statusDamage: '状态伤害',
  evasion: '闪避率',
  gold: '金币收益',
  physical: '物理伤害',
  special: '特殊伤害',
  healing: '治疗量',
  eliteDamage: '强敌伤害',
  superEffective: '克制伤害',
  projectiles: '弹道数量',
  critDamage: '暴击伤害',
  knockback: '击退',
  pickup: '拾取范围',
  magnet: '拾取范围',
  cooldown: '冷却缩短',
  count: '攻击数量',
  speed: '弹道速度',
  pierce: '穿透数',
  crit: '暴击率',
  bounce: '反弹数',
  projectileSpeed: '弹道速度',
  projectileCount: '弹道数量',
  pickupRange: '拾取范围',
};
define(`startGold=开局持有金币 evasionCap=闪避率封顶 attackSpeedFloor=攻击速度倍率保底 sipHealing=清泉饮回血比例 flaskHealing=满泉壶回血比例 sipProtection=清泉饮满血保护时长 flaskProtection=满泉壶满血保护时长 notesXp=林径笔记升级经验比例 version=出战契约版本 defaultCompanion=默认搭档编号 timeoutMs=出战请求超时 thorns=反伤`);
define(`burstAmount=爆散粒子数量倍率 burstSize=爆散粒子尺寸倍率 burstLife=爆散粒子寿命倍率`);
