# 学霸天天练 · 第一版客户端接口

服务入口为 `profile-api`，本地默认地址为 `http://127.0.0.1:8081`。下列示例给出方法、路径、请求体和成功响应。GET 均无请求体。发送 JSON 时加 `Content-Type: application/json`。请求块省略公共请求头。

本机复验可在 Go 仓库运行 `./tools/task21-e2e.sh`。先将 `FUN_MIGRATION_TEST_ADMIN_DSN` 指向有建库权限的本机 PostgreSQL。脚本创建并迁移一个独立空库，导入示例教材，再用替身账号走完首登、学习、捕获、兑换和家长报告，退出时移除该测试库。每次投球使用实际捕获规则，收齐兑换材料所需局数会变化。[端到端脚本](../tools/task21-e2e.sh)

| 环境 | 学霸接口的请求头 |
|---|---|
| App | `Authorization: Bearer <SDK 会话>` |
| 本机替身（服务端 `FUN_ENV=local`） | `X-User-Id: 21001`。第一次建档时可加 `X-Experiment-Group: full` 或 `control`，默认为 `full` |
| 诊断 | 可传 `X-Request-Id`，响应头返回本次请求的 ID |

`full` 组走完整流程。`control` 组保留练习、计划和打卡，跳过首登两次发放，练习结算不发球和经验。该组访问精灵、球、兑换、趣味练路由返回 403 `FEATURE_NOT_AVAILABLE`。自然日按上海时间划分。精灵个体 ID、练习会话 ID 和对局 ID 都用 32 位小写十六进制字符串。示例 ID 在实际调用时换成对应响应值。数值示例取自仓库的免费档配置，以服务端返回的当前配置为准。

学霸接口错误体统一包含机器码、开发说明和诊断 ID。例如缺失会话的响应为 HTTP 401。

```json
{"error":"SESSION_INVALID","message":"会话缺失或无效","requestId":"mobile-21-01"}
```

401 时重新登录。403 `BANNED` 表示账号被禁用。503 `ACCOUNT_NOT_CONFIGURED` 或 `DEPENDENCY_UNAVAILABLE` 表示服务暂不可用。对参数错误按 400 `BAD_REQUEST` 处理。森林旧接口的独立契约见文末。

## 档案与首登

### GET /api/profile

首次读取返回默认档案。以 `newUser` 和 `profile.onboardingStep` 决定引导入口。已领出战精灵后，`activeSprite` 含 `spriteId`、`speciesNo`、`level`、`xp`、`questions`。两个会员字段是预留字段。

```http
GET /api/profile
```

**200 OK**

```json
{"newUser":true,"profile":{"role":"student","grade":null,"bookId":null,"trainerId":null,
 "skinId":null,"nickname":null,"onboardingStep":0,"experimentGroup":"full",
 "membershipTier":null,"membershipExpiresAt":null,"activeSprite":null}}
```

### PUT /api/profile

至少提交一项设置。可写 `role`（`student` 或 `parent`）、`grade`、已开放的 `bookId`、`trainerId`、`skinId`、`nickname`。省略或为 null 的字段保留原值。昵称首尾去空白后为 1–12 个 Unicode 码点。下例是首次保存昵称。

```http
PUT /api/profile

{"nickname":"小禾"}
```

**200 OK**

```json
{"newUser":false,"profile":{"role":"student","grade":null,"bookId":null,"trainerId":null,
 "skinId":null,"nickname":"小禾","onboardingStep":0,"experimentGroup":"full",
 "membershipTier":null,"membershipExpiresAt":null,"activeSprite":null}}
```

### POST /api/onboarding/{step}

按以下顺序提交。每一步成功均返回该步完成时的档案。断线可重发同一步，重新进入时用 `GET /api/profile` 确认最新进度。

| step | 请求体示例 | 前置与结果 |
|---|---|---|
| 1 | `{"role":"student","grade":4}` | 新账号登记身份和年级。省略身份默认学生 |
| 2 | `{"bookId":"example-walk-and-lunch"}` | 从教材列表选择开放教材 |
| 3 | `{"trainerId":"blue","skinId":"classic","nickname":"小禾"}` | 训练家取 blue、orange、green、purple。皮肤取 classic、knight |
| 4 | `{"cardNo":129}` | 从配置的 starterCards 选一只，获得并设为出战 |
| 5 | `{}` | 先完成 onboarding 类型练习的开局、三题作答与结算，再确认 |
| 6 | `{}` | 获得首登高级球，档案进度为 6 |

对照组只提交 1、2、3、5。该组第 3 步回执的进度为 4，第 5 步回执的进度为 6。跳步、候选外卡号或未结算首登三题时确认均返回 400。

```http
POST /api/onboarding/1

{"role":"student","grade":4}
```

**200 OK**

```json
{"newUser":false,"profile":{"role":"student","grade":4,"bookId":null,"trainerId":null,
 "skinId":null,"nickname":null,"onboardingStep":1,"experimentGroup":"full",
 "membershipTier":null,"membershipExpiresAt":null,"activeSprite":null}}
```

## 配置、教材与计划

### GET /api/config

启用广场时，`plaza` 返回房间容量、空闲请离秒数、昵称显示开关和退到后台后的离场秒数。

App 根据版本更新显示值。奖励中的 dailyLimit 按天计。捕获基础概率和倍率按稀有度与球种取值。家长时长选项以分钟计，0 表示不限。

```http
GET /api/config
```

**200 OK**

```json
{"version":1,"contentVersion":1,
 "rewards":{"dailyPk":{"xp":100,"advancedBalls":2,"dailyLimit":1},
 "replayPk":{"xp":40,"advancedBalls":0,"dailyLimit":2},
 "vocabulary":{"xp":60,"advancedBalls":1,"dailyLimit":1},"onboardingXp":30},
 "dailyXpCap":500,
 "capture":{"base":{"R":0.45,"SR":0.30,"SSR":0.15},"ballMultiplier":{"normal":1,"advanced":1.5,"master":2.5},
 "minProbability":0.05,"maxProbability":0.95,"pityMisses":10},
 "exchangeRatio":{"R":3,"SR":4,"SSR":5},
 "milestones":[{"day":3,"advancedBalls":3,"masterBalls":0,"cardNo":0},
 {"day":7,"advancedBalls":5,"masterBalls":0,"cardNo":205},{"day":14,"advancedBalls":8,"masterBalls":0,"cardNo":0},
 {"day":30,"advancedBalls":0,"masterBalls":1,"cardNo":243}],
 "starterCards":[129,130,132],"onboardingAdvancedBalls":2,
 "parentOptions":{"learningModes":["free","weekdayStudy","custom"],"funDailyMinutes":[0,15,30,45,60],
 "separateWeekend":[false,true],"studyBeforePlay":[false,true],"appDailyMinutes":[0,30,60,90,120],
 "extensionMinutes":[15,30]},"promotion":{"visible":false},"heartbeatSeconds":60,
 "plaza":{"capacity":20,"idleKickSeconds":600,"showNicknames":true,"backgroundLeaveSeconds":30}}
```

### GET /api/textbooks

`open` 表示可选，`current` 标识当前册。更换教材用档案 PUT，提交响应中的 bookId。

```http
GET /api/textbooks
```

**200 OK**

```json
{"textbooks":[{"bookId":"example-walk-and-lunch","name":"示例教材","grade":4,"semester":"上学期",
 "coverPath":"example/cover.png","wordCount":20,"open":true,"current":true}]}
```

### GET /api/plan/today

`dayNo` 指向该单元的当前计划日。先检查 `bookCompleted`，再检查跨教材共用的 `completedToday`。此处节录一个计划日的首词与首句。完整响应给出单元五天的词句。

```http
GET /api/plan/today
```

**200 OK**

```json
{"textbook":{"bookId":"example-walk-and-lunch","name":"示例教材","grade":4,"semester":"上学期",
 "coverPath":"example/cover.png","wordCount":20,"open":true,"current":true},
 "unit":{"unitId":"park","unitNo":1,"name":"沿着公园小路","days":[{"dayNo":1,
 "words":[{"wordId":"park-boat","english":"boat","chinese":"小船","phonetic":"/bəʊt/",
 "imagePath":"example/park/words/boat.png","audioPath":"example/park/words/boat.mp3",
 "phrase":"a paper boat","phraseChinese":"一只纸船"}],
 "sentences":[{"sentenceId":"park-paper-boat","english":"My paper boat floats under the bridge.",
 "chinese":"我的纸船从桥下漂过。","audioPath":"example/park/sentences/paper-boat.mp3",
 "chunks":["My paper boat","floats","under the bridge."]}]}]},
 "dayNo":1,"completedToday":false,"bookCompleted":false,"rewardPreview":{"xp":100,"advancedBalls":2}}
```

## 练习与打卡

### POST /api/practice/sessions

| 请求体 | 返回的题目 |
|---|---|
| `{"type":"onboarding"}` | 首登三道听音选图题 |
| `{"type":"dailyPk"}` | 今日学习计划的 20 步，附 PK 对手 |
| `{"type":"replayPk"}` | 完成今日计划后复习本单元已学内容，附 PK 对手 |
| `{"type":"vocab","unitId":"park","levelNo":1}` | 完成今日计划后挑战背词关，30 题，返回 levelNo |

同日同类活动会话返回原快照和已保存的进度。`completedSteps` 表示已连续完成的基本题数，`nextStepNo` 给下次作答编号。今日计划未完成时，复习及背词开局返回 409 `PLAN_NOT_DONE`。PK 的 `opponent` 含 `nickname`、`avatarNo` 和长度为 20 的 `stepSeconds`。下例节录四年级首登的第一道题。

```http
POST /api/practice/sessions

{"type":"onboarding"}
```

**200 OK**

```json
{"sessionId":"aa000000000000000000000000000001","type":"onboarding","bookId":"example-walk-and-lunch",
 "unitId":"park","dayNo":1,"completedSteps":0,"nextStepNo":1,
 "questions":[{"questionId":"aa000000000000000000000000000001-1","type":"PK-T2","itemId":"park-bridge",
 "word":{"wordId":"park-bridge","english":"bridge","chinese":"桥","phonetic":"/brɪdʒ/",
 "imagePath":"example/park/words/bridge.png","audioPath":"example/park/words/bridge.mp3",
 "phrase":"a stone bridge","phraseChinese":"一座石桥"},
 "options":["example/park/words/boat.png","example/park/words/bridge.png","example/park/words/tree.png"],
 "answer":["example/park/words/bridge.png"]}]}
```

按 `type` 展示快照并在客户端判分。PK-T1 用 cards 翻卡，PK-T2 听音选图，PK-T4 看图选词，PK-T6 读句选译。选择题的正确选项是 answer[0]。PK-T3、PK-T5 为配对题，left[i] 与 answer[i] 对应。PK-T7 的 answer 给出句子词块顺序。

### PUT /api/practice/sessions/{id}/progress

每做完一步保存。断网可将多步放进同一个 steps 数组补传。题目身份从本轮快照原样复制。翻卡的 isCorrect 传 null，评分题传布尔值。错题重现使用原题 ID、新的 stepNo 和 isRepeat=true。超时重试时保留原序号和内容。

```http
PUT /api/practice/sessions/aa000000000000000000000000000001/progress

{"steps":[{"stepNo":1,"questionId":"aa000000000000000000000000000001-1",
 "type":"PK-T2","itemId":"park-bridge","isCorrect":true,"elapsedMs":2200,"isRepeat":false}]}
```

**200 OK**

```json
{"completedSteps":1,"nextStepNo":2}
```

### POST /api/practice/sessions/{id}/settle

所有基本步骤保存完成后提交，同一会话重试返回原回执。示例为完整组首登三题都答对。accuracy 为 0–1，elapsedMs 为作答累计毫秒，PK 另有布尔值 won。根据 valid、dailyCapReached、maxLevel、spriteUnavailable 展示结算原因，以实际到账的 xp、advancedBalls 展示奖励。当天首次有效完成计划后，checkedIn 为 true，milestoneRewards 包含本次触发的累计打卡奖励。

```http
POST /api/practice/sessions/aa000000000000000000000000000001/settle

{}
```

**200 OK**

```json
{"valid":true,"accuracy":1,"elapsedMs":6600,"xp":30,"advancedBalls":0,
 "spriteId":"bb000000000000000000000000000001","levelBefore":1,"levelAfter":1,
 "xpBefore":0,"xpAfter":30,"maxLevel":false,"spriteUnavailable":false,"dailyCapReached":false,
 "checkedIn":false,"milestoneRewards":[]}
```

### GET /api/vocab/{unitId}

读取当前教材的背词关卡。下面节录一张词卡。首次按关号顺序通关，本单元全部完成后可任选关重练。

```http
GET /api/vocab/park
```

**200 OK**

```json
{"unitId":"park","wordCount":10,"words":[{"wordId":"park-boat","english":"boat","chinese":"小船",
 "phonetic":"/bəʊt/","imagePath":"example/park/words/boat.png","audioPath":"example/park/words/boat.mp3",
 "phrase":"a paper boat","phraseChinese":"一只纸船"}],"completedLevels":1,"totalLevels":5,"unitCompleted":false}
```

### GET /api/streak

本周为上海时间周一到周日。累计天数决定里程碑，claimed 表示已领。对照组 milestones 为空数组。

```http
GET /api/streak
```

**200 OK**

```json
{"consecutiveDays":1,"totalDays":1,
 "week":[{"date":"2026-11-30","checkedIn":false},{"date":"2026-12-01","checkedIn":false},
 {"date":"2026-12-02","checkedIn":false},{"date":"2026-12-03","checkedIn":false},
 {"date":"2026-12-04","checkedIn":true},{"date":"2026-12-05","checkedIn":false},
 {"date":"2026-12-06","checkedIn":false}],
 "milestones":[{"day":3,"advancedBalls":3,"masterBalls":0,"cardNo":0,"claimed":false},
 {"day":7,"advancedBalls":5,"masterBalls":0,"cardNo":205,"claimed":false},
 {"day":14,"advancedBalls":8,"masterBalls":0,"cardNo":0,"claimed":false},
 {"day":30,"advancedBalls":0,"masterBalls":1,"cardNo":243,"claimed":false}]}
```

## 精灵、图鉴与球

### GET /api/sprites

卡册按个体列出当前持有的正常精灵。用 speciesNo 关联卡图，用 spriteId 选择个体。xp 是当前等级内的经验，xpToNextLevel 是经验条分母。配置给出四项基础数值后响应会包含 stats。下例为刚完成首登三题的出战精灵。

```http
GET /api/sprites
```

**200 OK**

```json
{"sprites":[{"spriteId":"bb000000000000000000000000000001","speciesNo":129,"level":1,"xp":30,
 "questions":3,"sourceType":"starter","obtainedAt":"2026-12-04T02:00:00Z","active":true,
 "name":"金角甲","rarity":"R","attribute":"钢","skillName":"金属利刃",
 "introduction":"尖锐刃面在近处迅速闪动，交错金属锋光伴着短促清鸣掠出。",
 "xpToNextLevel":100,"levelMultiplier":1}]}
```

### PUT /api/sprites/active

提交本人持有的正常精灵个体 ID。不存在、归属他人或已消耗均返回 400。

```http
PUT /api/sprites/active

{"spriteId":"bb000000000000000000000000000001"}
```

**200 OK**

```json
{"spriteId":"bb000000000000000000000000000001"}
```

### GET /api/sprites/dex

每个卡种的 state 为 unseen、seen、owned。owned 和 total 按卡种计数。下例从 96 张卡中节录一张。cards[].pityMisses 是对该卡种的连续未中次数，capture.pityMisses 是触发下一次必中的门槛。

```http
GET /api/sprites/dex
```

**200 OK**

```json
{"cards":[{"no":129,"name":"金角甲","rarity":"R","attribute":"钢","skillName":"金属利刃",
 "introduction":"尖锐刃面在近处迅速闪动，交错金属锋光伴着短促清鸣掠出。","state":"owned","pityMisses":0}],
 "owned":1,"total":96,"capture":{"base":{"R":0.45,"SR":0.30,"SSR":0.15},
 "ballMultiplier":{"normal":1,"advanced":1.5,"master":2.5},"minProbability":0.05,
 "maxProbability":0.95,"pityMisses":10,"pityRule":"同一用户对同一卡种连续 10 次未中，下一次必中，命中后该卡种的计数清零。"}}
```

### POST /api/sprites/exchange

从本人的正常个体选材料，要求一级、零经验、未出战、同稀有度，且每个材料卡种至少留一只。按 exchangeRatio 凑齐数量。目标必须同稀有度、已经见过且尚未拥有。用户二次确认后生成一个唯一的 Idempotency-Key。超时重发原键、原目标和原材料，服务端返回首次回执。

```http
POST /api/sprites/exchange
Idempotency-Key: example-exchange-21001-1

{"materialSpriteIds":["bb000000000000000000000000000002","bb000000000000000000000000000003",
 "bb000000000000000000000000000004"],"targetCardNo":130}
```

**200 OK**

```json
{"spriteId":"bb000000000000000000000000000005","cardNo":130}
```

材料原因码为 MATERIAL_NOT_OWNED、MATERIAL_CONSUMED、MATERIAL_LEVEL、MATERIAL_XP、MATERIAL_ACTIVE、MATERIAL_RARITY、MATERIAL_COUNT、MATERIAL_LAST_COPY。目标原因码为 TARGET_RARITY、TARGET_UNSEEN、TARGET_OWNED。以上均为 400，收到后按原因提示并刷新卡册。跨账号或换目标复用已成功的键返回 409 IDEMPOTENCY_CONFLICT。

### GET /api/balls

普通球无限。高级球及大师球的实际余额从此接口读取。

```http
GET /api/balls
```

**200 OK**

```json
{"advanced":2,"master":0}
```

## 多人广场

### POST /api/plaza/join

使用本页开头的学霸会话头。首次进入可留空请求体或发送 `{}`。重连时可传上次的 `roomId` 作为 `preferRoomId`；节点仍持有原房间且有空位时，会优先分配原房间。训练家、装扮、昵称和出战精灵由服务端读取。

```http
POST /api/plaza/join

{"preferRoomId":"00000000000000000000000000000001"}
```

**200 OK**

```json
{"sessionId":"00000000000000000000000000000002","roomId":"00000000000000000000000000000001",
 "wsUrl":"ws://127.0.0.1:8090/plaza/ws","token":"00000000000000000000000000000003","expiresAt":"2026-12-06T10:00:30Z",
 "capacity":20,"tickHz":10,"mapHalfSizeCm":2000,"maxSpeedCmPerSec":1000,"idleKickSeconds":600}
```

直接连接返回的 `wsUrl`，在 `expiresAt` 前用一次性 `token` 入场。示例中的编号、入场口令和地址仅用于说明。响应同时给出房间容量、每秒同步次数、场地半边长（厘米）、速度上限（厘米/秒）和空闲请离秒数。重复进入会请离旧会话。

| HTTP | error | 触发条件 |
|---|---|---|
| 400 | BAD_REQUEST | 请求不合法，或账号没有有效出战精灵 |
| 401 | SESSION_INVALID | 会话缺失、无效或过期 |
| 403 | BANNED | 账号已禁用 |
| 403 | FEATURE_NOT_AVAILABLE | 对照组账号 |
| 403 | STRICT_DAY | 家长设置为工作日严肃学，当天为工作日 |
| 403 | OUT_OF_WINDOW | 当前不在允许时段 |
| 403 | FUN_TIME_USED_UP | 当天趣味练时长用完，含未结算的森林和广场时长 |
| 403 | STUDY_FIRST | 家长要求先学习，当天学习尚未完成 |
| 503 | ACCOUNT_NOT_CONFIGURED | 未配置账号校验服务 |
| 503 | DEPENDENCY_UNAVAILABLE | 账号校验或业务数据库暂不可用 |
| 503 | PLAZA_UNAVAILABLE | 广场未启用、Redis 不可用，或未能获得有效席位。客户端可提供“直接开始游戏”入口 |

**广场节点对接样例**

节点在管理端口接受 `POST /internal/plaza/reserve`，用 `X-Internal-Token` 请求头鉴权。请求和成功响应示例如下。申请顺序按节点人数从多到少，最多尝试三个节点，每次调用超时两秒。

```json
{"sessionId":"00000000000000000000000000000002","userId":21001,"nickname":"小禾","trainerId":"blue",
 "skinId":"classic","speciesNo":129,"level":2,"maxStayMs":180000,"stayReason":"OUT_OF_WINDOW",
 "preferRoomId":"00000000000000000000000000000001"}
```

```json
{"roomId":"00000000000000000000000000000001","slot":3,"token":"00000000000000000000000000000003","expiresAt":"2026-12-06T10:00:30Z"}
```

`preferRoomId` 可省略。节点按 `maxStayMs` 安排到时请离，`stayReason` 可为 `FUN_TIME_USED_UP` 或 `OUT_OF_WINDOW`。不限时时传 0 和空字符串。房间已满且无法新建，或节点正在排空时，节点返回 409。

## 趣味练

### GET /api/fun/permission

用 allowed 控制趣味练入口。允许时返回 `{"allowed":true}`。家长限制时此查询仍成功，reason 给出原因。实际开局会返回 403 和同一机器码。

```http
GET /api/fun/permission
```

**200 OK**

```json
{"allowed":false,"reason":"OUT_OF_WINDOW"}
```

`STRICT_DAY` 为工作日严肃学，`OUT_OF_WINDOW` 为当前不在允许时段，`FUN_TIME_USED_UP` 为当日趣味练时长已用完，`STUDY_FIRST` 表示当天须先完成计划。权限检查通过后，开局还需要有效出战精灵。

### POST /api/fun/runs

成功开局得到新 runId，重开会关闭旧局。按 slot 摆放两个笼子和一个守卫。levelMultiplier 用于出战搭档数值。默认首局 0 号位 guaranteed 为 true。

```http
POST /api/fun/runs

{}
```

**200 OK**

```json
{"runId":"cc000000000000000000000000000001","levelMultiplier":1.08,"rulesVersion":1,
 "encounters":[{"slot":0,"kind":"cage","cardNo":132,"rarity":"R","guaranteed":true},
 {"slot":1,"kind":"cage","cardNo":130,"rarity":"R","guaranteed":false},
 {"slot":2,"kind":"guard","cardNo":205,"rarity":"SR","guaranteed":false}]}
```

### POST /api/fun/runs/{id}/captures

提交槽号和球种 normal、advanced 或 master。默认开局满 30 秒才能投球。同一局同一位可重试，按首次回执播放结果。hit 表示命中，pity 表示连续未中触发保底。未中时 spriteId 为 null。按 runId、slot 关联开局给出的卡号。

```http
POST /api/fun/runs/cc000000000000000000000000000001/captures

{"slot":0,"ballKind":"normal"}
```

**200 OK**

```json
{"slot":0,"ballKind":"normal","probability":1,"roll":0.42,"pity":false,"hit":true,
 "spriteId":"bb000000000000000000000000000002"}
```

### POST /api/fun/runs/{id}/finish

必须带 won。true 表示胜利，false 表示失败，null 表示主动退出。elapsedMs 为本局服务端结算时长，最多计开局时的配置上限（默认 20 分钟）。列表按槽位顺序返回本局命中的个体。用同一局号可取回首次结算。

```http
POST /api/fun/runs/cc000000000000000000000000000001/finish

{"won":true}
```

**200 OK**

```json
{"won":true,"elapsedMs":44000,"sprites":[{"spriteId":"bb000000000000000000000000000002","cardNo":132}]}
```

## 家长中心与使用时长

### GET /api/parent/control

家长验证在 App 内完成。首次读取为自由学。funDailyMinutes 管趣味练，appDailyMinutes 管整个 App，两者都以分钟计。

```http
GET /api/parent/control
```

**200 OK**

```json
{"learningMode":"free","funDailyMinutes":0,"studyBeforePlay":false,"separateWeekend":false,
 "weekend":{"funDailyMinutes":0,"studyBeforePlay":false},"appDailyMinutes":0}
```

### PUT /api/parent/control

整体保存设置，省略字段恢复默认。选项读 parentOptions。custom 模式依上海时间检查允许时段、每日用时和先学后玩。allowedWindow 采用 24 小时 HH:MM，含起点、不含终点，可跨午夜。separateWeekend=true 时周末采用 weekend 的设置。App 时长单独生效。

```http
PUT /api/parent/control

{"learningMode":"custom","funDailyMinutes":15,"allowedWindow":{"start":"16:00","end":"18:00"},
 "studyBeforePlay":true,"separateWeekend":true,"weekend":{"funDailyMinutes":30,"studyBeforePlay":false},
 "appDailyMinutes":60}
```

**200 OK**

```json
{"learningMode":"custom","funDailyMinutes":15,"allowedWindow":{"start":"16:00","end":"18:00"},
 "studyBeforePlay":true,"separateWeekend":true,"weekend":{"funDailyMinutes":30,"studyBeforePlay":false},
 "appDailyMinutes":60}
```

### POST /api/heartbeat

App 进入前台发一次，随后按配置 heartbeatSeconds 发送。首次建立计时起点，后续按两次心跳的服务端间隔累计，默认每次最多计 90 秒。needsRest=true 时显示全屏休息提示。

```http
POST /api/heartbeat

{}
```

**200 OK**

```json
{"needsRest":true}
```

### POST /api/parent/extend

家长完成本地验证后，选择 parentOptions.extensionMinutes 中的分钟数。每次成功调用都会累加当日额度，客户端应防止同一次确认重复提交。看返回的 needsRest 决定是否继续休息提示。

```http
POST /api/parent/extend

{"minutes":15}
```

**200 OK**

```json
{"needsRest":false}
```

### GET /api/parent/report

省略 range 或指定 7d 均返回今天与含今天的近七天。时长以毫秒计，accuracy 按有评分的作答计算，取值 0–1。newSprites 是新获个体，topCompanions 按陪练题数取前五，topMistakes 按七天错次取前十。以下为一位首日用户，完成首登三道评分题，其中一道答错。空报告两期的数字均为 0，列表为 []。

```http
GET /api/parent/report?range=7d
```

**200 OK**

```json
{"today":{"studyMs":6600,"funMs":0,"completedPlanDays":0,"questionCount":3,"accuracy":0.6666666666666666,
 "newSprites":[{"spriteId":"bb000000000000000000000000000001","speciesNo":129}],
 "topCompanions":[{"spriteId":"bb000000000000000000000000000001","speciesNo":129,"questions":3}]},
 "last7Days":{"studyMs":6600,"funMs":0,"completedPlanDays":0,"questionCount":3,"accuracy":0.6666666666666666,
 "newSprites":[{"spriteId":"bb000000000000000000000000000001","speciesNo":129}],
 "topCompanions":[{"spriteId":"bb000000000000000000000000000001","speciesNo":129,"questions":3}]},
 "topMistakes":[{"bookId":"example-walk-and-lunch","itemType":"word","itemId":"park-bench","english":"bench","wrongCount":1}]}
```

## 意见反馈

### POST /api/feedback

完整组和对照组均可提交，首次建档前也可使用。提交纯文字，长度为 1–500 个 Unicode 码点。首尾空白与换行计入长度。全空白、超限、附带图片字段均返回 400 BAD_REQUEST。成功后即可显示提交成功。

```http
POST /api/feedback

{"text":"希望增加朗读示例"}
```

**204 No Content**，响应体为空。

## 附录 · 森林出战旧接口

迁移期间继续使用原会话。携带 `ps_session` Cookie 或 `Authorization: Bearer <会话>`。并用时两者必须相同。用户身份取自会话，X-User-Id 和查询参数都不能切换账号。GET、PUT 都返回 `Cache-Control: no-store`。以下森林选择与学霸出战个体独立。

### GET /api/explore/loadout

首次读取默认伙伴 174、拥有皮肤 classic。训练家优先取支持的旧档案颜色，否则为 blue。装备过的皮肤由 trainer.equippedSkin 返回，未装备时省略该字段。

```http
GET /api/explore/loadout
```

**200 OK**

```json
{"version":1,"trainer":{"id":"blue","ownedSkins":["classic"]},"companion":{"no":174}}
```

### PUT /api/explore/loadout

同源提交 `application/json`，上限 4 KiB。训练家使用 blue、orange、green、purple，伙伴须在森林的 96 个卡种内。可选 equippedSkin 为已拥有的 classic 或 knight。ownedSkins 由服务端维护，PUT 时省略。重复保存同一选择仍成功。

```http
PUT /api/explore/loadout
Content-Type: application/json

{"version":1,"trainer":{"id":"green","equippedSkin":"classic"},"companion":{"no":129}}
```

**204 No Content**，响应体为空。

旧接口错误体仅含 error，例如 `{"error":"SKIN_LOCKED"}`。401 SESSION_INVALID、403 BANNED、503 DEPENDENCY_UNAVAILABLE 表示会话或依赖错误。PUT 的 400 INVALID_SELECTION 表示非法选择，400 INVALID_PAYLOAD 表示请求结构错误。415 JSON_REQUIRED 表示错误媒体类型，403 ORIGIN_REJECTED 表示跨站写入，403 SKIN_LOCKED 表示所选皮肤未解锁。
