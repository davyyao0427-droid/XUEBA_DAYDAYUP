# 森林关卡探索

这是「完美同步练」森林关卡的 Cocos Creator 3.8.8 Web 项目。目标地图取自种子 1234 的森林，可行走区域为 192 × 192 米。玩家操作一名训练家，所选精灵在身边跟随并自动战斗。各阶段的可用功能见 [开发进度](docs/PROGRESS.md)。

## 交付范围

本仓两份构建都是单人森林 Web 原型。`explore-mock` 提供角色选择和调试面板，`explore-server` 从账号读取出战选择。两者在击败守卫后进入传送门结算，本局拾取的道具和经验用于本局战斗。

本仓库的 Android 应用通过原生游戏桥进入单人森林关卡；Web 模拟版还可独立运行。六人联机项目另有历史方案，学霸天天练的部署入口见[仓库首页](../README.md)。[历史两版验收说明](docs/reports/M11.md)

## 森林数值台

在项目根目录运行 `npm run balance`，浏览器打开 [本机工作台](http://127.0.0.1:8788/)。需要 Node 22.18 或更高版本。首次在新电脑运行时，先执行 `node tools/codex/build-web.mjs mock` 生成可试玩的 Web 包。

1. 在「参数工作台」搜索玩法、中文名称或技术键，例如「跳跃高度」「开笼费用」。点选参数，输入新值后即可看到影响、风险和能推算的结果。点击「保存到草稿」后可关闭并继续。
2. 在「精灵档案」选择编号，切换「出战搭档」「作为野怪」或「角色动画」。可以只覆盖一个字段。「恢复继承」让该字段重新跟随公共规则。同编号最终守卫使用守卫的战斗规则。
3. 改地图后，在「地图预览」点击「生成草稿预览」，对照出生点、坡道、完整池塘和可达格数。此步骤读取本机原始导出 `tools/map-export/out/forest_1234_raw.json`。换机后可按下文的地图导出命令补齐。
4. 点「对照试玩」，选择同一只搭档，分别打开项目默认和草稿。每个标签页是一局新游戏，两版使用种子 1234。工作台试玩从本次配置的视野和音量开始，普通游戏会读取玩家自己的暂停设置。
5. 点「审阅与定稿」核对全部差异，再点「设为项目默认」。页面写入项目配置和所需地图。下次运行现有的两条 Web 构建命令时，两个版本会采用定稿。版本记录可恢复任一历史版本。独立编辑中的草稿继续保存在本机。

草稿与历史保存在 `local/balance/`，随包定稿保存在 `assets/resources/config/balance.json`，定稿地图保存在 `assets/resources/maps/`。配置采用 `{ "version": 1, "values": { "MOTOR.jump": 9 } }` 这样的稀疏覆盖，清除覆盖后使用继承值。实际版的账号选择继续使用原搭档接口。可设 `BALANCE_PORT` 更换监听端口，测试时设置 `BALANCE_DATA_DIR` 可把草稿、定稿和地图写到独立目录。

完整的浏览器验收使用隔离临时目录，可运行 `node --import ./tests/_loader.mjs tools/codex/verify-m10.mjs`。两版随包配置的实机检查使用 `node tools/balance/verify-bundles.cjs`。截图与验证结果见 [M10 报告](docs/reports/M10.md)。

### 森林复玩对照

运行 `npm run replay-study`，打开终端给出的布局 A 或布局 B。两组使用同一张森林、同一只搭档和相同的首箱题目；可以刷新重玩。试验使用独立临时草稿，按 Ctrl+C 后清理。观察时可记下孩子第二局去了哪里、是否再次寻找宝箱或祭坛，以及是否愿意开始下一局。

## 素材与代码

| 目录 | 内容 |
| --- | --- |
| `assets/bundles/trainers/` | 经典装与骑士装，每套含四位训练家的图集、头像和清单 |
| `assets/bundles/companions/` | 96 只精灵的图集、动画和目录 |
| `assets/resources/` | 关卡贴图、模型、UI、音乐与五种属性的配置 |
| `assets/scripts/core/` | 可独立在 Node 中测试的游戏逻辑 |
| `assets/scripts/game/`、`vfx/`、`net/` | Cocos 组件、特效和选择下发 |
| `tools/asset-import/`、`tools/map-export/` | 本地素材导入和地图导出 |
| `tools/data/` | 可选历史开发参考，由维护者从有权使用的来源导入。公开包的游戏与单元测试使用已提交的配置 |
| `tests/`、`docs/` | 测试、方案、里程碑任务卡及报告 |

## 检查

在项目根目录使用 Node 22.18 或更高版本执行 `npm test`。下列里程碑验收命令还会读取当时的本地输入、历史构建或设备证据。

```sh
npm test
node tools/codex/check.mjs
node tools/codex/check.mjs --milestone M09
node tools/codex/check.mjs --scan build
```

补导素材时，从 [输入清单](tools/codex/inputs.json) 取对应路径。只补训练家或游戏公共素材可分别运行以下命令。导入器使用 Python 3.9+ 标准库，在本项目写入结果。

```sh
python3 -I tools/asset-import/import_assets.py --only trainers --trainers-zip "/实际路径/四位训练家角色素材包.zip"
python3 -I tools/asset-import/import_assets.py --only app --app-public "../perfect-sync/app/public"
```

UI 原图位于 `assets/resources/ui/icons/`。M01 报告记录了后期可直接同名替换的九张图标。核查外发素材时可用[逐项核对表](docs/reports/M13-素材清单.csv)找到源文件和两版构建中的位置，运行 `python3 -I tools/codex/audit-release-assets.py` 可在本机复核。

## 森林地图预览

[种子 1234 的俯视对照图](docs/map-preview.png) 左侧为原图，右侧为截取地形。[M02 报告](docs/reports/M02.md) 列出池塘、障碍数量、补建坡道和连通性结果。

复现时先运行 `node tools/map-export/serve.mjs ../perfect-sync/app/public`。在另一终端依次运行下列命令。导出与绘图均使用本机 Chromium，通过 `--chromium "/实际路径/可执行文件"` 可以选择已有版本。原始导出保存在 `tools/map-export/out/`，已有原始文件时可直接从第二条开始。

```sh
node tools/map-export/export.mjs
node tools/map-export/crop.mjs
node tools/map-export/preview.mjs
node tools/codex/check.mjs --milestone M02
```

## 场景启动与操作

**编辑器预览**　用 Cocos Creator 3.8.8 打开本目录，打开 `assets/scenes/Explore.scene` 并选择浏览器预览。默认由经典装蓝色男孩带领 174 号电纹猫。

**构建**　在项目根目录运行下列命令。Creator 可执行文件路径来自 [输入清单](tools/codex/inputs.json)。构建脚本分别指定 Web Desktop 的项目名和输出名，入口模板据此写入模式。两份完整产物位于 `build/explore-mock/` 和 `build/explore-server/`。macOS 下脚本限制 Creator 只访问本机。

```sh
node tools/codex/build-web.mjs mock
node tools/codex/build-web.mjs server
```

**模拟版**　在单独的终端运行下列命令，打开[模拟版](http://127.0.0.1:8789/index.html)。可用 URL 指定训练家、骑士装和精灵，例如[骑士装橙色女孩与金角甲](http://127.0.0.1:8789/index.html?trainer=orange&knight=1&sprite=129)。探索中按 Tab 可切换训练家、勾选骑士装，用前后按钮或下拉列表选精灵。「应用选择」会同步角色外观、头像、属性和技能，保留本局位置、生命、背包和已取得的技能强化。Esc 取消。

```sh
PORT=8789 node tools/map-export/serve.mjs build/explore-mock
```

**实际版**　在单独的终端运行 `node tools/mock-server/server.mjs`，再打开[实际版本地入口](http://localhost:8790/__mock/login)。浏览器领取测试 Cookie，进入森林时从同域接口取得骑士装紫色女孩与 187 号浪纹獭。生产宿主按契约返回自己的选择。异常场景链接、字段和时装优先级见[接口文档](docs/LOADOUT_API.md)。

接入现有 App 时，确认出战后调用实际版随包的 `saveForestSelection`，保存完成再打开 `/explore/`。从本仓库根目录运行 `python3 -I tools/codex/package-app-release.py ../fun-game-workspace/fun-game-server`，可生成含两种 Linux 架构 Go 服务、网页、SQL 及部署说明的 `build/app-deploy/forest-go-release.tar.gz`。


| 操作 | 按键 |
| --- | --- |
| 移动、跑、跳 | WASD 或方向键、Shift、空格 |
| 互动 | E |
| 技能升级三选一 | 点击强化卡或按 1～3 |
| 答题、选择奖励 | 点击选项或按数字键 1～4，Esc 可离开答题 |
| 查看背包、祝福和研究度 | B 或点击右下角道具栏 |
| 伙伴终极技 | R 槽充满后按 R |
| 旋转、缩放镜头 | 鼠标拖动或 Q/E、滚轮 |
| 暂停、设置、返回 | Esc |
| 模拟版测试面板 | 探索时按 Tab 打开，应用或 Esc 返回 |

**触屏操作**　左手轻推摇杆行走，推至外圈奔跑。右手拖动空白区域转镜头，点「跳跃」越过矮障碍，靠近宝箱或祭坛后点「互动」。答题和领奖直接点画面里的选项。点「背包」「大招」或暂停键可执行相应操作。手机横屏有更多空间同时查看场景和操作区。

### USB 安卓真机调试

平板上的「森林 USB 试玩」用系统 WebView 连接本机账号选择版。先运行上文的实际版构建和本地模拟服务，再用本机 Android SDK 生成调试壳并启动。下列命令用于只接了一台设备的情况。

```sh
tools/android-qa/build.sh
adb install -r build/android-qa/forest-usbqa.apk
adb reverse tcp:18790 tcp:8790
adb shell am start -n org.perfectsync.forest.usbqa/.ForestActivity
pid=$(adb shell pidof -s org.perfectsync.forest.usbqa | tr -d '\r')
adb forward tcp:9222 "localabstract:webview_devtools_remote_$pid"
node tools/codex/verify-m16.mjs --port 9222 --url http://127.0.0.1:18790/ --reload --adb "$(command -v adb)" --serial "$(adb get-serialno)" --screenshot build/android-qa/device.png
node tools/codex/measure-android.mjs --cdp http://127.0.0.1:9222 --url http://127.0.0.1:18790/ --seconds 12 --windows 1
```

取样时游戏应在前台，打开答题、暂停或结算面板会中断本次采样。调试结束后可执行 `adb forward --remove tcp:9222`；结束 USB 试玩再执行 `adb reverse --remove tcp:18790`。实测条件和结果见 [M16 真机报告](docs/reports/M16.md)。

**森林战斗（M06）**　默认由 174 号电纹猫自动索敌与施放。模拟版网址加上 `?sprite=187` 可换成浪纹獭，支持目录中的全部 96 个编号。靠近击败敌人后掉落的经验球即可拾取。打开背包、答题或选择强化时，森林中的战斗暂停。

普通新局会重新打乱本地英语题，宝箱与祭坛共用一副 100 题的题池，同轮抽完才会重复。答错的题在本次挑战内重做。数值工作台的对照局按地图种子复现题序，方便比较两套配置。[抽题回归记录](docs/reports/M12.md)

技能效果和变体见 [精灵映射](assets/bundles/companions/vfx-map.json)。例如，在 `overrides` 中添加 `"133": {"archetype": "beam", "variant": "twin-ray"}`，日冕雷昂就会使用双光束。运行 `node tools/asset-import/build_vfx_map.mjs` 可从素材目录重新生成映射并保留人工覆盖。[浏览器验收与 1080p 压测](tools/codex/verify-m06.cjs)

**最终守卫（M07）**　森林倒计时结束时，237 号绒蒲眠兽会在训练家附近现身。也可以走到守护者祭坛，按 E 提前开战。血条的两条刻度标出 66% 和 33% 生命，低于半血时守卫进入狂暴。击败守卫后，走到传送门按 E 结算。训练家倒下会进入失败结算，两种结局都可以选择「重新探索」。

在模拟版浏览器控制台运行 `window.__explore.setTime(595)`，继续游戏五秒即可观看入场。用 `window.__explore.state()` 查看战斗阶段、双方生命和传送门位置。[M07 实机验收](tools/codex/verify-m07.cjs)

**界面与声音（M08）**　暂停后可调整视野、总音量、音乐和音效，切换小地图的显示和朝向。浏览器会记住设置。点击画布或按键后即可听到音乐，守护者入场时切换战斗曲，结算时播放菜单曲。关卡里的普通技能自动施放，R 槽随探索时间、击败敌人和受击蓄力。

运行 `node tools/vfx-bake/bake_sfx.mjs` 可在本机将合成音效写入 `tools/vfx-bake/out/`。浏览器内可直接使用 WebAudio 播放。[M08 验收脚本](tools/codex/verify-m08.cjs)

## 模拟版调试与总验证

浏览器控制台的 `window.__explore` 只在模拟版注册。位置按森林世界坐标计，单位为米。

| 调用示例 | 作用 |
| --- | --- |
| `__explore.state()` | 查看当前搭档、双方状态、击败数、时间和传送门。 |
| `__explore.teleport(0, 0)` | 移到指定位置，按当前地形落地。 |
| `await __explore.press('KeyW', 500)` | 向游戏画布发送按下和松开，时长以毫秒计。 |
| `__explore.setTime(595)` | 跳转探索计时，再过五秒触发守护者。 |
| `__explore.spawn('wild')` | 生成普通野怪，也可传 `'elite'`、`'boss'` 或目录中的精灵编号。 |
| `await __explore.loadout({ trainer: 'green', knight: true, sprite: 187 })` | 载入选中的搭档，省略字段沿用当前选择。返回 `true` 表示已切换。 |

启动两项本地托管后运行 `node tools/codex/verify-m09.cjs loadout` 和 `node tools/codex/verify-m09.cjs gameplay`。前者从游戏实际绑定的贴图与技能检查八套训练家、96 只精灵和接口回退。后者重跑交互、战斗、守护者、界面、音频和 1080p 压测。打开编辑器预览后可运行 `node tools/codex/verify-m09.cjs editor`。截图和验收数据见 [M09 总验证报告](docs/reports/M09.md)。
