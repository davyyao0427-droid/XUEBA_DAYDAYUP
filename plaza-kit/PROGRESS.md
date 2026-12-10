# PROGRESS · 趣味练多人广场

状态取值：待做 / 进行中 / 完成。一个对话只做一张卡。

| 卡 | 名称 | 依赖 | 状态 | commit | 测试结果 |
|---|---|---|---|---|---|
| 01 | 摸清环境，搭好骨架 | — | 完成 | Go main `f2fc253` | Go 普通/竞态各 734 条通过，森林 210 项通过，安卓 325 次变体用例及 6 项 Python 测试通过。广场健康检查 200。 |
| 02 | 后端：进入广场、家长限制、时长记账 | 01 | 完成 | Go main `c67dc42` | Go 普通及竞态各 746 条通过，0 失败、0 跳过；两轮本地启动冒烟均通过。 |
| 03 | 广场服务：节点、房间、席位、入场 | 01 | 完成 | Go main `3632acf` | Go 普通与竞态各 763 条通过，0 失败、0 跳过；两轮本地启动冒烟通过。 |
| 04 | 广场服务：位置同步、请离、排空、上报 | 03, 02 | 完成 | Go main `3a253d3` | Go 全仓普通及竞态各 799 项通过，0 失败、0 跳过。两轮本地启动冒烟与双进程真实记账均通过。 |
| 05 | 机器人工具、压测、本地一键启动 | 04 | 完成 | Go main `15e77c7` | Go 普通及竞态各 805 项通过，0 失败、0 跳过；空库端到端、19＋1 留席、200 房 4000 连接及报告核验通过。整进程均摊内存超目标 0.82 KB/连接。 |
| 06 | 游戏：广场场地、走动、界面、离线假人 | 01 | 完成 | Cocos main `919b87e` | 224/224 通过。手机和平板交互通过。满员三档 30.00 / 29.95 / 29.96 FPS，10 次销毁均回到原有 4 个节点。 |
| 07 | 游戏：联网、别人的显示、重连 | 06, 04 | 完成 | Cocos main `c4c4f53` | 244/244 通过，0 跳过。原生双向移动、满员及停服回退通过；20 人 60.14 秒上下行共 212669 字节，游戏绘制 29.09 FPS。 |
| 08 | 匹配进森林、回广场、安卓改动、埋点 | 07 | 完成 | Cocos main `9b99125`，安卓 main `66dd09c` | 森林 253/253、安卓全变体 339/339、Python 6/6；五轮往返均回到 47 个节点，双尺寸及常规包家长限制回退通过。 |
| 09 | 整体联调、验收、出包 | 08, 05 | 完成 | plaza-kit `f4c70ab`（Go `15e77c7`、Cocos `9b99125`、安卓 `66dd09c`） | Go 普通/竞态各 805 项、森林 253 项、安卓全变体 339 项及 Python 6 项、Plaza09 验收 4 项全部通过；双模拟器全链路、20 人满房、家长限时与四项异常实测通过。 |

## 当前任务做到哪了

（无进行中的任务）

## 环境事实

2026-12-07 实测。共同父目录为 `<workspace>`，下列路径相对此目录。

| 工程（本地 main 基线） | 工具、命令及结果 |
|---|---|
| `fun-game-workspace/fun-game-server` · `c533505` | Go 1.27.4 darwin/arm64，go.mod 声明 1.23，protoc 36.2。`go build ./...` 成功。独立依赖下 `go test -count=1 -json ./...` 有 18 个有测试的包，269 个顶层测试、447 个子测试通过，0 失败、0 跳过。13 个包无测试文件。移除 PG 变量另跑对照，共识别 171 条 PG 依赖记录（159 顶层、12 子测试），逐条对上基线 PASS。 |
| `cocos-explore-map` · `771c3e75` | Node v22.23.1、npm 10.9.8。`npm test` 共 210 个测试，全部通过，0 跳过。Cocos Creator 3.8.8 位于 `/Applications/Cocos/Creator/3.8.8/CocosCreator.app/Contents/MacOS/CocosCreator`，命令行子进程设置 `COCOS_CREATOR` 指向此文件。Web 构建为 `node tools/codex/build-web.mjs mock` 和 `node tools/codex/build-web.mjs server`，已在隔离副本构建两版，脚本各退出 0，入口模式匹配。首次冷导入报 Bootstrap 脚本告警，已导入后重建未再出现。 |
| `xueba-android` · `c8e295b` | Temurin 17.0.21+9、Gradle 8.13、AGP 8.9.2、Kotlin 2.1.21。SDK 35，minSdk 26。`./tools/gradle-local --offline --no-daemon testDebugUnitTest --rerun :app:assembleDebug` 实跑 14 个有用例的模块，37 份 JUnit XML，157 通过、0 失败、0 跳过。强制 `:app:packageDebug --rerun :app:assembleDebug` 重新打出 144492022 字节 APK，ZIP CRC 通过，内含 arm64-v8a/libcocos.so。另用 `XUEBA_STAGING_API_BASE=https://127.0.0.1 XUEBA_RELEASE_API_BASE=https://127.0.0.1 ./tools/gradle-local --offline --no-daemon test` 实测全变体，debug 157、release 155、staging 13，共 325 次通过（同一方法跨变体重复），0 失败、0 跳过。Python 工具测试另有 6/6 通过。 |

**Go 的本地依赖和启动方式**

- 仅用本机 Docker 缓存的 `postgres:16-alpine`（16.16）、`redis:7-alpine`（7.4.12），容器挂载临时数据目录，`-p 127.0.0.1::5432` 和 `-p 127.0.0.1::6379` 分配独立端口。项目另有 `make up` 对应的 Compose 开发环境，全量测试使用独立环境。
- 设置 `FUN_PG_DSN` 和 `FUN_REDIS_ADDR` 指向以上临时服务，`go run ./cmd/migrate up` 应用 001–017。用 `FUN_ENV=local`、测试约定的 `FUN_MAIN_INTERNAL_TOKEN` 运行 `go run ./cmd/mainproject-stub -listen 127.0.0.1:<stub端口>`。
- 运行全测前，将 `FUN_MIGRATION_TEST_ADMIN_DSN`（本地有建库权限的账号）、`FUN_PROFILE_TEST_PG_DSN`、`FUN_EXPLORE_TEST_PG_DSN` 指向临时 PostgreSQL，`FUN_PROFILE_TEST_REDIS_ADDR` 指向临时 Redis，`FUN_PROFILE_TEST_STUB_URL` 指向上述替身。用 go test 的 JSON 事件逐例统计。迁移包顶层 21/21 通过，并确认 `Test21FreshDatabaseJourney`、`TestM09ExplorePostgres`、`Test06AC1AC3AC7PostgresProfilesAndRedis`、`Test02PracticeSessionRedis`、`TestTask03SIGHUPPreservesLastGoodConfig` 均运行且通过。
- `FUN_ENV=local FUN_AUTH_MODE=dev-header FUN_PORT=<端口> go run ./cmd/profile-api`，沿用上述数据库与 Redis 环境。基线在 127.0.0.1:50977 实测 `GET /healthz` 和 `GET /readyz` 均为 HTTP 200、`{"ok":true}`。
- 安卓模拟器 37.2.13.0，`~/Library/Android/sdk/emulator/emulator -list-avds` 列出 Xueba_Phone（1080×2340，440 dpi）、Xueba_Tablet（1600×1200，240 dpi），均为 API 35 Google APIs arm64-v8a。

**后续卡引用位置**

- Go 账号准入 `internal/parent/permission.go::CheckFunStart`，`deploy/postgres/migrations/013_fun_runs.up.sql` 定义 `fp.fp_user_daily.fun_ms` 和 `fun_run_count`。当前最新迁移为 017_feedback。玩法发布入口是 `config/gameplay/practice.v1.json`、`internal/content.OpenConfig`、`(*Store).Reload`、`RegisterConfig`。
- 森林场景 `assets/scenes/Explore.scene`。`assets/scripts/game/` 下有 Bootstrap、FunForest.open、TouchGestures、NativeTouchControls、ActorBillboard、ForestViewport。`assets/scripts/net/` 下有 FunApi、FunSession、ForestBridge。`ForestLaunch` 是 ForestBridge.ts 的导出类型，布局判断在 ForestViewport.ts。
- 安卓 `feature-fun/src/main/java/cn/xueba/client/game/` 下有 PreparationRoute.kt、PreparationModel.kt、LaunchStore.kt。准备页文案在 `feature-fun/src/main/res/values/strings.xml`。`app/src/main/java/cn/xueba/client/ForestLaunch.kt::forestPayload` 创建启动数据。Analytics.kt 与 ForestFakeEndpoint.kt 在 `core-network/src/main/java/cn/xueba/client/core/network/`。游戏进程在 `forest-game/src/main/AndroidManifest.xml` 声明。

## 卡 01 交付记录

| 步骤 | 本地提交 | 实测结果 |
|---|---|---|
| 01.01 环境摸底 | plaza-kit `3309183` | 三端基线、依赖版本和现有代码位置见上表。 |
| 01.02 配置与服务 | Go `24178c0`，进度 `fca3313` | 两进程读取同一份十项玩法配置。逐字段检查缺失、各数值 0 和负数，配置不合法时广场服务拒绝启动。验证 `PLAZA_UNAVAILABLE` 对应 HTTP 503。Go 构建、vet 和全仓竞态通过。 |
| 01.03 本地启动 | Go `7c91782`，进度 `afd1392` | `tools/local-service.sh test -json` 和 `tools/local-service.sh test -race -count=1 -json` 分别在新建的本机数据库上执行 17 个迁移，启动冒烟各通过 1 项。两轮各有 274 个顶层测试和 460 个子测试通过。逐名对照保留全部 716 条基线记录（含 171 条依赖 PostgreSQL），新增 18 条，0 失败、0 跳过。 |
| 本地合并 | Go main `f2fc253` | 森林复测 210/210，安卓全变体复测 325/325，另有 6/6 Python 测试，均与基线一致。 |

**本地启动实测**

- 在 Go 根目录前台运行 `tools/local-service.sh plaza-server`。对外端 `127.0.0.1:8090` 实测可连接，管理端 `curl -i http://127.0.0.1:8091/healthz` 实得 HTTP 200、`{"ok":true}`。对外端的健康路径和本阶段预留的 WebSocket 握手均返回 404。
- 启动 `tools/local-service.sh profile-api`，用本地身份头请求 `GET /api/config`，实得 HTTP 200，`plaza` 恰为 `{"capacity":20,"idleKickSeconds":600,"showNicknames":true,"backgroundLeaveSeconds":30}`。
- 两服务均用 `SIGHUP` 实测热加载。广场节点拒绝非法配置后继续返回健康，改正后记录重载成功。profile-api 更新后下发 capacity 24、showNicknames false，自动化另验证被拒绝的重载保留上个有效版本。
- 显式清空 `PLAZA_INTERNAL_TOKEN` 后，广场进程退出码 1，输出 `启动失败: PLAZA_INTERNAL_TOKEN is required`。profile-api 启动日志报告同一配置错误，原有 `GET /api/config` 仍返回 200，响应中省略广场段。

卡 01 验收项均已实测通过。本卡未变更界面，无截图。

## 卡 02 交付记录

- 02.01 · Go `a68e123`。迁移 018 在独立 PostgreSQL 上通过预检冲突、主键、计时约束、部分索引与回退重建测试。
- 02.02 · Go `b799133`。本机假 HTTP 节点、Redis 和 PostgreSQL 验证准入顺序、停留时长、最多三次席位申请、两秒超时、跨节点请离和并发反序完成。节点阻塞时数据库事务已提交，同一账号锁可获取，其他账号可同时进入。
- 02.03 · Go `c704d2f`。两项时长上报竞态测试通过，验证内部令牌、归属校验、并发八次重报和虚报截断、结束幂等、上海零点前后分别入账。家长报告合计森林和广场时长，对局数保持原值。
- 02.04 · Go `369c5ef`。已用 14 分 30 秒、另有 1 分钟未报时，两个入口均以 FUN_TIME_USED_UP 拒绝。逐项核对已记账差额、120 秒上限、2 小时活跃边界及已结束或未使用会话。
- 02.05 · Go `654104d`。已更新 `docs/practice-api.md` 的进入请求、成功响应、失败分支和 reserve 示例。接口文档测试已解析示例并核对到实际路由。

本地合并到 Go main `c67dc42`。

- 在独立的本机 PostgreSQL 和 Redis 环境实际运行 `tools/local-service.sh test -count=1 -json` 及 `tools/local-service.sh test -race -count=1 -json`，两轮各通过 285 个顶层测试与 461 个子测试，包含卡 02 的 11 个顶层测试；0 失败、0 跳过。两轮测试名称一致，启动冒烟也各通过 1 项。现有森林开局、捕获、结束、家长报告用例随全仓执行。
- `go build -mod=readonly ./...`、`go vet ./...` 与 Git 差异空白检查全部退出 0。本卡为后端改动，无界面截图。
- 卡 03 的节点可以直接复用 `internal/plaza/allocator.go` 的 NodeInfo、ReserveRequest 和 Reservation 定义。内部 HTTP 的头名为 `X-Internal-Token`，席位请求/响应样例已写入 `docs/practice-api.md` 的“多人广场”一节。迁移最新编号为 018。

## 卡 03 交付记录

- 03.01 · Go `d49abc8`。4 项纯逻辑竞态测试通过，覆盖满房回退、20 人争最后一席、30 秒到期回收和换连接后的清理。
- 03.02 · Go `505a0cb`。验证了管理端鉴权、合法预留、满额 409、重复撤销、就绪状态和 Prometheus 指标，原启动配置与双端口检查通过。
- 03.03 · Go `976cc3e`。独立 Redis 上实测登记即时出现、5 秒后更新人数与房间数，停止续期后最后一次登记满 15 秒自动过期。
- 03.04 · Go `93bfea9`。真实 WebSocket 验证 5 秒入场期限、口令仅限签发节点且只用一次、昵称开关、进出通知和同账号替换。实进程联测通过卡 02 的分配器申请席位并请离，另有热加载后优先回房的回归测试。

本地合并到 Go main `3632acf`。

- `tools/local-service.sh test -count=1 -json` 和 `tools/local-service.sh test -race -count=1 -json` 各运行 298 个顶层测试、465 个子测试，逐名一致。两轮各通过 763 条，其中本卡新增 17 条；0 失败、0 跳过。每轮在新建的本机 PostgreSQL、Redis 上执行迁移 001–018，并通过本地启动脚本冒烟检查。
- `TestPlaza03RegisteredProcessAdmission` 从 Redis 发现实际启动的广场节点，经卡 02 的分配器申请席位，按返回地址连接并收到欢迎消息。下一次心跳报告 1 人、1 个房间；管理员按会话请离后，连接收到 `REPLACED`。终止进程后最后一次登记按 15 秒 TTL 消失。
- `go build -mod=readonly ./...`、`go vet -mod=readonly ./...`、gofmt 和 Git 差异空白检查通过。本卡为服务端改动，无界面截图。

## 卡 04 交付记录

- 04.01 · Go `8933aa9`。实测首拍增量、静止空快照、两秒全量。真实 WebSocket 写入阻塞约五秒后断开，另一名玩家持续收拍；队列压缩保留进出事件。
- 04.02 · Go `a970c00`。可控时钟验证正常移动、越界、场内瞬移及同一时刻重复上报，纠正坐标与同房快照一致。
- 04.03 · Go `e217190`。超频、超长帧和累计三次解析失败通过 WebSocket 检查。可控时钟验证沉默、空闲、有效移动、两种家长时限及迟到包。
- 04.04 · Go `dc0090b`。SIGTERM 和管理接口各对 101 个真实连接验证 DRAINING、Redis 排空标记、席位 409 和进程退出。时钟测试验证 205 个席位分三批请离及 60 秒截止。
- 04.05 · Go `3494503`。替身核对 60、120、150 秒累计值、3 秒请求超时及最多五次结束重试。双进程专项竞态测试验证 5 秒限时、移动和落账；主动离场与到期离场的账目均与会话累计毫秒相等，对局数增量为零。
- 04.06 · Go `8ac37a7`。真实连接触发快照、请离和一次时长上报失败，核对指标和脱敏日志。完整普通及竞态测试各 799 项通过。

本地合并到 Go main `3a253d3`。两轮均在独立的本机 PostgreSQL、Redis 上运行迁移 001–018，并执行启动冒烟。每轮 314 个顶层测试、485 个子测试通过，两轮测试名完全一致。构建、go vet、gofmt 与 Git 差异空白检查通过。

双进程普通测试中，玩家只剩 5 秒可用时长。入场后修改家长设置，同房玩家能收到移动快照，原会话按入场时限收到 `FUN_TIME_USED_UP`。该会话最终记入 5089 毫秒，另一名主动离场的玩家记入 198 毫秒，两人的对局数均无增量。竞态轮分别记入 5084 和 197 毫秒。[两轮验收记录](reports/04/go-tests.txt)

## 卡 05 交付记录

- 05.01 · Go `11953ab`。机器人工具已实现首登、真实入场、随机走动、按已有占位留席；5 项专项竞态测试通过，含已经留足一席时探测退出并立即返回。

- 05.02 · Go `e55c4a4`。200 个满房、4000 个连接稳态 60 秒，单房 19＋1 单独验证所有席位移动，报告数据核对 1/1 通过。[压测报告](reports/05/压测.md)

- 05.03 · Go `818f792`。独立空库实跑脚本，主动离场记入 197 毫秒、对局增量 0。通过家长接口设置 15 分钟限额后，二次入场返回 403 FUN_TIME_USED_UP，未新增会话。

- 05.04 · Go `05c91d1`。README 已更新两进程启动、留席联调、压测复现及指标口径、环境变量、双节点发布和回滚说明。

本地合并到 Go main `15e77c7`。在两个独立的新建 PostgreSQL、Redis 环境分别运行 `tools/local-service.sh test -count=1 -json` 和 `tools/local-service.sh test -race -count=1 -json`。两轮均通过 320 个顶层测试、485 个子测试，逐名一致，0 失败、0 跳过，另各通过 1 项启动冒烟。本卡 6 项顶层 Go 测试在两轮中均执行。构建、go vet、gofmt、Git 差异空白检查通过。

- 满载稳态持续 60.009 秒。120018 个房间拍的 P99 ≤ 0.25 毫秒；单连接下行 3.738 KB/s，节点 CPU 为单核的 137.51%。19 个机器人预留一席的独立场次中，第 20 个客户端实收 3.681 KB/s，观察到全部 20 席移动。压测结束后，两个场次共 4020 笔会话均在临时库记为 ended。[压测报告与内存口径](reports/05/压测.md)
- 单独运行 `tools/plaza-e2e.sh` 时，首登 → 入场 → 移动 → 主动离开实际增加 197 毫秒。两轮全仓测试分别增加 193、197 毫秒，均与会话累计毫秒相等，对局数增量为零。家长设置后，两轮均以 403 FUN_TIME_USED_UP 拒绝再次进入。
- 两个实进程压测验收命令均退出 0；`python3 -I reports/05/test_report.py` 对原始数据和报告的核验通过。本卡无界面变更。

## 卡 06 交付记录

- 06.01 · Cocos `a3d728c`。分离森林与广场根节点并统一为 30 帧，启动参数专项测试通过。

- 06.02 · Cocos `bc6a85f`。4 项纯逻辑测试验证插值、边界、席位和八方向。

- 06.03 · Cocos `c3f49e6`。40 米方形场地、20 个环形出生点、八方向协议、平地移动与镜头已接入。移动测试 2/2 通过。Web 手机和平板已实测摇杆、拖动、双指缩放、键盘八方向和四边界。

- 06.04 · Cocos `cdb3afd`。实渲染确认名牌对齐、图集复用、双角色共用绘制批次和进出各 300 毫秒淡变。已核对本地跟随。

- 06.05 · Cocos `14bf41d`。8 名假玩家定时走动和进出，断开后停止更新。专项测试 3/3 通过，默认浏览器欢迎人数为 9 / 20。

- 06.06 · Cocos `2542acb`。手机和平板实触通过、完整 224 项测试通过。满员三档逐帧确认同屏，10 次销毁均恢复原有 4 节点。

本地合并到 Cocos main `919b87e`。独立工作树和合并后的主工作区各实跑 `npm test`，均有 224 项通过，0 失败、0 跳过。保留 210 项既有测试，新增 14 项 Plaza06 测试。Creator 3.8.8 命令行完成 Web 调试构建。两个森林入口和两个广场预览尺寸均实际启动。手机和平板实触验证了摇杆、拖视角、双指缩放，匹配和返回仅记录点击。两端均以八方向实测确认协议朝向，持续向四边移动分别停在 ±2000 厘米。[验收记录、截图和复测命令](reports/06/验收.md)

在 Apple M3、Metal、1280 × 720 的本机 Chromium 上逐帧核验 20 名训练家和 20 只精灵同屏。低、中、高档平均分别为 30.00、29.95、29.96 FPS。10 次销毁后每次都从 59 个节点恢复到 Explore 原有的同一组 4 个节点。运行期间的浏览器和回环服务已关闭。[实测数据](reports/06/performance.json)

## 卡 07 交付记录

| 步骤 | 本地提交 | 验证 |
|---|---|---|
| 07.01 最小连接 | plaza-kit `8b0ac94` | Xueba_Phone 的独立 `:game` 进程连接本机节点，实际走通 hello、welcome、ping/pong 和主动离场。[验证方法与实测](reports/07/原生入场.md) |
| 07.02 进入接口与真实连接 | Cocos `9f0b579` | 5 项网络测试覆盖会话刷新、原样使用下发地址、握手、心跳、协议帧和断开。 |
| 07.03 移动上报与纠正 | Cocos `b293dd0` | 4 项移动测试覆盖限频、静止去重、纠正期间输入和 150 毫秒平滑收敛。 |
| 07.04 流程与故障处理 | Cocos `30cf30a` | 11 项流程测试覆盖 1/2/4 秒重连、重新领口令、所有请离原因、准入结果、后台时限、到时前一分钟提示及过期回调。 |

本地合并到 Cocos main `c4c4f53`。基线 224 项测试全部通过，开发工作树和合并后的原主工作区分别实跑 `npm test`，各 244 项通过，0 失败、0 跳过。Creator 3.8.8 原生 Android 导出成功，游戏脚本 TypeScript 检查和 Git 差异空白检查通过。Go 和安卓产品代码无变更。

- 本地机器人从真实服务端快照观察到模拟器移动 1232 厘米。模拟器渲染对端移动 57 帧，其中 52 帧位于整厘米样本之间。对端退出后剩余一组角色，人数从 2 / 20 更新为 1 / 20。[操作、证据和复测命令](reports/07/设备验收.md)
- 手机和大屏横屏分别以 1688 × 780、1600 × 1200 截图。满员 60.14 秒里，29 个采样点均有 20 组角色参与绘制。训练家与精灵各有 16 至 20 个完整落在视口内，随走动变化。游戏绘制 29.09 FPS，SurfaceView 呈现 29.311 FPS。单客户端上行 293 字节、下行 212376 字节。[满员测量](reports/07/full-room.json)
- 停掉本机广场节点后，在场玩家看到重连提示，客户端重新申请三次，弹出「广场连接断开了」，原游戏进程存活。停服时从入口进入，出现「广场暂时进不去」，实触「直接开始游戏」进入原有森林新手引导。[故障验证](reports/07/outage.json)

## 卡 08 交付记录

| 步骤 | 本地提交 | 实测结果 |
|---|---|---|
| 08.01 匹配与回广场 | Cocos `14b1665` | 4 项新增用例验证过场 1.5 秒、关闭连接后开局、四类家长限制、网络失败回退、胜败结算和暂停退出。 |
| 08.02 安卓入口与主进程绑定 | 安卓 `18a3448` | 准备页进入广场，假服务返回离线标记，调试入口直达森林。七项埋点白名单和对照组限制有回归覆盖。 |
| 08.03 广场埋点 | Cocos `da09f0b` | 5 项新增用例覆盖七项事件、重连结果、停留时长、去重与字段范围。 |

本地合并至 Cocos main `9b99125` 和安卓 main `66dd09c`。Cocos 全套 253 项通过，安卓 debug 163、release 161、staging 15 项通过，0 失败、0 跳过；另有 6 项 Python 测试通过。常规调试 APK 构建成功，逐字节核对了全部 867 个 Creator 导出文件。

同一个平板游戏进程连续五轮匹配、结算、回广场，整棵场景每轮均恢复到 47 个节点，五轮的纹理与图形缓冲分配相同，进程 PSS 在第五轮回落。手机胜利和回广场、平板失败和再来一局，以及回原生后的学习计划高亮均经设备实触。两种尺寸均核对八个假玩家、对照组不可见、主进程服务绑定和退出后的解绑。另在常规包上让森林开局返回 403 STUDY_FIRST，屏幕显示对应原因，确认后重新分配广场。[两种布局截图、测量与复测命令](reports/08/验收.md)

## 卡 09 交付记录

| 步骤 | 本地提交 | 实测结果 |
|---|---|---|
| 09.01 联调 | plaza-kit `9ddc5cf` | 同一套本机 PostgreSQL、Redis、`profile-api`、`plaza-server` 上，`Xueba_Phone`（2340×1080）和 `Xueba_Tablet`（1600×1200）分别走通登录→准备页→广场走动→匹配→森林 30 秒真实捕获→胜/败结算→回广场→返回主页与卡册核账；常规交付包完成 20 人满房、家长 1 分钟限时与 4 项异常实测。[联调记录](reports/09/联调记录.md) |
| 09.02 逐条核对需求 | plaza-kit `8f1e5f7` | 覆盖 `需求文档.md` 全部 38 条 `PLZ` 编号与 7 项埋点事件，逐项附上测试名、截图、实测数值及取舍/待复测说明。[需求核对表](reports/09/需求核对.md) |
| 09.03 出包与交接 | plaza-kit `f4c70ab` | 交付常规调试包（145,129,023 字节，SHA-256 `dffedf65d8fa1830c02d239acf1aad481107d44986fe9e7243d24eddc755813f`），入场首帧 6,910 ms / `welcome` 6,980 ms，20 人满房 60.006 秒总流量 214.5 KB/min，4 项 `Plaza09` 自动化验收与三端全量测试通过。[交接说明](reports/09/交接说明.md) |

## 需要人处理

- 卡 07、卡 09 的安卓模拟器 20 人满员样本分别为 29.09 FPS（`SurfaceFlinger` 29.311 FPS）和无窗口 SwiftShader 软件渲染 25.202 FPS，低于 PLZ-52 的 30 FPS 目标（桌面 Chromium 三档为 30.00 / 29.95 / 29.96 FPS）。目标真机的满员帧率仍待人工复测。

- 卡 06 的附加 TypeScript 检查在改动前的 Cocos `771c3e7` 和合并代码上得到同一条既有诊断：`AudioBus.ts(57,19): error TS2339: Property 'userActivation' does not exist on type 'Navigator'.` 使用 Creator 3.8.8 自带 TypeScript 检查整个 assets/scripts 时可复现。现有 Web/Android 构建和 253 项测试均通过。

- 线上发布前需配置网关 `/plaza/ws` WebSocket 路由（空闲超时 ≥ 60 秒、拦截公网 `/internal/` 与管理端口）、各广场节点客户端可直达的 `PLAZA_PUBLIC_WS_URL` 及共享 `PLAZA_INTERNAL_TOKEN`，并按产品计划决定是否补充昵称敏感词过滤与正式广场美术。

## 自行决定的事项

- 工作包假定共同父目录是统一仓库，本机是三个独立 Git 仓库。将新解出的 plaza-kit 单独纳入本地 Git，基线和进度提交到该仓，广场代码提交到 Go 仓。保留 Cocos 原有工作区修改。
- Go module 实为 `xueba.local/server`，后续以 go.mod 为准。基线缺少 `tools/local-service.sh`，使用上面的现有命令摸底，01.03 补建入口。广场默认 8090、8091 与六人项目未启用的 battle-server、admin-api 默认端口相同，同时运行时应覆盖广场监听地址。
- 两服务共用原有 SIGHUP 重载机制。profile-api 缺少内部令牌时关闭广场配置并保留原有接口，独立 plaza-server 则拒绝启动。脚本只在本地入口给出测试令牌默认值，显式空串用于验证缺令牌路径。
- 卡 02 在会话表同时保存已见上报的累计最大值与实际入账值。超过墙钟上限的报告被截断后，即使稍后重试相同值，也不能再增加账面时长。
- 卡 02 使用账号锁内取得的 PostgreSQL 事务编号为并发进入排序。Redis 在更新账号位置时检查该顺序；较早进入的慢请求若已被取代，则释放席位并返回 PLAZA_UNAVAILABLE。候选节点人数相同时按节点编号排序。
- 卡 02 的进入接口总请求期限为 12 秒，含最多三次两秒的节点尝试；失败后另留最多四秒登记未使用状态并尽力释放席位。允许时段和每日额度同时到期时，请离原因为 OUT_OF_WINDOW。

- 卡 03 的圆形出生点使用场地半边长的一半作为半径，默认 1000 厘米。席位 0 在正 X 轴，其余沿正 Z 方向等角排列，出生朝向为 0。卡 06 可按此对齐。
- 房间创建时固定席位编号范围。容量热调后已有席位与预留继续有效，旧房接收新预留时同时遵守原房容量和当前配置上限。新开的房间使用新容量。同等拥挤的房间按房间编号排序，席位从最小空号开始分配。
- 节点默认登记实际监听端口。可用 `PLAZA_PUBLIC_WS_URL` 指定客户端访问地址，用 `PLAZA_ADMIN_URL` 指定服务间访问地址。管理端的健康、就绪和指标检查与席位接口共用内部令牌。首次登记成功后就绪，最后一次登记过期时失去就绪状态。
- Web 预览和节点可以不同源。WebSocket 只凭首帧中的一次性口令入场；版本不匹配返回 `BAD_MESSAGE`，无效、过期或用过的口令返回 `TOKEN_INVALID`。按会话撤销席位允许重试，已离场时也返回 204。

- 卡 04 的时长上报地址由 `PLAZA_PROFILE_API_URL` 指定，本机缺省为 `http://127.0.0.1:8081`。结束上报首次重试等待 50 毫秒，之后翻倍，共最多五次重试；节点排空的 60 秒截止同样适用于剩余重试。
- 连接积压到 32 条时先清除旧快照，进出事件维持原有顺序。如果清除后仍全是非快照消息，后续快照等待下一拍，新增非快照事件导致该连接断开并可重新入场。已阻塞的写入按 5 秒超时断开。
- 指标端点同时给出实际收发消息累计数和最近采样周期的每秒速率；请离计数对应成功写出的终止消息。节点的请离日志只写协议原因。

- 卡 05 机器人用回环 HTTP/WS 和本地身份头，按开放教材和当前配置完成首登。常规走动约每 110 毫秒发送一次，为节点每秒最多 10 条移动的滑动窗口留出调度余量。留席模式按欢迎消息中的已有玩家数补位，若已经恰好留足，探测连接退出后立即返回。
- 端到端测试在临时库预置同一上海自然日已用 899950 毫秒、1 局的历史用量。真实停留跨过现有家长接口的最小正值限额 15 分钟，再通过该接口设置限额并核对二次进入。该夹具只缩短等待时间。
- 卡 05 的流量读数统计单客户端实际收到的 WebSocket 字节，含帧头；CPU 的 100% 对应一个核心。64 KB 内存目标按十进制比较：满载前后的 RSS 峰值增量均摊为 61.14 KB/连接，计入空节点基础开销后为 64.82 KB/连接，超出 0.82 KB/连接。后续容量规划可据此计入进程基础开销。

- 卡 06 的原生启动参数缺少本人昵称，自己的名牌暂显示金色“训练家 Lv.N”，等级取出战精灵。Web 假数据预览使用等级 3，且只有 mock 构建或编辑器预览启用假玩家。已有假玩家的席位在圆周上分散，默认 8 名，`bots=19` 只在该预览中生效。
- 广场与森林共用角色清单、图集加载函数和输入。广场在自己的根节点下持有绘制批次及素材引用，销毁时按 Cocos 先清理子节点、后调用组件销毁回调的顺序释放。触屏推远摇杆切换奔跑，键盘沿用 Shift。用独立工作树完成开发，主工作区原有修改已保留。

- 卡 07 的初次原生连接在 Xueba_Phone 上实测；随后该模拟器遇到图形错误，重启时磁盘空间不足。界面与联网验收改用卡片允许的一台 Xueba_Tablet 加本机机器人，在同一 AVD 以两种尺寸重新启动游戏。启动参数通过同签名的测试 APK 注入，正式准备页传参留给卡 08。
- 卡 07 以 15 秒作为进入接口的客户端超时，为服务端 12 秒席位分配留出传输时间。读取不到后台离场配置时采用方案默认的 30 秒；原生时钟若曾暂停，回到前台按实际墙钟补做离场。BAD_MESSAGE 使用既有的断开弹窗。重连期间其他角色停在最后位置并淡至 30% 不透明度。
- 卡 07 在连续十条移动上报之间为服务端的滑动窗口预留 20 毫秒抖动余量。收到纠正后以服务器给出的坐标继续计算输入，画面和镜头在 150 毫秒内对齐。服务端对旧档案返回空装扮时使用现有默认训练家和经典装。

- 卡 08 选用 1.5 秒匹配过场。匹配被家长限制时在广场显示原因，确认后重新申请席位并服从当时的准入规则。后台超时、节点排空按断线计离场，允许时段结束按时间用完计。原生准备页拦截的请求由准备页记录拒绝；成功启动时由游戏经现有桥上报。
- 卡 08 的两种横屏尺寸均在同一个只读 API 35 平板模拟器验证。用独立观察版加速战斗到结算并测量内存，另在不带观察脚本的常规调试包验证家长限制。Cocos 主工作区原有的其他任务修改已保留。

- 卡 09 在磁盘空间恢复后依次启动 `Xueba_Phone`（2340×1080，440 dpi）与 `Xueba_Tablet`（1600×1200，240 dpi）两台只读 API 35 模拟器（`-gpu swiftshader_indirect`），连接同一套本机 PostgreSQL、Redis、`profile-api` 与 `plaza-server` 走通全链路（手机走击败守护者通关结算，平板走捕获后三按钮失败结算）。
- 卡 09 的 1 分钟家长限时验证不改动生产配置（`PUT /api/parent/control` 最小正值每日限额为 15 分钟），在临时库预置当日 14 分钟（840,000 毫秒）历史用量并经真实家长接口设 15 分钟上限，使入场剩余额度恰好为 1 分钟（60,000 毫秒），在常规交付包上实测约 1 分钟服务端请离、二次进入 403 拒绝与原生家长报告汇总。
