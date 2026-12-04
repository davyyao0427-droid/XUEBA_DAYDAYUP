import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SpawnDirector, type EnemyGround } from '../assets/scripts/core/SpawnDirector';
import { EnemyWorld, type EnemyHooks } from '../assets/scripts/core/EnemyWorld';
import { hurtTrainer } from '../assets/scripts/core/DamageTable';
import { makeSite } from '../assets/scripts/core/Interactables';
import { InteractionRun } from '../assets/scripts/core/InteractionRun';
import { Inventory } from '../assets/scripts/core/Inventory';
import { Pc } from '../assets/scripts/core/Pc';
import { LocalQuizProvider } from '../assets/scripts/core/QuizProvider';

const catalog = JSON.parse(
  readFileSync(new URL('../assets/bundles/companions/catalog.json', import.meta.url), 'utf8'),
).companions;
const flat: EnemyGround = { height: () => 0, limit: 96, colliders: [] };
const player = { x: 0, y: 0, z: 0 };
function world(hooks: EnemyHooks = {}, ground = flat, seed = 1234) {
  const w = new EnemyWorld(new SpawnDirector(catalog, seed), seed, ground, hooks);
  w.ambient = false;
  return w;
}

test('wild and elite health, damage and XP come from the user species and native stage-one modifiers', () => {
  const w = world(),
    s = w.director.profile(129)!;
  const wild = w.spawn(129, 24, 0)!,
    elite = w.spawn(129, 25, 0, { elite: true })!;
  assert.equal(w.spawn(9999, 0, 0), undefined);
  assert.equal(wild.attribute, '钢');
  assert.equal(wild.element, '钢');
  assert.ok(Math.abs(wild.maxHp - (12 + s.bst * 0.055) * 2.4) < 1e-8);
  assert.equal(elite.maxHp, wild.maxHp * 4.5);
  assert.equal(elite.damage, wild.damage * 1.4);
  assert.equal(elite.xp, wild.xp * 6);
  assert.equal(elite.scale, 1.35);
  const initial = w.spawn(174, 60, 0, { role: 'melee' })!;
  w.tick(1, player);
  assert.ok(initial.x < 58 && initial.faceX < -0.9);
  w.setTime(120);
  w.tick(0, player, { difficulty: 1.2 });
  const later = w.spawn(129, 24, 0)!;
  assert.ok(later.maxHp > wild.maxHp && later.speed > wild.speed && later.damage > wild.damage);
});

test('shield absorption precedes HP damage and a flinching enemy gives XP once, then its corpse lasts .35 seconds', () => {
  const drops: number[] = [];
  const w = world({ onDeath: (e) => drops.push(e.id) });
  const e = w.spawn(174, 3, 0, { role: 'melee' })!;
  e.shield = 5;
  assert.equal(w.hit(e.id, 3, player), 0);
  assert.equal(e.shield, 2);
  assert.equal(w.hit(e.id, 8, player), 6);
  assert.equal(e.flash, 1);
  assert.ok(e.stun > 0);
  w.tick(0.05, player);
  assert.ok(e.x > 3 && e.flash < 1);
  const hp = e.hp;
  assert.equal(w.hit(e.id, hp + 100, player), hp);
  assert.equal(w.hit(e.id, 50, player), 0);
  assert.deepEqual(drops, [e.id]);
  assert.equal(w.targets.length, 0);
  assert.equal(e.alive, false);
  assert.equal(w.get(e.id)?.dying, 0.35);
  w.tick(0.349, player);
  assert.ok(w.get(e.id));
  w.tick(0.002, player);
  assert.equal(w.get(e.id), undefined);
});

test('shots require sight, fly towards the aim point, collide with terrain, and can be dodged', () => {
  let shots = 0,
    hits = 0;
  const wall = { x: 5, z: 0, r: 2, h: 5 };
  const w = world(
    {
      onCue: (c) => {
        if (c.kind === 'shot') shots++;
      },
      onAttack: (_e, _d, mode) => {
        if (mode === 'projectile') hits++;
      },
    },
    { ...flat, colliders: [wall] },
  );
  const e = w.spawn(174, 11, 0, { role: 'ranged' })!;
  assert.equal(w.terrain.lineClear({ x: 11, y: 0.9, z: 0 }, { x: 0, y: 0.8, z: 0 }), false);
  // Begin at the far edge of the original 3–4.8 s firing window, with a full-height trunk between both actors.
  e.cooldown = 0;
  w.tick(0.02, player);
  assert.equal(shots, 0);
  const clear = { x: 21, y: 0, z: 0 };
  w.tick(0.5, clear);
  assert.equal(shots, 1);
  assert.ok(w.projectiles.length);
  const shot = w.projectiles[0];
  assert.ok(shot.x > 11 && shot.life < 3);
  w.tick(1, { x: 21, y: 0, z: 9 });
  assert.equal(hits, 0);
  e.cooldown = 0;
  const still = { x: e.x + 4, y: 0, z: e.z };
  w.tick(1, still);
  assert.equal(hits, 1);
  const ridge = world({}, { ...flat, height: (x: number) => (x > 4 && x < 6 ? 3 : 0) });
  assert.equal(ridge.terrain.lineClear({ x: 0, y: 1, z: 0 }, { x: 10, y: 1, z: 0 }), false);
});

test('a charger locks its warned direction and accelerates through it at 2.4 times its chase speed', () => {
  let warnings = 0;
  const w = world({
    onCue: (c) => {
      if (c.kind === 'telegraph') warnings++;
    },
  });
  const e = w.spawn(174, 10, 0, { role: 'charger' })!;
  e.cooldown = 0.9;
  w.tick(0.12, player);
  assert.equal(warnings, 1);
  const before = e.x;
  w.tick(0.75, { x: 10, y: 0, z: 12 });
  assert.ok(before - e.x > e.speed * 0.75);
  assert.ok(Math.abs(e.z) < 1);
  assert.equal(warnings, 1);
});

test('support pulses heal injured allies or build a capped shield every 4.5 seconds', () => {
  const cues: string[] = [];
  const w = world({
    onCue: (c) => {
      if (c.kind === 'heal' || c.kind === 'shield') cues.push(c.kind);
    },
  });
  const healer = w.spawn(174, -1, 0, { role: 'healer' })!,
    shield = w.spawn(129, 1, 0, { role: 'shielder' })!,
    ally = w.spawn(233, 0, 0, { role: 'melee' })!;
  const distant = w.spawn(233, 0, 20, { role: 'melee' })!;
  w.hit(ally.id, ally.maxHp * 0.5, player, 0);
  w.hit(distant.id, distant.maxHp * 0.5, player, 0);
  healer.supportTime = 0.01;
  shield.supportTime = 0.01;
  w.tick(0.02, { x: 0, y: 0, z: 8 });
  assert.ok(Math.abs(ally.hp / ally.maxHp - 0.65) < 1e-8);
  assert.ok(Math.abs(ally.shield / ally.maxHp - 0.2) < 1e-8);
  assert.ok(Math.abs(distant.hp / distant.maxHp - 0.5) < 1e-8);
  assert.deepEqual(cues, ['heal', 'shield']);
  w.tick(4.45, { x: 0, y: 0, z: 8 });
  assert.equal(cues.length, 2);
  w.tick(0.1, { x: 0, y: 0, z: 8 });
  assert.equal(cues.length, 4);
  assert.ok(ally.shield <= ally.maxHp * 0.4);
});

test('M05 counts source-specific challenge waves including staggered pending spawns and preserves the ambush tint', () => {
  const cleared: number[] = [];
  const w = world({ onChallengeClear: (id) => cleared.push(id) });
  const challenge = {
    type: 'challenge' as const,
    siteId: 7,
    x: 0,
    z: 0,
    species: [129, 174, 233],
    eliteCount: 1,
  };
  assert.equal(w.handleBattle(challenge), true);
  assert.equal(w.handleBattle(challenge), false);
  w.tick(0.16, player);
  const first = w.targets[0];
  assert.equal(first.no, 129);
  assert.equal(first.elite, true);
  w.hit(first.id, Infinity, player);
  assert.deepEqual(cleared, []);
  w.handleBattle({ ...challenge, siteId: 12, x: 15, species: [174] });
  w.handleBattle({ type: 'altar-wave', siteId: 9, x: -10, z: 0, species: [233, 129] });
  w.handleBattle({ type: 'ambush', siteId: 8, x: 0, z: 0, species: [174, 129], tint: '#9a65ff' });
  w.tick(1, player);
  assert.deepEqual(
    w.targets.filter((e) => e.kind === 'ambush').map((e) => e.tint),
    ['#9a65ff', '#9a65ff'],
  );
  assert.equal(w.targets.filter((e) => e.kind === 'altar-wave').length, 2);
  assert.equal(w.targets.filter((e) => e.siteId === 7).length, 2);
  for (const e of w.targets.filter((e) => e.siteId === 7)) {
    w.hit(e.id, Infinity, player);
    w.hit(e.id, Infinity, player);
  }
  assert.deepEqual(cleared, [7]);
  const other = w.targets.find((e) => e.siteId === 12)!;
  w.hit(other.id, Infinity, player);
  assert.deepEqual(cleared, [7, 12]);
  assert.equal(w.handleBattle(challenge), false);
  assert.equal(w.handleBattle({ type: 'wake-boss', siteId: 10, x: 0, z: 0, species: [] }), false);
});

test('scheduled elites, herds, totems and summoners enter play and call real attackers', () => {
  const cues: string[] = [];
  const w = world({
    onCue: (c) => {
      if (c.kind === 'event') cues.push(c.label!);
    },
  });
  w.setTime(150);
  w.tick(0, player);
  assert.ok(w.targets.some((e) => e.kind === 'alpha' && e.scale === 2));
  w.setTime(235);
  w.tick(0, player);
  assert.ok(w.targets.filter((e) => e.kind === 'swarm' || e.kind === 'stampede').length >= 30);
  w.setTime(255);
  w.tick(0, player);
  const totem = w.targets.find((e) => e.kind === 'totem')!;
  assert.ok(totem);
  w.tick(7.1, player);
  assert.ok(w.targets.some((e) => e.parentId === totem.id));
  w.hit(totem.id, Infinity, player);
  w.setTime(360);
  w.tick(0, player);
  assert.ok(w.targets.some((e) => e.kind === 'elitewave' && e.elite));
  const caller = w.targets.find((e) => e.kind === 'summoner')!;
  const start = { x: caller.x, z: caller.z };
  w.tick(1.7, player);
  assert.deepEqual({ x: caller.x, z: caller.z }, start);
  assert.equal(w.targets.filter((e) => e.parentId === caller.id).length, 4);
  w.setTime(420);
  w.tick(0, player);
  assert.ok(w.targets.some((e) => e.kind === 'totem' && e.id !== totem.id));
  assert.ok(cues.length >= 6);
});

test('the seeded random encounter creates weather-specific attackers, hazards and eclipse elites', () => {
  const seen = new Set<string>();
  for (let seed = 1; seed <= 40 && seen.size < 3; seed++) {
    const events: string[] = [];
    const w = world(
      {
        onCue: (c) => {
          if (c.kind === 'telegraph' && c.element === '雷') events.push(c.kind);
        },
      },
      flat,
      seed,
    );
    const when = w.director.timeline.find((m) => m.kind === 'event')!.time;
    w.setTime(when);
    w.tick(0, player);
    const kind = w.weather!.kind;
    if (seen.has(kind)) continue;
    seen.add(kind);
    w.tick(5, player);
    const attackers = w.targets.filter((e) => e.kind === 'weather');
    assert.ok(attackers.length >= 4);
    if (kind === 'eclipse') assert.ok(attackers.some((e) => e.elite));
    if (kind === 'fog') assert.ok(attackers.every((e) => e.hover));
    if (kind === 'storm') assert.ok(events.length);
  }
  assert.equal(seen.size, 3);
});

test('a projectile is blocked if its clear firing line closes during flight', () => {
  let raised = false,
    hits = 0;
  const w = world(
    {
      onAttack: (_source, _raw, mode) => {
        if (mode === 'projectile') hits++;
      },
    },
    { ...flat, height: (x: number) => (raised && x > 5 && x < 8 ? 3 : 0) },
  );
  const e = w.spawn(174, 0, 0, { role: 'ranged' })!,
    target = { x: 15, y: 0, z: 0 };
  e.cooldown = 0;
  w.tick(0.02, target);
  assert.equal(w.projectiles.length, 1);
  raised = true;
  w.tick(1.5, target);
  assert.equal(w.projectiles.length, 0);
  assert.equal(hits, 0);
});

test('unavailable terrain preserves an accepted challenge until its reserved spawns can enter play', () => {
  let inaccessible = true;
  const cleared: number[] = [];
  const w = world(
    { onChallengeClear: (id) => cleared.push(id) },
    { ...flat, height: () => (inaccessible ? NaN : 0) },
  );
  w.handleBattle({ type: 'challenge', siteId: 11, x: 0, z: 0, species: [129, 174], eliteCount: 1 });
  w.tick(1, player);
  assert.equal(w.count, 0);
  assert.deepEqual(cleared, []);
  inaccessible = false;
  w.tick(0.5, player);
  assert.equal(w.count, 2);
  for (const e of w.targets) w.hit(e.id, e.hp, player);
  assert.deepEqual(cleared, [11]);
});

test('the full herd enters the cropped forest from another heading when its seeded approach is outside the rim', () => {
  const w = world({}, flat, 1),
    edge = { x: 93, y: 0, z: 94 };
  w.setTime(510);
  w.tick(0, edge);
  const earlier = new Set(w.targets.map((e) => e.id));
  w.setTime(520);
  w.tick(0, edge);
  const herd = w.targets.filter((e) => !earlier.has(e.id) && e.kind === 'stampede');
  assert.equal(herd.length, 42);
  assert.ok(herd.every((e) => Math.max(Math.abs(e.x), Math.abs(e.z)) < 96));
  assert.ok(herd.every((e) => e.dirX * (edge.x - e.x) + e.dirZ * (edge.z - e.z) > 0));
});

test('physical overlap damages the trainer once per protection window and clears below an airborne trainer', () => {
  const bag = new Inventory([]),
    rng = new Pc(17),
    amounts: number[] = [];
  const w = world({
    onAttack: (source, raw, mode) => {
      assert.equal(mode, 'contact');
      const lost = hurtTrainer(bag, raw, rng, source.element, '一般');
      if (lost) amounts.push(lost);
      return lost > 0;
    },
  });
  w.spawn(233, 0.25, 0, { role: 'melee' });
  w.tick(0.25, player);
  assert.equal(amounts.length, 1);
  assert.equal(bag.hp, bag.maxHp - amounts[0]);
  bag.advance(2);
  w.tick(0.1, { ...player, y: 4 });
  assert.equal(amounts.length, 1);
  w.tick(0.05, player);
  assert.equal(amounts.length, 2);
});

test('a real M05 challenge generates one adjacent free chest after its own final wild enemy falls', async () => {
  const site = makeSite(5, 'challenge', 0, 0, 0),
    rng = new Pc(1234);
  const w = world({ onChallengeClear: (id) => run.finishChallenge(id) });
  const run = new InteractionRun(
    [site],
    new Inventory([]),
    new LocalQuizProvider([], rng),
    [129, 174, 233],
    rng,
    () => 0,
    { battle: (e) => w.handleBattle(e) },
  );
  await run.interact(0, 0);
  w.tick(1.2, player);
  assert.equal(w.count, 11);
  const enemies = w.targets;
  assert.equal(enemies.filter((e) => e.elite).length, 1);
  for (const e of enemies.slice(0, 10)) w.hit(e.id, e.hp, player);
  assert.equal(run.sites.length, 1);
  const last = enemies[10];
  w.hit(last.id, last.hp, player);
  w.hit(last.id, 100, player);
  const chest = run.sites.find((p) => p.kind === 'freechest');
  assert.equal(run.sites.length, 2);
  assert.deepEqual([chest!.x, chest!.z], [2.5, 2.5]);
});

test('the ambient budget does not refill occupied slots during the .35 second death animation', () => {
  const w = world();
  w.ambient = true;
  for (let i = 0; i < 20; i++) w.spawn(233, 30, i - 10, { role: 'melee' });
  w.tick(6, player);
  assert.equal(w.director.target, 14);
  assert.ok(w.director.credits > 3);
  for (const e of w.targets.slice(0, 7)) w.hit(e.id, e.hp, player);
  w.tick(0.05, player);
  assert.equal(w.count, 13);
  w.tick(0.4, player);
  assert.equal(w.count, 14);
});
