# Forest interactables — findings

## 1. What spawns in a forest stage (`interactables.populate()`)

`populate()` runs `new Pc(run.seed^30634)` and, for each kind, tries `terrain.randomPoint(rng, 0,0, 14, play-5)` up to 30 times, scoring candidates by distance from landmarks and from same-kind / same-category (`Qb`) points. Counts are `i(n) = round(n*(.5+.5*terrain.areaMul))`; forest is `size:360`, so `areaMul=(360/280)^2≈1.65`, i.e. ~1.33× the base numbers. `educationMapPopulation()` then keeps only `bill|hypno|altar|chest|freechest|cursedchest|boss|shrine|portal` and multiplies altar/chest/freechest/cursedchest by `round(n*1.2)*2`. A `boss` point is placed once at `play*.55..play*.97`. A `dowsing-machine` adds +2 altars and +4 chests per stack.

Non-endless (forest normal run) base list, after education filtering:

- **chest ×~19** — paid Poké Ball (`cost=18*tx(chestsBought)`, gold is disabled → always free in practice); opens → `openChest` → `educationOpenLearningBallChoice` (ball quiz gate). Lid-animation + shrink, star burst, `audio.chest()`.
- **freechest ×~4** — same, free, `openChest(e,true)`.
- **cursedchest ×~3** — free chest but pushes `difficulty×1.05` and then `ambush()` spawns 4+2·stage ghosts ($b = 92/93/94 Haunter/Gastly/Gengar).
- **altar ×~7** — Unown altar, tiers 0..3 cycled; stand in radius to charge; `altarDone` → `educationApplyRandomAltarBuff` → 3-题 quiz then 3-blessing choice. Tiers ≥2 spawn a wave of wild enemies; tier 3 (gold) gives 4 offers/2 picks.
- **boss ×1** — stone guardian altar; interact before stage 3 wakes the biome guardian (forest: 123/127/34) via `spawnBoss`.
- **portal** — not in `populate()`; `spawnPortal()` after boss kill; `interact` → `enterPortal()` (next stage) unless stage cleared.
- **rock ×~19** — smash → `educationRockReward` (gold, but `addGold` returns 0 in the learning build) + 15% luck chance to drop pickup; fades out.
- **berry ×~7** — heal 50% max HP, `audio.heal()`, orange-berry toast.
- **cage ×~3** — paid (20+10·stage) release of a random animated species: +25 research, +50% xp.
- **challenge ×~3** — invokes a wave; clearing it spawns a free chest at +2.5,+2.5.
- **greed ×1**, **cursed ×1**, **shrine ×1** — shrine only in sanctuary; greed gives +20% difficulty/+25% XP &amp; loot; cursed gives +15% enemies/+10% difficulty + a rare item roll.
- **meowth/slots/ditto/hypno/snorlax/magnet/bill/nest/porygon/fossil/rhydon** — all filtered out by `educationMapPopulation` except **bill** (kept; move-fusion cutscene, not reachable offline meaningfully). **shroom** is added separately by `placeShrooms()` (bounce pads, no reward). `tower` (escalera/torre) is a separate tower mode, not forest.

Interaction = proximity (`kind.r+.8`, portal/tower always eligible) sets `interactables.nearest`, then **`[E]`/KeyE** → `interact(point)`.

Gate order in `interact`: `educationBallGate` → `GameBallChallenges.gate(run,point,action)`; `educationAltarGate` → `englishAltars.gate(run,point,action)`. **If the parent page lacks these globals** (`globalThis.parent ?? globalThis`), ball gate shows "语音挑战正在准备，请稍后再试" and swallows the click; altar gate returns false → altar opens normally (reward without quiz). Chests are blocked, altars are not.

## 2. Stage progression (forest)

Time-based, not kill-count. `director` builds a timeline: card draws every ~1 min (enemy stat/density), alpha at 150/330/480s, swarm/stampede 200–390s, elite wave 270/450, totem 255/420, summoner 360, random event 170–300s. Spawn rate comes from credits: `target = min(enemyCap, (10 + effTime*.65 + (effTime/60)^2*4.5)*(1+(stage-1)*.6))`, credits refill at `Ze(t)*(1+(stage-1)*.35)*difficulty*enemyAmount`, capped at `s*2+10`. Species pool = forest `types` (grass/bug/normal/flying) + `residents`, filtered by evoStage ≤ stage-1; late pool (fairy/poison) after 240s. At **600s** `director.startFinalSwarm()` (or in the learning build, `learningSingleRegion` spawns the boss at 600s instead). Killing the boss → portal → `enterPortal()` → next stage (stage 1–3; stage 4 = sanctuary/legendary).

## 3. Parent quiz modules

- **altar-quests.js** (`englishAltars`): DOM overlay; polls `interactables.update` every 100ms and auto-opens the quiz when standing inside an altar. `AltarQuestions.classify` only matches `altar` (and tower-altar when cleared); 3 questions from `LearningCurriculum.altarQuestions(profile,3)` or the bundled offline English bank (`/words.json`, choice/match/order types); all 3 must be correct (wrong answers requeue). On finish it calls the game's original `interact` action → blessing.
- **ball-challenges.js** (`GameBallChallenges`): overlay + mic (`SeriousPracticeRecorder`, POST `/__english/recognize` or Android iHuman bridge). 2 spoken word answers from the current textbook scope; retries allowed; on 2 correct calls the stored action → `openChest` → item choice.
- Both set `run.state='english-quiz'/'learning-ball-quiz'`, release input, and restore `'play'` on close. Neither calls a server API for the reward — only stats/memory logging.

## 4. In-canvas modals opened by the game

`ui.showBlessing(run,title,offers,cb,help)` (altar 3-blessing), `ui.showItemChoice(run,offers,cb)` (ball 3-item), `ui.showModal`/`offerBlessing`, `showForget`, `showFusion` (Bill), `showLevelUp`, plus `ui.toast`, `ui.banner`. Learning panels themselves are DOM overlays in the **parent** frame (`#altar-quest-overlay`, `#ball-challenge`).

## 5. Assets

`app/public/assets/models/*.glb`: `altar, ball, chest, freechest, cursedchest, shrine, greed, challenge, cursed, cage, goldrock, bounceshroom, portal, sanct_portal, boss, billpc, porygon, nest, fossil, totem, slots`. Atlas fallback `env/common/atlas.png|json` (chest, freechest, altar, greed, rock, berry, cage, boss). Portraits `portraits/{52,94,97,132,137,142,143,112,113}.png`. Icons `ui/icons/map-{ball,freeball,cursedball,unown,portal,shrine,challenge,cursed,cage,rock,shroom,bill,boss,escalera,torre}.png`, `items/comet-shard.png`, `items/oran-berry.png`, `items/magnet.png`, `items/poke-ball.png`. Sounds are synthesized (`audio.chest/power/boom/jump/heal/deny/victory`); Pokémon cries from `assets/cries/{id}.ogg`; music `assets/music/*.ogg`. Item keys live in the news chunk (`Yt`/`_n` arrays, 108 entries, rarity 0–4, e.g. `oran-berry, quick-powder, potion, muscle-band, life-orb, pp-max, rare-candy`); `data/items.json` is only hold-item metadata (no duplicates).

| kind | forest spawn | interaction | deps | assets |
|---|---|---|---|---|
| chest | ~19 (×1.2×2) | E → ball quiz → item choice | learning gate (blocked offline) | chest.glb, map-ball |
| freechest | ~4 | E → same | learning gate | freechest.glb, map-freeball |
| cursedchest | ~3 | E → quiz, +difficulty, ambush 92/93/94 | learning gate + battle | cursedchest.glb, map-cursedball |
| altar | ~7 (tiers 0–3) | stand+E → altar quiz → blessing | learning gate (altar still works offline) | altar.glb, map-unown |
| boss | 1 | E → spawnBoss | battle | boss.glb, map-boss |
| portal | after boss | E → next stage | battle | portal.glb, map-portal |
| rock | ~19 | E → reward + 15% pickup | none | goldrock.glb, map-rock |
| berry | ~7 | E → heal 50% | none | atlas `berry` |
| cage | ~3 | E → release species | battle | cage.glb, map-cage |
| challenge | ~3 | E → wave → free chest | battle | challenge.glb |
| greed / cursed / shrine | 1 / 1 / sanct only | E → modifier | battle | greed.glb, cursed.glb, shrine.glb |
| shroom | via placeShrooms | bounce pad | none | bounceshroom.glb, map-shroom |
| bill, meowth, slots, ditto, hypno, snorlax, magnet, nest, porygon, fossil, rhydon | filtered out | — | — | — |

Two caveats: exact per-kind post-filter counts depend on `areaMul` and are stochastic; and `tower`/escalera/torre belong to tower mode, never forest.