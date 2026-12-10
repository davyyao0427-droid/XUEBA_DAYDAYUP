# 学霸天天练 · XUEBA_DAYDAYUP

学霸天天练是一套 Android 横屏英语练习应用。孩子可以完成每日学习 PK、背单词、领取和培养精灵，先进入多人广场与其他孩子和搭档同屏走动，再点「匹配」进入森林关卡探索和捕获精灵。家长端可以查看包含广场与森林时长的学习记录、设置每日使用时长与可用时段。应用由 Kotlin / Jetpack Compose 客户端、Go 服务（`profile-api` 与 `plaza-server`）、PostgreSQL、Redis 和 Cocos Creator 3.8.8 广场及森林关卡组成。

## 直接运行

**安卓体验**　从[下载安装包](https://github.com/davyyao0427-droid/XUEBA_DAYDAYUP/releases/latest)获取 `xueba-plaza-debug.apk`，安装到 Android 8 或更高的 ARM64 手机、平板或模拟器。首次打开后，在登录页点「学霸天天练」进入「网络调试」，选择「假数据」并应用，再用一个正整数作测试账号登录。新用户从引导开始，老用户可直接从主页点「趣味练 → 进入广场」看到自动走动的离线假玩家，点「匹配」进入森林关卡。

**浏览器体验广场与森林**　从同一发布页下载 `forest-web-mock.zip`，解压后在含有 `index.html` 的目录运行以下命令：

```sh
python3 -m http.server 8789 --bind 127.0.0.1
```

- 打开 <http://127.0.0.1:8789/?entry=plaza> 可直接体验多人广场（加 `&bots=19` 可预览 20 人满员同屏），点右下角「匹配」进入森林。
- 打开 <http://127.0.0.1:8789/> 可直接进入森林探索、答题和战斗（桌面用 WASD 移动、鼠标调整视角、E 互动）。

## 运行带数据库与多人广场服务的版本

先安装 Git、Go 1.23 或更高版本和带 Compose v2 的 Docker，并启动 Docker。克隆项目后启动服务，脚本和示例教材都包含在仓库中：

```sh
git clone https://github.com/davyyao0427-droid/XUEBA_DAYDAYUP.git
cd XUEBA_DAYDAYUP/fun-game-workspace/fun-game-server
./tools/local-service.sh start
```

启动脚本自动完成 16 项数据库迁移、导入示例教材，并同时启动 `profile-api`（`127.0.0.1:8081`）和 `plaza-server`（WebSocket `127.0.0.1:8090/plaza/ws`、管理端 `127.0.0.1:8091`）。保持该终端运行，另开一个终端检查服务或用机器人填满广场：

```sh
curl -fsS http://127.0.0.1:8081/readyz

# 启动 19 个真实走动的机器人，为模拟器或客户端留出第 20 席
go run -mod=readonly ./cmd/plaza-bots -url http://127.0.0.1:8081 -leave-free 1 -duration 5m
```

Android 模拟器或 USB 真机同时与本机机器人进同一房间时，可在电脑执行 `adb reverse tcp:8081 tcp:8081` 与 `adb reverse tcp:8090 tcp:8090`，应用内「网络调试」选择本机服务并填 `http://127.0.0.1:8081`（仅用模拟器时也可填 `http://10.0.2.2:8081` 并设 `PLAZA_PUBLIC_WS_URL=ws://10.0.2.2:8090/plaza/ws`）。完整参数、压测与停服步骤见[服务端说明](fun-game-workspace/fun-game-server/README.md)及[多人广场交接说明](plaza-kit/reports/09/交接说明.md)。

## 从源码构建与测试

| 目录 | 内容 | 入口 |
| --- | --- | --- |
| `plaza-kit/` | 多人广场需求、前后端方案、9 张开发任务卡、进度及分卡验收报告与截图 | [广场进度](plaza-kit/PROGRESS.md) · [需求核对](plaza-kit/reports/09/需求核对.md) · [广场交接](plaza-kit/reports/09/交接说明.md) |
| `xueba-android/` | Android 应用、做题引擎、精灵与家长功能、广场入口与宿主保活桥 | [安卓说明](xueba-android/README.md) · [前端交接](cocos-explore-map/reports/f10/交接说明.md) |
| `cocos-explore-map/` | Cocos 广场与森林共场景、脚本、贴图、模型、音乐、导出工具 | [森林工程说明](cocos-explore-map/README.md) |
| `fun-game-workspace/fun-game-server/` | Go `profile-api`、`plaza-server`、`plaza-bots`、数据库迁移、示例教材与测试 | [服务端说明](fun-game-workspace/fun-game-server/README.md) |
| `cocos-explore-map/design/` | 设计规范、原型图、设计素材 | [设计说明](cocos-explore-map/design/README.md) |
| `cocos-explore-map/reports/` | 前端分卡验收、手机和平板截图 | [前端进度](cocos-explore-map/PROGRESS.md) · [最终验收](cocos-explore-map/reports/f10/验收.md) |
| `cocos-explore-map/docs/` | 服务端与森林进度、任务卡、森林实机截图和测试日志 | [共享进度](cocos-explore-map/docs/PROGRESS.md) · [森林验收](cocos-explore-map/docs/reports/) · [实测截图](cocos-explore-map/docs/screens/) |

在仓库根目录使用 JDK 17、Python 3 和 Android SDK 35 可直接通过随库 `forest-game-debug.aar` 构建带多人广场和森林关卡的调试包。完整命令见[安卓构建说明](xueba-android/README.md)：

```sh
(cd xueba-android && ./gradlew :app:assembleDebug)
```

运行广场与森林纯逻辑测试需要 Node.js 22.18 或以上：

```sh
(cd cocos-explore-map && npm test)
```

生产接入需另行配置网关 `/plaza/ws` WebSocket 路由、各广场节点公网地址、内部鉴权令牌、正式账号与埋点 SDK、HTTPS 服务、签名、隐私文案及正式教材图音，详见[多人广场交接说明](plaza-kit/reports/09/交接说明.md)与[前端交接说明](cocos-explore-map/reports/f10/交接说明.md)。

森林资源逐项来源见[素材清单](cocos-explore-map/docs/reports/M13-素材清单.csv)。开发日志保留验收时的日期、结论及原工程提交号，公开副本已清理设备标识和机器路径。随包第三方声明见 [third-party-notices](third-party-notices/)。

## 本次发布验证

| 项目 | 验证结果 |
| --- | --- |
| Go 服务端（含多人广场） | 新 PostgreSQL 库完成 16 项迁移并导入示例教材。`profile-api` 与 `plaza-server` 普通及竞态测试全部通过（0 失败、0 跳过）；单节点 200 房 4,000 并发连接稳态 60 秒房间拍 P99 ≤ 0.25 ms。 |
| Android 客户端 | 随库更新带多人广场的 `forest-game-debug.aar`，构建出可安装的 ARM64 调试包 `xueba-plaza-debug.apk`，签名验证通过；全变体 339 项单元测试及 6 项 Python 工具测试全部通过。 |
| Cocos 广场与森林 | 253 项单元测试全部通过（0 失败、0 跳过）。手机与平板两台独立模拟器在同一套本机服务上走通「登录 → 准备页 → 广场走动 → 匹配 → 森林捕获 → 结算 → 回广场 → 主页/卡册」，常规包 20 人满房流量 `214.5 KB/min`，家长限时请离与 4 项异常恢复均实测通过。 |

发布页提供带多人广场的调试 APK、两份 Web 构建、9 张广场卡开发记录包及完整源码包，校验值见附件 `SHA256SUMS`。
