# cocos-explore-map · Codex 开发规则

本项目作为两个系列新对话的共同入口。按用户给出的任务名称和编号选择下列规则。两组任务共用 `docs/PROGRESS.md`。

## 学霸天天练服务端（00–21）

- 从本项目开对话时，先读 [服务端执行规则](docs/学霸天天练服务端/服务端执行规则.md)、[任务拆解](docs/学霸天天练服务端/任务拆解.md)里的「已定决策」和指定编号，再查[共享进度表的服务端区段](docs/PROGRESS.md#学霸天天练服务端)。按卡片的章节和需求编号查同目录的《服务端方案》和《需求文档》。这三份资料决定本系列的范围。
- 服务端原包中提到的 `AGENTS.md` 指上述服务端执行规则，`PROGRESS.md` 统一指本项目的 `docs/PROGRESS.md` 服务端区段。范围内的环境事实、测试、待办和客户端配合项都记到该区段。
- Go 实现在 `../fun-game-workspace/fun-game-server/`。任务 00 在此核实基线，后续使用记录的路径和命令，并遵守目标仓库的本地工程约定。该仓库同时服务六人合作项目，此轮的任务和进度始终取自本项目。森林客户端仅供只读核对，客户端配合需求记入共享进度。
- 每次只执行指定编号。先核对顺序、依赖及已有进度。同号中断时续做，同号已完成时给出已有记录并结束。若有其他编号进行中或前置任务未完成，指出应先恢复或执行的编号。仅在验收有实测依据时登记完成；有缺项如实回报。00 只记录摸底结果。01–21 在 Go 仓库按服务端执行规则操作分支、本地合并并测试，记录实际提交与结果。
- 结束时按服务端执行规则回复，下一步指向[新对话提示词](docs/学霸天天练服务端/新对话提示词.md)的对应编号。21 收尾时汇总需要人处理、客户端需要配合、自行决定的事项。

## 森林关卡（M 系列）

开工前依次读：`00_给接手Codex先读.txt` → `docs/PLAN.md`（已获批方案，唯一需求来源）→ `docs/CODEX_执行手册.md` → `docs/CODEX_现状与输入.md` → `docs/PROGRESS.md` → 当前里程碑的任务卡 `docs/tasks/Mxx_*.md`。
用户在新对话里的指令优先于本文件。

## 项目是什么
- Cocos Creator **3.8.8** 3D 项目，只做 Web 端。内容是「完美同步练」App 内游戏的森林关卡，种子 1234，截取约 1/3 面积。玩家是训练家，带一只用户提供的精灵。玩法和 HUD 沿用原版规则。
- 原游戏是编译后的 JS（Three.js），位于 `../perfect-sync/app/public/`，**只读参考**。不得修改 `perfect-sync/` 下任何文件。
- 你没有原聊天记录。需求以 `docs/PLAN.md` 为准；实现细节以 `docs/reference/*.md`（对原版代码的静态分析）和原版代码本身为准。

## 硬性规则
1. **按里程碑顺序做**（M01→M09），每次只做 `docs/PROGRESS.md` 中标为「进行中」的那一个。做完更新 PROGRESS.md，按手册的格式汇报，再进入下一个。
2. **停下来问用户的时机**（停止开发，写清问题和可选方案，等待回复）：
   - G1：M02 生成 `docs/map-preview.png` 后，必须等用户确认俯视预览，再开始 M03。
   - G2：M03 开始前，本机没有 Cocos Creator 3.8.8，或找不到它的可执行文件。
   - G3：素材缺失、需求不清、方案需要调整、原游戏页在离线状态下拿不到地图数据、任何验收项做不到。
   - G4：发现素材或文案可能属于宝可梦 IP，而 `tools/codex/ip-policy.json` 没有给出处理办法。
   不要悄悄缩减范围，不要用“差不多”的替代方案绕过验收项。
3. **IP 边界**（详见手册第 4 节，机器可读版见 `tools/codex/ip-policy.json`）：
   - 不得使用：宝可梦叫声、精灵球外观（包括 `chest/freechest/cursedchest/ball.glb`，它们都是精灵球模型）、宝可梦道具图标和道具名、宝可梦物种（敌人和 Boss 一律用用户的 96 只精灵）、未知图腾字形（`altar.glb` 里的 `unown_*` 材质）、宝可梦相关的名称和文案。
   - 这些位置保留功能，改用原创占位，做成可替换的槽位。
   - `tools/data/` 下的 moves/learnsets/items 等 JSON 只能用来参考数值，不得进入 `assets/` 或构建产物。
4. **代码分层**：
   - `assets/scripts/core/` 不依赖 `cc`，用纯 TypeScript，可以在 Node 里测试。只用可擦除语法：不用 `enum`、`namespace`、参数属性和装饰器。相对导入不写扩展名。
   - `assets/scripts/game|vfx|net/` 是 Cocos 组件。
   - 数值常量集中放在 `core/Constants.ts`，并在注释里写明对应原版的哪个值。
5. **测试**：`npm test`（相当于 `node --import ./tests/_loader.mjs --test tests/*.test.ts`，需要 Node ≥ 22.18，不需要 npm install）。每个 core 模块都要有测试。
6. **自检**：每个里程碑结束时运行 `node tools/codex/check.mjs --milestone Mxx`。汇报时原样贴出失败项，不要说“全部通过”，除非输出确实如此。
7. **不改源素材包**：压缩包和 `perfect-sync/` 都只读。导入脚本用 `python3 -I`，路径通过参数传入，不在解压目录里执行任何东西。
8. **不联网、不部署**：不连接生产服务器，不登录，不需要真实凭据。原游戏页只用 `tools/map-export/serve.mjs` 在 127.0.0.1 上托管。
9. **版本管理**：如果目录还不是 git 仓库，先 `git init`。每个里程碑结束时本地提交一次，提交信息为 `Mxx: <摘要>`。不推送，不改写历史。
10. **Cocos 文件**：`.scene`、`.meta`、Asset Bundle 设置优先由编辑器或命令行构建生成。手写的这类文件在编辑器不认时，改为写清在编辑器里的操作步骤并停下（G3）。

## 常用命令（在本目录执行）
- 自检：`node tools/codex/check.mjs`（全部），`node tools/codex/check.mjs --milestone M02`（只查某个里程碑）
- 核对交付包：`node tools/codex/check.mjs --verify-pack`（开发开始后文件变动导致不一致属于正常）
- 测试：`npm test`
- 托管原游戏页（只读）：`node tools/map-export/serve.mjs [perfect-sync/app/public 的路径]`，监听 `127.0.0.1:8771`
- Playwright：本机 `../node_modules/playwright` 可用，已带 chromium。其他机器用 `npx playwright` 或改用手册里的备选方案。
- Cocos 构建（M03 起）：`<CocosCreator 可执行文件> --project . --build "platform=web-desktop;debug=true"`，路径写在 `tools/codex/inputs.json` 的 `cocosCreator` 字段。

## 交付汇报
每个里程碑都写到 `docs/reports/Mxx.md`，并在对话里给出摘要，内容依次为：完成内容、改动文件、运行的检查及原样结果、与方案的偏差、需要用户确认的事项、下一步。
