**Files read** (all under `<workspace>/perfect-sync/`): `handoff-context/招式素材核查与AI接入建议.txt`, `docs/CODEX_架构与需求交接.txt`, `app/public/assets/main-C90gB5C0-mvjzbutg.js` (lines 2, 187, 201–213, 251, 449, 731, 732, 745, 781, 896–901, 1335–1410), `app/public/assets/news-SYOogixF-mvjzbutg.js`, `app/public/data/{moves,types,learnsets,pokemon,sprites}.json`.

## 1. Combat model — real-time action-roguelite (Vampire-Survivors-like), not turn-based

- **Player auto-attacks.** `EW.simulate` runs `n.moves.forEach((t,n)=&gt;{t&amp;&amp;Rg(this,n,t,e)})` every frame. Keys (`gi`): `KeyW/A/S/D` move, `Space` jump, `ShiftLeft` dash, `KeyE` interact, `KeyR` ult, `KeyQ` aim-toggle, `Mouse2` lock-on, `KeyP` pause. `aimMode` is `auto`/`manual`; `aimDir(e,t)` picks `aimTarget(radius)` = nearest enemy (or `lockTarget`).
- **Attack cadence**: per-move weapon timer in `Cg{def;level;timer=.4}`; `h=Math.max(.12,o.cd*n.mods.cd/a.attackSpeed)`. Base cooldowns live in archetype table `sg` (e.g. `strike:{dmg:17,cd:.95,area:3.3}`, `beam:{dmg:7,cd:2.2,area:1.1,dur:.45,pierce:99}`, `nova:{dmg:22,cd:2.6,area:6.5}`, `bolt:{dmg:13,cd:1,count:1,area:.5,speed:24,dur:.8}`).
- **Projectiles vs melee vs AoE**: same table decides — projectile archetypes (`bolt/orb/lob/barrage/homing/boomerang/trap/vortex/wave`) call `projectiles.fire({...flags:Qf.Homing|Explode|Boomerang|Arc|Pull|Mine})`; melee (`strike`) does an arc hit `within(h,g,d*.75)` with `combat.groupHit` then `flushGroup`; `dash` is a corridor test (`|n*l-r*s| &lt; d+radius`); `nova/spin` are radial `within(a,u,d)`; `cone` is a 0.72 dot-product cone with 0.1 s ticks; `beam` is a rotating slab test around the beam axis; `chain` hops between enemies with `0.9^n` falloff.
- **Hit detection**: spatial hash `this.grid.build(...)`, `enemies.within(x,z,r)`; projectiles do sphere test `(dx²+dz²)&lt;(rad+radius)² &amp;&amp; |dy|&lt;1.5`.
- **Damage**: `s*=a.damage*(n.cls==='physical'?a.physical:a.special)`; STAB `×1.25` (`1.5625` adaptability); `a.typeBoost[type]`; `l=k.effectiveness(n.type,o)`; `superEffective`; weather `×1.3/×0.75`; crit `a.critChance` base .05, `a.critDamage` 1.75; elite/boss multipliers; shields absorb, frozen `×1.2`, sleep `×1.8`. Player takes `f*=1-Kg(armor)` where `Kg=e=&gt;e/(e+45)`, plus `evasion`/iframes.
- **Stats** from base stats: `Hg()` → `maxHp=Math.round((70+45*a(r.hp))*o)` with `a=e=&gt;e/i*6`, `o=1+evoStage*.12`; `physical:.82+.2*a(atk)`, `special`, `armor:6*a(def)+3*a(spd)`, `moveSpeed:.92+.12*a(spe)` (locomotion multiplies by `a_=6.3`).
- **HP / faint**: player `hurt()` → iframes, knockback, `dead=!0` → `onPlayerDeath()` → `finish(!1)` (or `finish(!0)` if `regionCleared`). Enemies have `dying=.35` death animation, flag `hurt` anim.
- **XP/levels**: `xpNext = Math.round(8+lv*5.5+lv**1.8)`; XP orbs via `pickups.spawnXp`; `queueLevelUp()` increments `pendingLevels` → upgrade draft (per-move `Tg()` stat cards: dmg/cd/count/area/speed/dur/pierce/crit/status/bounce).
- **Allies (`Ep=class`)**: follow at 2.6 units behind player-facing; `physical` allies hop-attack (`e.hop=.32`), special ones fire homing projectiles; `cooldown = (physical?1.8:1.6)/sqrt(attackSpeed)`; damage `(12+1.1*level)*(.75+bst/800)*(1+.1*bond)`; bond grows per kill.

## 2. Moves → VFX

- **Move choice**: `learnsets.json` maps species→`[[moveId,level],…]`; `xg()/Sg()` pick starter move by `(types.includes(o.type)?100:0) - level*1.5 + power*.2`; 3 move slots + 1 ult slot (`moveSlots=3`, `moves=[null×4]`).
- **Move → archetype** (`vg(e)`): `status` moves → `weather|buff|trap`; explicit table `dg` per move key (~330 entries); else regex pass `pg` (`/beam|laser|cannon|ray$/ → beam`, `/punch|claw|slash|fang|bite|kick|chop|cut|tail|horn|jab|hammer|smash|strike|blade|edge$/ → strike`, `/quake|wave$|burst|eruption|explosion|blast$/ → nova`, …); else per-type default `mg`: `{normal:['strike','homing'], ground:['strike','nova'], steel:['strike','beam'], electric:['strike','chain'], water:['dash','bolt'], …}`.
- **26 VFX archetype templates**: bolt, barrage, orb, lob, homing, boomerang, beam, cone, nova, spin, strike, dash, chain, smite, meteor, trap, vortex, wave, trail, drain, aura, orbit, weather, buff, random, fusion.
- **Per-move VFX handlers** (optional, ~330) in tables `Rd,Hd,Zd,nf,cf` + 5 `OVERRIDES` sets, merged by `Object.assign`, indexed by `Wf(key)`→id; each may define `draw/trail/hit/boom/strike/dash/nova/beam/cone/link/warn/sky/aura/zone/orbit/cast`— all *optional*: miss ⇒ generic archetype look. This is the key insight for the port.
- **Per-type colour** `di`: `water:3842303, electric:16767018, steel:12110040, ground:14727264, normal:13157544, fire:16742954, grass:5952074…`; brighter VFX palette `V`: `volt:16769594, water:4892927, steel:12110048, leaf:8050762, mud:9071162…`. `tp(type)` → atlas shape: `fire→Flame, water→Drop, grass/bug→Leaf, electric→Bolt, ice→Flake, rock|ground|steel→Rock, normal/dragon→Star, poison→Bubble, ghost→Skull, psychic/dark/flying→Swirl`.

## 3. VFX implementation (all Three.js, no sprite animation)

- **Atlas**: `zc()` draws a `512×1152` canvas, 8 cols × 18 rows, 64×64 cells, at runtime; ~139 named shapes (`Soft=0…PixWaterBall=126, PixFoam=127, PixSplash=131, PixEgg=138`). Shader picks cell: `vec2 cell=vec2(mod(idx,8.),17.-floor(idx/8.))`.
- **Particle systems (`Gc`)**: instanced billboard quads, pools `add` 12000 (additive), `norm` 5000, `ground` 1500, `groundN` 800. Per-particle fields: pos, vel, life, size→endSize, rotation/spin, gravity, drag, colour→endColor, shape, glow, fade. Update integrates `vx*=exp(-drag*dt)` and writes `iA(px,py,pz,size) iB(r,g,b,a) iC(shape,rot,glow)`; alpha curve `(i&lt;.1?i/.1:1-Math.max(0,(i-.55)/.45)**1.5)`.
- **Beams (`Kc`, cap 512)**: instanced ribbon between two points; shader builds side vector from camera; 3-band shading `e&lt;0.36 ? c*0.6 : e&lt;0.74 ? c : mix(c,white,.45)`, soft tip fade. `lightning(x1,y1,z1,x2,y2,z2,color=16773754,width=.35,segments=6,life=.18)` = chained beam segments with jitter `p*.12`.
- **Rings (`Yc`, cap 600)**: flat on ground, inner→outer radius, thickness, 7 styles `Plain/Dashed/Ripple/Runes/Petals/Jagged/Flames` (`L`), `telegraph()` = warning ring + growing ground disc (uses `Jc()` brightness, white→sand `qc()`).
- **Also**: projectiles (`$c`, 3000 slots, additive + normal passes), orbiting quads `orbitals`, floating text (`Zc`: damage numbers, `+HP`, `-`), `slash()` arcs, `ghostDash()` afterimages, `flash()` bloom sprite.
- Typical parameters: particle `life .15–1.2 s`, `size .2–3`, `endSize 0–3.2`, `glow 0–1`; beam `width .1–2.2`, `life .05–.32`; ring `r .8–18`, `life .3–.8`.

## 4. The five requested types — what the original does

| Type | Archetypes (`vg`) | Dedicated handlers worth copying | Shape / colour |
|---|---|---|---|
| steel | strike, beam, nova, dash, spin, homing, meteor, boomerang, trail, barrage | `iron-tail` (arc slash + spark burst + crack decal), `flash-cannon` (double beam `xf(...,Fd,16777215)` + white twinkles), `heavy-slam` (telegraph → sky impact → Jagged ring → rock debris), `metal-claw`, `bullet-punch`, `gyro-ball`(nova), `magnet-bomb`(homing) | Rock / 12110040 |
| ground | strike, nova, bolt→draw, lob, vortex, wave, smite, dash, trap | `earthquake` (6 radial crack decals + 3 expanding rings + dirt debris + `shake(.3)`), `mud-shot` (mud ball + droplet trail + decal), `earth-power` (warn crack → sky spikes `PixSpike` + rock debris + dust), `bone-club` (bone arc), `dig`/`drill-run` (dash), `sand-tomb` (vortex pull) | Rock / 14727264 |
| electric | strike, chain, nova, bolt, homing, orb, beam, cone, dash | `thunderbolt` (2 chained `lightning()` layers `.55`/`.18` + burst), `thunder` (vertical bolt 32 u up + ground flash + crack), `discharge` (10 radial bolts + Dashed ring), `spark` (dash + arc + ring), `electro-ball` (bolt-wrapped orb + 4-branch arc on boom), `charge-beam` | Bolt / 16767018 |
| water | dash, bolt, barrage, beam, wave, orb, vortex, cone, nova | `water-gun` (4 trailing `PixWaterBall` + foam + droplet trail + splash), `hydro-pump` (thick wave beam + foam), `aqua-jet` (10 splash particles), `surf` (`PixWave` + bubble), `whirlpool` (swirl + pull) | Drop / 3842303 |
| normal | strike, homing, dash, nova, beam, barrage, meteor, lob | `tackle` (dash + dust + star), `quick-attack` (5 white streaks + twinkle), `body-slam` (Jagged ring + crack + dust), `hyper-beam` (thick beam + trailing twinkles), `swift` (homing stars), `pound` (Palm + star burst) | Star / 13157544 |

## 5. Enemies (forest)

- `news` biome `forest` (id `forest`): `types:['grass','bug','normal','flying'], late:['fairy','poison'], residents:[60,54,79,118,25,100,81,74,50,27,96,63,77,58,37,56,92]` (families), `guardians:[[123,26,55],[127,62,53],[34,76,59]]`, `bosses:[123,127,34]`, `legendaries:[151]`.
- Pool = species whose type matches and `evoStage` ≤ stage−1 (stage 1 ⇒ base forms only), shuffled → 3 "cards"; every 3rd card is a resident family; `latePool` (fairy/poison) after `stageTime&gt;240` at 40 %.
- Spawn: budget/credit system — `credits += rate*dt`, cap `min(enemyCap, (10+min*.65+(min/60)²*4.5)*(1+(stage-1)*.6))`, hard cap `XC=1400`, slot array `yd=2200`; spawn ring 24–36 m from player, min 14 m.
- Stats: `hp=(12+bst*.055)*hpMult`, `speed=Math.min(6.2,(3+spe/55))*…`, `dmg=(5+atk/16+spa/24)*…`; scaled by elapsed minutes (`hpCurve`).
- AI: always chases the player (no aggro radius); flags `Ranged(8)` → shoots when `&lt;18` every 3–4.8 s with line-of-sight; `Charger(256)` → telegraph then 2.4× dash; `Healer/Shielder` support pulse every 4.5 s; `Flying` hovers; `confuse` wanders. Contact damage on overlap with own iframe model.
- Hit reactions: `flash=1`, `squash=.6`, knockback `(.6 s cooldown)`, `hurt` anim, floating damage text.
- Events calendar (150 s alpha, 235 s swarm/stampede, 330 s elite wave, 255 s totem, 360 s summoner, random event), and at 600 s `startFinalSwarm()` (blocked in learning mode: `!this.learningSingleRegion &amp;&amp; … stageTime&gt;=600`).
- Drops: XP orb always; coins (`goldFrac`); 0.6 % heal; rare power-ups; first elite → free Poké Ball chest; alpha → chest + candy.

## 6. Boss (forest, learning build)

- Learning mode patches (`main…js:1407–1410`): at `learningElapsedSeconds&gt;=600` call `spawnBoss(player.pos.x, player.pos.z)`; HUD shows `最终守卫` / `10:00`; `onBossKilled` → `educationSingleRegionBossKilled` → banner `最终守卫击败！` → `run.finish(true)`; portal short-circuits to `finish`.
- `spawnBoss(e,t)`: stage 1 ⇒ `biome.guardians[0]=[123,26,55]`, pick `i[(seed+stage)%i.length]` ⇒ **Scyther / Raichu / Golduck**; HP `director.hpMult()*BOSS_ZONE_HP[stage-1]` (`[.8,.55,.5,.5]`), damage ×`dmgMult`; `boss.spawn(...,R.Boss)`.
- Fight duration `uv.guardian:[40,50,60]` s; beyond `2×` the boss becomes **exhausted** (`damage multiplier 2^(t/20)`).
- Intro cinematic `introBoss()` 2.6 s orbit camera + `bossStart()` audio + ring bursts; HP bar HUD `bossbar` with 3-segment `bb-bar`, phase pips at 66 %/33 %, `¡Furia!` tag.
- Pattern loop: alternate signature move (`Cv` per species, e.g. `123: {kind:'cross', name:'Tijera X'}`) and one of `slams|ring|charge|volley|wave`; **enraged at hp&lt;50 %** (`on.fury=.5`) adds `spiral|meteor|pools`, ×1.35 faster, +20 % speed; escorts every 16–22 s; "impatient" speed-up if player kites &gt;30 m.
- Reward: banner, `audio.victory()`, 16 coins ×5·stage, candy, portal `interactables.spawnPortal(x,z)` + free chest; in learning mode immediate finish instead.

## 7. Audio

- **Synthesized WebAudio** — no VFX sound files. `toneNow()` (osc + gain env), `noiseNow()` (buffer + biquad), throttled by `ok(key, minGap)` density `dens`. API: `shot(type)`, `beam(type)`, `cone(type,dur)`, `nova(type)`, `slash(type)`, `whoosh()`, `zap()`, `boom(v)`, `pop()`, `power()`, `caught()`, `deny()`, `victory()`, `defeat()`, `hurt()`, `dodge()`, `jump/land/dive/slam`, `alarm()`, `bossStart()`, `encounter()`, plus `move(key,'cast'|'impact')` via a big `ps` per-move table using helpers (`j`=noise sweep, `Go`=saw+lp, `Uo`=sine sweep, `M`=low thud, `qo`=tiny blip…). Only `.ogg` files are `assets/cries/*.ogg` (151) and `assets/music/*.ogg`.

## (a) Type → VFX mapping (recommended for the port)

| creature attr | primary archetypes | example original move → exact handler |
|---|---|---|
| 钢 steel | strike, beam, nova, spin | `iron-tail` → arc slash + spark + crack; `flash-cannon` → dual beam + twinkle |
| 土 ground | nova, bolt(draw), smite/sky, dash | `earthquake` → 6 cracks + 3 rings + debris; `mud-shot` → mud ball + drop trail |
| 雷 electric | chain, nova, bolt, beam | `thunderbolt` → 2 lightning layers + burst; `discharge` → 10 radial bolts |
| 水 water | bolt(draw), beam, wave, vortex | `water-gun` → 4 trailing balls + foam + splash; `hydro-pump` → wave beam |
| 一般 normal | dash, strike, nova, homing | `tackle` → dash + dust + star; `body-slam` → Jagged ring + crack |

## (b) Systems to reproduce forest combat

| System | Complexity |
|---|---|
| Auto-target + auto-cast weapon loop, 3 slots + ult, cooldowns | S |
| Damage pipeline (types table, STAB, effectiveness, crit, status) | M |
| 5 archetypes you actually need (bolt, strike, nova, beam, dash) + 3 spares | M |
| Particle system (instanced billboards, 8×18 atlas, colour/shape/glow/fade) | M |
| Beam/ribbon + lightning chain renderer | M |
| Ground rings/decal layer (7 styles, telegraph) | S–M |
| Projectile pool (pierce/bounce/homing/explode) | M |
| Enemy spawner (credit budget, cards, evo-stage filter, spawn ring) | M |
| Enemy AI (chase, ranged LOS, charger, support) | M |
| Alloy/companion followers | S |
| Boss: 5-pattern state machine + enrage + HP bar + intro cinematic | L |
| XP/level-up draft + pickups | M |
| WebAudio synth SFX layer (type-mapped) | S–M |
| 10-minute single-region timer + boss gate + finish | S |

**Caveats**: statically verified only (no runtime, no device). Bundle UI strings are Spanish (`c(...)` with `zh-DVqtZV1L`/`ja`/`ko` locale chunks) — reuse as reference, not copy. `assets/env/common/hazards.png` + `atlas.json` are map-hazard decals, not combat VFX; combat VFX is 100 % procedural (canvas atlas + shaders). Particle numbers are pool capacities, not per-frame counts, and `assets/ui` holds only HUD art.