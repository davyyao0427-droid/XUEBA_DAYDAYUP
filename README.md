# 学霸天天练 · XUEBA_DAYDAYUP

学霸天天练是一套 Android 横屏英语练习应用。孩子可以完成每日学习 PK、背单词、领取和培养精灵，再和搭档一起进入森林。家长端可以查看学习记录、设置使用时长。应用由 Kotlin / Jetpack Compose 客户端、Go 服务、PostgreSQL、Redis 和 Cocos Creator 3.8.8 森林关卡组成。

## 直接运行

**安卓体验**　从[下载安装包](https://github.com/davyyao0427-droid/XUEBA_DAYDAYUP/releases/latest)获取 `xueba-forest-debug.apk`，安装到 Android 8 或更高的 ARM64 手机、平板或模拟器。首次打开后，在登录页点「学霸天天练」进入「网络调试」，选择「假数据」并应用，再用一个正整数作测试账号登录。新用户从引导开始，老用户可直接体验主页。安装包包含原生森林关卡。

**浏览器体验森林**　从同一发布页下载 `forest-web-mock.zip`，解压后在含有 `index.html` 的目录运行以下命令，再打开 <http://127.0.0.1:8789/>。桌面用 WASD 移动、鼠标调整视角、E 互动。该入口可以独立运行森林探索、答题和战斗。

```sh
python3 -m http.server 8789 --bind 127.0.0.1
```

## 运行带数据库的版本

先安装 Git、Go 和带 Compose v2 的 Docker，并启动 Docker。克隆项目后启动服务，脚本和示例教材都包含在仓库中。

```sh
git clone https://github.com/davyyao0427-droid/XUEBA_DAYDAYUP.git
cd XUEBA_DAYDAYUP/fun-game-workspace/fun-game-server
./tools/local-service.sh start
curl -fsS http://127.0.0.1:8081/readyz
```

Android 模拟器在「网络调试」中选择本机服务，地址填写 `http://10.0.2.2:8081`。USB 真机先在电脑执行 `adb reverse tcp:8081 tcp:8081`，应用内使用 `http://127.0.0.1:8081`。用相同测试账号重新登录可读取之前的练习记录。服务使用开发身份校验，适于在本机联调。配置和停服步骤见[服务端说明](fun-game-workspace/fun-game-server/README.md)。

## 从源码构建与测试

| 目录 | 内容 | 入口 |
| --- | --- | --- |
| `xueba-android/` | Android 应用、做题引擎、精灵与家长功能、原生游戏桥 | [前端交接](cocos-explore-map/reports/f10/交接说明.md) |
| `cocos-explore-map/` | Cocos 场景、脚本、贴图、模型、音乐、导出工具 | [森林工程说明](cocos-explore-map/README.md) |
| `fun-game-workspace/fun-game-server/` | Go API、数据库迁移、示例教材与测试 | [服务端说明](fun-game-workspace/fun-game-server/README.md) |
| `cocos-explore-map/design/` | 设计规范、原型图、设计素材 | [设计说明](cocos-explore-map/design/README.md) |
| `cocos-explore-map/reports/` | 前端分卡验收、手机和平板截图 | [前端进度](cocos-explore-map/PROGRESS.md) · [最终验收](cocos-explore-map/reports/f10/验收.md) |
| `cocos-explore-map/docs/` | 服务端与森林进度、任务卡、森林实机截图和测试日志 | [共享进度](cocos-explore-map/docs/PROGRESS.md) · [森林验收](cocos-explore-map/docs/reports/) · [实测截图](cocos-explore-map/docs/screens/) |

在仓库根目录运行纯逻辑测试需要 Node.js 22.18 或以上。

```sh
(cd cocos-explore-map && npm test)
```

生产接入需另行配置正式账号与埋点 SDK、HTTPS 服务、签名、隐私文案及正式教材图音。当前可自行部署的版本使用开发登录与示例内容。构建与验收所用工具版本、设备条件和生产接入点见[交接说明](cocos-explore-map/reports/f10/交接说明.md)。

森林资源逐项来源见[素材清单](cocos-explore-map/docs/reports/M13-素材清单.csv)。开发日志保留验收时的日期、结论及原工程提交号，公开副本已清理设备标识和机器路径。随包第三方声明见 [third-party-notices](third-party-notices/)。
