# Codex 执行手册

本手册说明怎么执行 `docs/PLAN.md`，不重复方案内容。方案与本手册冲突时以方案为准；方案没写到的细节，以 `docs/reference/` 和原版代码为准。

---

## 1. 工作循环（每个里程碑都一样）

1. 读 `docs/PROGRESS.md`，确定当前里程碑，再读对应的任务卡 `docs/tasks/Mxx_*.md`。
2. 核对任务卡的「前置条件」。有不满足的，按第 2 节停下。
3. 按任务卡的步骤实现。先写 core 模块和测试，再写 Cocos 组件。
4. 运行 `npm test` 和 `node tools/codex/check.mjs --milestone Mxx`，再逐项核对任务卡的「验收」。运行时的验收项要有截图，存到 `docs/screens/Mxx_*.png`。
5. 写 `docs/reports/Mxx.md`（格式见第 7 节），更新 `docs/PROGRESS.md`：当前项改为「完成」或「等待用户」，下一项改为「进行中」。
6. 本地 git 提交：`Mxx: <摘要>`。
7. 遇到停止点（G1/G2）或者问题（G3/G4）时，结束本轮并汇报；否则继续下一个里程碑。用户要求“每个里程碑都停”时，每个都停。

## 2. 停止条件与提问方式

| 编号 | 什么时候 | 要做什么 |
|---|---|---|
| G1 | M02 完成，`docs/map-preview.png` 生成后 | 展示预览图和截取参数（中心点、平移量、池塘数、三个小路节点是否都在框内、连通性报告），等用户明确确认 |
| G2 | M03 开始前 | 检查 Cocos Creator 3.8.8 的可执行文件（见第 5.4 节）。找不到就请用户安装，并把路径告诉你，写进 `tools/codex/inputs.json` |
| G3 | 任何时候：素材缺失、需求不清、方案要调整、验收做不到、原游戏页拿不到数据 | 停下，说明现象、原因、2–3 个可选方案和你的建议 |
| G4 | 发现可能属于宝可梦 IP、而 `ip-policy.json` 没覆盖的素材或文案 | 停下，列出文件或文案，给出替代建议 |

提问要能单独看懂：写清楚是哪个文件、看到了什么、需要用户决定什么。不要只问“可以吗？”。

## 3. 技术约定

### 3.1 目录与分层
- `assets/scripts/core/`：无引擎依赖的逻辑，包括 `TerrainData, Collision, PlayerMotor, FollowBrain, Direction, Combat, DamageTable, SpawnDirector, VfxMap, QuizProvider, Loadout, Constants`。必须能在 Node 下直接测试。
- `assets/scripts/game/`：Cocos 组件（方案第十节的清单），负责把 core 的状态同步到节点和渲染。
- `assets/scripts/vfx/`：粒子、光束、地环、弹道、贴花、浮字，都要做对象池。
- `assets/scripts/net/`：拉取 loadout、模拟版数据源。
- `assets/effects/`：自写的 `.effect`，以 3.8 内置的 `builtin-unlit` 为模板。
- 测试放在 `tests/*.test.ts`，运行器是 `tests/_loader.mjs`，作用是给不带扩展名的相对导入补上 `.ts`。

### 3.2 TypeScript
- core 只用可擦除语法（Node 的类型剥离不支持 `enum`、`namespace`、参数属性和装饰器）。枚举改用 `const X = {...} as const` 加联合类型。
- 相对导入不写扩展名（Cocos 的写法），由测试 loader 负责补全。
- 随机数统一用移植的 `Pc`（mulberry32）。凡是要与原版一致的摆放逻辑，都必须用同样的种子和调用顺序。

### 3.3 坐标与单位
- 原版（Three.js）和 Cocos 都是 Y 轴向上的右手坐标系，相机朝 −Z，所以原版的 x/y/z 可以直接用，单位都是米。
- 原版的森林：`res=321`，`cell≈1.1215`，`play=168`，`walkLim=play-2=166`，高度数组长度为 `(res+1)²`。截取后：`play=98`，`walkLim=96`（可行走区 ±96，即 192 m），边缘墙用 smoothstep 从 `play-4` 升到 `play+10`，网格覆盖约 ±110 m。
- 面积比 = 192² / 332² = 0.3344，验收要求 0.334 ± 0.01。

### 3.4 地图数据格式（M02 产出，M03/M04 使用）
`assets/resources/maps/forest_1234_third.json`：
```jsonc
{
  "version": 1, "biome": "forest", "seed": 1234,
  "source": { "res": 321, "cell": 1.1215, "play": 168, "walkLim": 166 },
  "crop":   { "center": [0, 0], "shift": [0, 0], "play": 98, "walkLim": 96 },
  "grid":   { "res": 0, "cell": 1.1215, "origin": [-110, -110],
              "heights": "<base64 Float32LE，(res+1)² 个>", "pathMask": "<base64 Uint8，(res+1)² 个>" },
  "spawn": [0, 4.6, 0],
  "ponds": [{ "x": 0, "z": 0, "r": 8, "level": 4.3 }],
  "props": [{ "kind": "tree", "x": 0, "y": 0, "z": 0, "w": 2, "h": 4, "uv": [0,0,1,1],
              "visualH": 4, "colliderR": 0.6, "colliderTop": 6, "jumpable": false }],
  "landmarks": [], "colliders": [{ "x": 0, "z": 0, "r": 1, "h": 6 }],
  "routes": { "nodes": [{ "id": "camp", "name": "营地岔路", "x": 0, "z": 0 }], "paths": [[[0,0],[1,1]]] },
  "lighting": { "sunDir": [0.45, 0.8, 0.35], "sunColor": "#FFF1D6", "fog": [45, 170] }
}
```
字段可以增加，但不要改名。改了格式要同时更新本节和 `TerrainData` 的测试。

M02 的 `crop.center` 是原地图的 X/Z 中心点，`crop.shift` 为相对出生点的平移量。网格原点、道具、池塘、路线、坡道使用以截取中心为原点的 X/Z 坐标，高度沿用原图基准。`crop.sourceStart` 记录网格左上角在原高度场中的列、行。

按 2026-11-27 用户确认，`crop.wall` 记录外圈原噪声极值、18～26 米抬升以及 94～108 米过渡范围。`ponds[].coverage` 的 `complete`、`partial`、`rim` 分别表示水域判定圆在可行走框内完整、部分相交、仅与外墙网格相交。`colliderR=0` 的道具可穿行，`jumpable` 描述高度分级。有圆形碰撞的道具通过 `colliders[].propIndex` 对应实例。`connectivity` 记录补坡前后可达格数、最大剩余分量和每条坡道的端点。

### 3.5 精灵渲染
- 训练家：`bundles/trainers/<skin>/manifest.json`（单帧 128×128，`anchorPx [64,120]`，`unitsPerPixel 0.03`，8 个方向依次为 S,SE,E,NE,N,NW,W,SW，帧时长单位 1/60 s，最近邻采样，alpha 裁切 0.5）。
- 精灵：`bundles/companions/<no>/all_128.png`（1024×512，每行一个方向，第 0–3 帧待机、4–9 行走、10–15 攻击）和 `animations.json`（以 `frames[].atlas_rect` 为准）。目录在 `bundles/companions/catalog.json`。
- 方向取法：原版 `dirRow` 是 `atan2(dot(f,camRight), -dot(f,camFwd))`，按 π/4 取整，第 0 行朝向镜头，然后顺时针排列。公告板向镜头上方倾斜 0.35（`uLean`），并朝镜头方向推近 0.25。
- 精灵的初始缩放：让可见身高约为训练家的 0.6–0.8 倍，再按截图微调。最终数值写进 `Constants.ts`。

### 3.6 原版代码怎么查
- 入口在 `../perfect-sync/app/public/`：`game.html`、`assets/main-C90gB5C0-mvjzbutg.js`（主包，压缩过）、`assets/news-SYOogixF-mvjzbutg.js`（生物群系表、道具表）、`assets/zh-DVqtZV1L-mvjzbutg.js`（中文文案，以西班牙语原文为键）、`assets/main-BTcohND4-mvjzbutg.css`（HUD 样式）。
- 主包只有几行，但每行很长。要用 `LC_ALL=C grep -o '.\{0,200\}关键字.\{0,400\}'` 截取片段，或者用 Node 按字节偏移读取。不要格式化或改写整个文件，也不要把整行打印出来。
- `docs/reference/*.md` 已经给出关键符号和偏移（例如 `generate`、`populate`、`Ep`、`sg`、`vg`、`Gc/Kc/Yc/$c`、`pN`、`N`）。先查笔记，再去代码里核对。笔记是静态分析的结果，与代码不一致时以代码为准，并在报告里注明。

## 4. IP 边界（必须遵守）

用户已确认团队拥有或已获授权原游戏的素材（原代码来自 pokebonk.com）。下列宝可梦 IP 不在授权范围内，不得出现在 `assets/` 或构建产物里，对应功能一律改用原创占位，并做成可替换的槽位：

| 类别 | 不得使用 | 改用 |
|---|---|---|
| 声音 | `assets/cries/*.ogg`（宝可梦叫声） | 不出声，留 `CompanionVoice` 接口 |
| 精灵球 | `ball.glb`，以及 `chest.glb`、`freechest.glb`、`cursedchest.glb`（材质名 `pb_*`，节点为 Base/Band/Lid/ButtonRing/Button，实际都是精灵球）；图标 `map-ball/map-freeball/map-cursedball.png` | 原创宝箱：程序化生成箱体、箱盖和金属包边，三种配色（普通木色、免费蓝、诅咒紫），箱盖绕后沿转轴打开；小地图图标也用原创的 |
| 未知图腾 | `altar.glb` 里的 `unown_*` 材质与字形；图标 `map-unown.png` | 用原创符文贴图（程序生成）替换这些材质后，祭坛模型的其余部分可以保留 |
| 道具 | 宝可梦道具图标（`items/*.png`）、道具名和道具 id（如 oran-berry、rare-candy） | 保留效果和稀有度，用自己的 id、中文名和程序生成的图标 |
| 物种 | 任何宝可梦物种的图片、名字和编号（敌人、Boss、笼子、诅咒宝箱召唤出的幽灵等） | 用户的 96 只精灵（按属性配色或放大） |
| 其他模型 | `porygon.glb`、`billpc.glb`、`tower_gengar_grave.glb`、`tower_marowak_shrine.glb` | 森林关卡不需要，直接删除 |
| 文案 | 宝可梦、精灵球、神奇宝贝、口袋妖怪、Pokémon、PokéBonk、未知图腾，以及宝可梦物种名、招式名、道具名 | 自己写的中文 |

- 中文 HUD 文案可以复用 zh 包里的通用词（区域、守护者、Lv、暂停等），但要逐条过滤掉上表里的词。
- `tools/data/*.json`（moves/learnsets/items/types）只能参考数值，例如属性克制表和冷却。不得复制进 `assets/`，也不得在界面上显示其中的名称。
- `tools/codex/check.mjs` 会扫描 `ip-policy.json` 里列出的文件和文案。扫描通过不等于没有问题，拿不准的按 G4 处理。
- 原版音乐和非宝可梦的贴图、模型（地形、道具、Boss 祭坛、传送门等）按用户的授权确认使用。如果在包里发现与此冲突的许可证文件，按 G3 停下。

## 5. 测试与验证

### 5.1 单元测试（Node）
- `npm test`，不需要 npm install。测试只能 import core，不能 import `cc`。
- 方案第十二节列出的 core 测试必须全部有：悬崖、台阶、跳跃、水、边界、跟随、伤害、刷怪、Boss 阶段等。

### 5.2 自检脚本
- `node tools/codex/check.mjs`：检查包内文件、素材数量、IP 扫描，以及各里程碑的产物。
- `--milestone Mxx`：只检查某个里程碑的产物。
- `--verify-pack`：按打包时的清单核对文件（开发开始后不一致属于正常）。

### 5.3 运行时验证（M03 起）
- 用命令行构建 web-desktop，用静态服务器托管 `build/web-desktop`，再用 Playwright（chromium）打开、注入按键、截图。也可以打开编辑器预览 `http://localhost:7456`。
- 只有模拟版暴露 `window.__explore`：`state()`、`teleport(x,z)`、`press(code, ms)`、`setTime(s)`、`spawn(kind)`、`loadout(...)`。实际版必须没有这个对象，要写测试确认。
- 截图存到 `docs/screens/Mxx_<内容>.png`，报告里逐张说明看到了什么。

### 5.4 Cocos Creator
- macOS 默认路径：`/Applications/Cocos/Creator/3.8.8/CocosCreator.app/Contents/MacOS/CocosCreator`。如果用 Dashboard 安装，路径可能不同，先用 `mdfind -name CocosCreator.app` 查找。
- 命令行构建：`"$CC" --project "$PWD" --build "platform=web-desktop;debug=true;outputName=explore-mock"`。构建日志存到 `docs/reports/build-*.log`。
- 第一次打开前，`.meta` 文件和 `library/` 都还不存在。第一次构建会自动导入资源，耗时较长。

## 6. 两个版本
- 同一份代码，用编译宏或启动参数 `EXPLORE_MODE = 'mock' | 'server'` 区分，构建到 `build/explore-mock` 和 `build/explore-server`。
- 接口契约以方案第八节为准，写进 `docs/LOADOUT_API.md`。模拟服务端 `tools/mock-server/server.mjs` 不依赖任何包，监听 8790 端口。

## 7. 汇报格式（`docs/reports/Mxx.md`）
```
# Mxx <标题> · <日期>
## 完成内容
## 改动文件（新增/修改/删除）
## 检查与结果（命令 + 原样输出摘要，失败项原样贴出）
## 截图（路径 + 一句话说明）
## 与方案的偏差（没有就写“无”）
## 需要用户确认（没有就写“无”）
## 下一步
```
