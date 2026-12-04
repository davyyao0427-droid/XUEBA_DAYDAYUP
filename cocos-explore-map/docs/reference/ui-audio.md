I only read files; nothing was modified or run. The stage HUD is all DOM/CSS laid over the WebGL canvas. The exceptions are the minimap (a Canvas2D element), the damage numbers (WebGL) and the 3D world itself. All music and sound runs through one WebAudio object, `N`: music is OGG files, sound effects are synthesized. No music licence or credit exists anywhere in the project.

**1. Stage HUD** (bundle `app/public/assets/main-C90gB5C0-mvjzbutg.js`, HUD class `pN`)
- Page structure: `game.html` has `canvas#game` plus `div#ui`. The HUD class builds `div.passthru &gt; div#hud` (`#hud{pointer-events:none;font-family:var(--font-title)}`). Styles live in `main-BTcohND4-mvjzbutg.css`.
- `adventure-ui.css`, `game-learning-ui.css` and `ui-polish.css` are injected into the iframe by `game-learning-ui.js`. They restyle menus and results, not the in-stage HUD.
- Top-left `.hud-tl`:
  - `.tl-medal` holds the XP ring `.tl-ring&gt;em`, the portrait `.tl-portrait` and the level `.tl-lvl` ("Nv"→"Lv").
  - `.tl-plate` holds the name, `.tl-types`, `.tl-lives` and `.tl-evo`.
  - `.hud-party` sits beside it.
- HP: `.under &gt; .bar.hpbar` with children `i` (fill), `s`, `b` (text), `u` (lag bar) and `em`, plus `.pw-row`. "Training" chips (`.train-chip`) also attach here.
- Top centre `.hud-top`:
  - `.ht-l`: biome name `.ht-biome`, zone pips `.ht-pips`, `.ht-zone`, `.ht-tier`, `.ht-weather`, `.ht-pacts`.
  - `.ht-c`: `.timer` and the `.danger` segment meter.
  - `.ht-r`: `.runclock`.
- Top right `.hud-tr`:
  - `canvas.minimap`, 400×400 Canvas2D, circular, rotates with the camera unless `mapNorthUp`. Marker icons are `ui/icons/map-*.png` and portraits.
  - Kill counter `.counters`, kill goal `.kgoal`, `.milepill` and event pills `.evpill`.
- Bottom left `.hud-bl`:
  - `.slots`: 4 move slots `.slot` with a `.cd` cooldown overlay, plus `.locked`/`.empty` states.
  - `.ult`: `.ult-ring` (uses CSS var `--p`), `.ult-core`, `kbd R`, `.ult-nm`.
- Bottom right `.hud-br`: item bar of `.itm` entries with item PNGs.
- Boss bar `.bossbar` (`.bb-pt`, `.bb-name`, `.bb-tag` Legendary/Guardian, `.bb-rage`, `.bb-bar` with phase ticks at 33/66%, `.bb-sub`). Two `.bossbar.mini` bars sit under `.minibars`.
- Damage numbers: WebGL instanced quads (class `Zc`, created as `vfx.text`). They use a canvas-generated glyph atlas `0123456789!+-xk.₽MBTQ` in "900 54px Fredoka, Nunito" with a white fill and `#1a1030` stroke. Separate DOM float text is `.popup`: a 3D point projected to the screen, removed after 0.9 s.
- Prompts, notices and overlays:
  - `.prompt` holds a `kbd` key plus the text from `setPrompt`. Interactable labels come from `interactables.label()`.
  - `.toasts &gt; .toast` (at most 4, 2.8 s). `.banner` (`h1`/`p`, 3.2 s). `.streak`.
  - `.compass` arrows and `.mkpin` pins, `.reticle`, `.crosshair`, `.lowhp`, `.flash`, `.fade`.
  - `.ultcut` ultimate cut-in and `.capcine` capture cinematic.
- Modals: `modal()` builds `div.modal`, usually containing `.cards &gt; button.card` (`.top .rar`, `.bd h3`).
  - Level-up: `showLevelUp`.
  - Altar blessing: `showBlessing`, which uses `ui/icons/blessing.png`.
  - Chest/ball item choice: `showItemChoice`.
  - Single item: `showItem`.
  - Pause: `showPause`, a `.modal.sm-modal` with `pz-*` classes, plus `showPauseSettings` (`.panel.pz-st`).
  - Stage clear and game over share one screen: `showSummary`, `.sm-modal` with `sm-hero win|lose`, `sm-kpis` and `sm-card`.
- Fonts: CSS vars `--font-title` ("M PLUS Rounded 1c", "Nunito", "PingFang SC", "Microsoft YaHei"…) and `--font`.
  - The M PLUS stylesheets (`700-`/`800-`/`900-*.css`) load only for Japanese. Only eight `m-plus-rounded-1c-{6..10}-800` woff/woff2 files exist locally, and Nunito is never bundled.
  - So in zh the HUD actually renders in PingFang SC / YaHei.
- Icon helpers: `Q(key)` loads `assets/items/{key}.png` (fallback `poke-ball.png`). `Z(name)` loads `assets/ui/icons/{name}.png`. `oS(type)` loads `assets/ui/types/{type}.png`. `mS(id)` loads `portraits/{id}.png` (fallback `icons/{id}.png`), and an App patch can replace it with `pokemon-artwork`.

**2. Music** (`assets/music`, all OGG)
- Files: `menu` 1.91 MB, `ingame1` 1.95 MB, `ingame2` 1.94 MB, `ingame3` 1.34 MB, `ingame4` 1.56 MB, `boss` 0.99 MB. `halloween-menu` is in the code table but the file is absent.
- Track choice: the menu always plays `menu` (patched to `HN=()=&gt;'menu'`). Each run picks one of `ingame1..4` at random; it is not tied to the biome.
- `musicFor()` returns `boss` only while a *legendary* boss (`boss.kit`) or Mewtwo is alive. Zone Guardians do not switch the music. The check re-runs every 0.5 s.
- Looping uses `AudioBufferSourceNode.loop` with `loopStart` set per track: menu 70.18, i1 79.93, i2 48.38, i3 47.84, i4 65.43, boss 8.96 seconds. `loopEnd` is the track duration.
- Switching tracks: the old one fades out over 0.6 s while the new one fades in to 0.75 over 0.8 s (effectively a crossfade).
- Mixing: bus chain is master → DynamicsCompressor (−14 dB, ratio 4). Default volumes are master 0.8, music 0.5, sfx 0.7, cries 0.6. Effective bus gains are music×0.32, sfx×0.55, cries×0.45.
- `duck(level,secs)` lowers the music, e.g. 0.2 during a capture.
- Licence: none. `licenses/` and `THIRD-PARTY.md` cover only images and word lists. `pokebonk-additional-ui-assets.txt` says the assets came from pokebonk.com, so treat the music as not cleared for reuse.

**3. Sound effects** — `var N=new class{…}`, all synthesized with WebAudio oscillators and noise.
- Methods: hit, pop, coin, heal, charge, overtake, power, boom, shot, beam, cone, nova, slash, melody, whoosh, zap, hurt, dodge, jump, land, dive, slam, alarm, bossStart, encounter, throwBall, ballOpen, ballClick, ballShake, caught, chest, slotTick/Stop/Lever/Tease/Coins/Curse, jackpot, deny, levelUp, evolve, evolveDone, shiny, streak, streakMilestone, click, hover, victory, bell, scope, defeat.
- Per-move sound kits come from `move(id,'cast'|'hit')` via table `ps`.
- The only sample files are creature cries, `assets/cries/{1..151}.ogg`, which are loudness-normalized on load.

**4. Settings and i18n**
- Settings defaults (`QT`): fov 70, master/music/sfx/cries volumes, damageNumbers, floatText, hudScale, hudOpacity, bossBarOpacity, showMinimap/Toasts/Banners/Items/Streak, mapScale, mapNorthUp, touchScale, fixedStick, camDist 9, aimMode, quality.
- Language comes from localStorage `pokebonk.lang`, else `?lang=` (the App iframe loads `/game.html?lang=zh`).
- i18n: Spanish source text is the lookup key. `zh-DVqtZV1L-mvjzbutg.js` exports about 3,664 entries mapping Spanish to Chinese, e.g. `"Zona {n}":"区域 {n}"`, `Guardián:"守护者"`, `Nv:"Lv"`.
- The lookup is `u(key,vars)` with `{var}` substitution (`i18n-Bjw6RPm7-mvjzbutg.js`). Some App-patched strings are hard-coded Chinese, e.g. `学习祭坛 · 3 道英语题`.

**5. Touch controls**
- The native class `cw` builds `.tc` containing:
  - `.tc-stick` joystick (knob `i`).
  - `.tc-act` interact button (sends `KeyE`).
  - `.tc-jump` (`Space`), `.tc-dash` (`ShiftLeft`), `.tc-lock` (right-click target lock), `.tc-ultb` (`KeyR`).
  - `.tc-pause` (`Escape`), `.tc-aim` (`KeyQ`, auto/manual aim), `.tc-fs` (fullscreen).
  - Icons are `ui/icons/{jump,dash,target,pause,aim,fullscreen}.png`.
- `touch-controls.js` (parent page) only wraps it:
  - Adds Chinese labels (跳跃/滑铲/大招/暂停/锁定) and forces a fixed stick.
  - Shows the current prompt text on the act button and hides fullscreen.
  - Releases held keys on blur, and injects `touch-controls.css`.

**6. Links to the learning layer** (the game calls `globalThis.parent`)
- The chest, freechest and cursedchest kinds go through `educationBallGate` → `parent.GameBallChallenges.gate` (2 spoken-word questions). The reward is then three cards in `showItemChoice`.
- Altars go through `educationAltarGate` → `parent.englishAltars.gate` (3 English questions). The reward is then three cards in `showBlessing`.
- Toasts read "获得道具：…" and "获得祭坛祝福：…".
- Other hooks: `LearningProgress.applyToProfile`, `GameMenuBridge`, `GameResearch`, `GameAdventure`, `GameCollectionSkills`, `LearningAccountStorage`, `LearningTouch`/`LearningGameControl.release`. Gold is removed from rewards (`educationConfigureNoGold`).
- The results screen `.sm-modal .sm-body` gets an extra `.sm-learning` card from `game-learning-ui.js`. Questions come from `/words.json` and the learning banks; the HUD makes no direct server calls.

**Summary table**

| UI element | Implementation | Source / class | Assets |
|---|---|---|---|
| Portrait, XP ring, level | DOM | `pN` `.hud-tl` | `portraits/`, `icons/` |
| HP bar | DOM | `.bar.hpbar` | — |
| Timer, zone, biome, danger | DOM | `.hud-top` | — |
| Minimap | Canvas2D (DOM canvas) | `drawMinimap`, `canvas.minimap` | `ui/icons/map-*.png` |
| Move slots and cooldown | DOM | `buildSlots`, `.slot .cd` | `ui/types/`, `ui/icons/lock.png` |
| Ultimate button | DOM | `.ult` | `ui/types/` |
| Item bar | DOM | `.hud-br .itm` | `items/*.png` |
| Boss bars | DOM | `.bossbar`, `.bossbar.mini` | `portraits/` |
| Damage numbers | WebGL | `Zc` (`vfx.text`) | generated glyph atlas |
| Float text | DOM | `.popup` | — |
| Interact prompt | DOM | `.prompt` | — |
| Toasts, banners, streak | DOM | `.toast`, `.banner`, `.streak` | `items/`, `ui/icons/` |
| Compass and pins | DOM | `.compass`, `.mkpin` | — |
| Level-up, blessing, item-choice cards | DOM modal | `showLevelUp`/`showBlessing`/`showItemChoice` `.modal .cards` | `ui/icons/blessing.png`, `items/` |
| Pause | DOM modal | `showPause` `.sm-modal .pz-*` | `ui/icons/` |
| Stage clear / game over | DOM modal | `showSummary` `.sm-modal` | `portraits/` |
| Touch controls | DOM | `cw` `.tc` + `touch-controls.js`/`.css` | `ui/icons/` |
| Music | WebAudio | `N.playTrack`, `musicFor` | `music/*.ogg` |
| Sound effects | WebAudio (synthesized) | `N.*` methods | `cries/*.ogg` |