# 现状与输入（打包时：2026-11-20）

## 1. 已完成
上一位开发者（另一个 AI 会话）在方案获批后完成了以下工作，随后会话中断：

| 项 | 状态 | 位置 |
|---|---|---|
| 目录骨架 | 已建，大部分目录是空的 | `assets/{scenes,scripts/{core,game,vfx,net},effects,resources/*,bundles/*}`, `tools/*`, `tests/` |
| 项目文件 | 曾经写入，后来丢失；**打包时已从记录中恢复** | `package.json`（creator 3.8.8，type 3d）、`tsconfig.json`、`.gitignore` |
| 素材导入脚本 | 同上，已恢复 | `tools/asset-import/import_assets.py` |
| 精灵 | 已导入 96 只（属性：水 37、土 26、一般 16、雷 13、钢 4） | `assets/bundles/companions/<no>/{all_128.png,animations.json}` 和 `catalog.json` |
| 训练家 | 已导入 classic 和 knight 两套，每套 4 张 1536×1024 图集，以及 manifest | `assets/bundles/trainers/{classic,knight}/` |
| 森林贴图 | ground/cliff/path/atlas.png/atlas.json | `assets/resources/textures/forest/` |
| 通用贴图 | atlas.png/atlas.json/hazards.png | `assets/resources/textures/common/` |
| 模型 | 53 个 glb，**包含越界素材，待 M01 清理** | `assets/resources/models/` |
| 图标 | ui/icons 70 个，ui/types 18 个，**包含越界素材，待 M01 清理** | `assets/resources/ui/` |
| 音乐 | 6 首 OGG | `assets/resources/audio/music/` |
| 参考数据 | moves/items/types/learnsets，仅供参考数值 | `tools/data/data/`（路径多了一层 `data`，M01 修正） |
| 地图导出托管脚本 | 已恢复，没有写导出逻辑 | `tools/map-export/serve.mjs` |
| 原版代码分析 | 4 份静态分析笔记 | `docs/reference/` |

已经验证过的事实（2026-11-20）：
- 用 `serve.mjs` 托管 `perfect-sync/app/public` 后打开 `game.html`，页面会显示“无法连接服务器”。但 `globalThis.pokebonkApp` 已经存在，`pokebonkApp.menuScene` 有 `terrain`、`biome` 等字段，`run` 为空。M02 从 `menuScene.terrain` 导出数据，不需要登录或连接服务器。
- 还没有确认 `menuScene.biome` 是否为森林，也没有确认菜单场景的 terrain 里有没有 `educationAdventureRoutes`。M02 要先核实这两点（见任务卡）。

## 2. 还没做
- M01 剩余部分：训练家头像、越界素材清理、导入脚本加排除名单、测试运行器、README 骨架。
- M02–M09 全部。
- 本机**没有安装 Cocos Creator**（`/Applications` 下找不到）。M03 前需要用户安装（G2）。

## 3. 已知问题
1. `import_assets.py` 没有导入 `四位训练家角色素材/<skin>/portraits/*.png`（压缩包里有 8 张），但 manifest 引用了这些文件。HUD 头像需要它们。
2. `import_assets.py` 把整个 `assets/models` 和 `assets/ui/icons` 都复制了过来，其中包括精灵球模型、未知图腾图标等越界素材。清单见 `tools/codex/ip-policy.json`。
3. `tools/data/` 下多了一层 `data/` 目录。
4. `.claude/launch.json` 是上一个开发工具留下的，可以不用管。

## 4. 外部输入
路径和校验值见 `tools/codex/inputs.json`。

| 输入 | 打包时的位置 | 用途 |
|---|---|---|
| App 本体（已解压） | `../perfect-sync/app/public/`（179 MB） | M02 导出地图；查原版代码 |
| App 本体（压缩包） | `~/Downloads/完美同步练_Codex协作开发包_1.0.16_20261113.zip`，内部路径 `perfect-sync-codex-1.0.16/app/public/` | 换电脑时解压到 `../perfect-sync/`，或者修改 `inputs.json` |
| 训练家素材包 | `~/Desktop/天天练/output/trainer-assets/四位训练家角色素材包.zip` | M01 补头像 |
| 精灵动画总包 | `~/Downloads/精灵动画总包_129-252.zip`（1.4 GB） | 一般不需要 |
| Playwright + chromium | `../node_modules/playwright`（Codex 运行时自带） | M02 导出地图、运行时截图 |
| Cocos Creator 3.8.8 | 未安装 | M03 起需要 |

## 5. 运行环境（打包时这台电脑）
- macOS（Darwin 27），Node v22.23.1（自带类型剥离），Python 3.9.6，codex-cli 0.145.0。
- 目录 `乱七八糟的一些任务Codex/` 不是 git 仓库。规则要求在 `cocos-explore-map/` 里执行 `git init`。
