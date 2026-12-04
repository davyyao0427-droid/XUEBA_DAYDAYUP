# M08 HUD、弹窗、小地图与音频

对应方案：第六节、第七节。参考：`docs/reference/ui-audio.md`。

## 前置条件
M07 完成。

## 步骤
1. **HUD**（Cocos UI，中文，布局对照原版的 `pN` 类和 `main-BTcohND4-mvjzbutg.css`）：
   - 左上：训练家头像（M01 导入的 portraits）、经验环、等级（Lv）、名称、属性图标、生命条（带延迟条）。
   - 顶部中间：生物群系名（“青翠森林”）、区域、10:00 倒计时、危险度分段条。
   - 右上：圆形小地图（Graphics 绘制，随镜头旋转，可以在设置里改成北向上；图标用白名单里的 `ui/icons/map-*.png`，宝箱和祭坛用原创图标）、击杀数。
   - 左下：3 个技能槽加冷却遮罩，以及大招槽 R。
   - 右下：道具栏。
   - Boss 条：带阶段刻度和“狂暴”标签。
2. **提示**：交互提示（`E` 键帽加文字）、toast（最多 4 条，每条 2.8 s）、横幅（3.2 s）、连击。
3. **弹窗**：升级三选一、祭坛祝福、宝箱道具三选一、暂停（设置项包括 FOV、主音量、音乐、音效、小地图）、结算（胜利或失败）。卡片包含稀有度色条、标题和描述。
4. **文案**：从 zh 包（`zh-DVqtZV1L-mvjzbutg.js`）提取需要的通用词，放到 `assets/resources/config/strings.zh.json`，并按 IP 边界过滤。字体用 PingFang SC，回退到微软雅黑。
5. **音乐**（`AudioBus`）：
   - 6 首 OGG，循环起点依次为 menu 70.18、ingame1 79.93、ingame2 48.38、ingame3 47.84、ingame4 65.43、boss 8.96 s。
   - 切换时旧曲淡出 0.6 s，新曲淡入 0.8 s。
   - 默认音量：主 0.8、音乐 0.5、音效 0.7。总线链路为 master → 压缩器（−14 dB，比例 4）。
   - 关卡里随机播放一首 ingame，Boss 在场时切到 boss。
   - Cocos 的 AudioSource 设置不了 loopStart。Web 端用 WebAudio 实现，需要原生时再换方案。在报告里说明。
6. **音效**：用 WebAudio 合成器移植大约 50 个原版合成音，包括 hit、jump、land、chest、heal、deny、bossStart、levelUp、victory、defeat、shot(type)、beam(type)、nova(type)、slash(type)、zap、boom 等。用 `ok(key,minGap)` 限制播放频率。
7. **离线烘焙**：`tools/vfx-bake/bake_sfx.mjs` 把合成音渲染成 WAV，存到 `tools/vfx-bake/out/`，给以后原生构建用（git 忽略）。
8. **精灵叫声**：不发声，只留 `CompanionVoice` 接口。
9. **复核**：`ui/types` 的 5 个属性图标是通用的像素元素图标，可以用。如果发现其他图标与宝可梦官方图标相同，按 G4 处理。

## 验收
`--milestone M08` 通过，IP 扫描也通过。截图：完整 HUD、小地图旋转、每种弹窗、Boss 条。报告里列出音乐切换和音效播放的日志。
