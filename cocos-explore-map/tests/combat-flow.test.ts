import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Combat, type CombatSink } from '../assets/scripts/core/Combat';
import { hurtTrainer } from '../assets/scripts/core/DamageTable';
import { EnemyWorld } from '../assets/scripts/core/EnemyWorld';
import { SpawnDirector } from '../assets/scripts/core/SpawnDirector';
import { ExperienceOrbs } from '../assets/scripts/core/ExperienceOrbs';
import { makeSite } from '../assets/scripts/core/Interactables';
import { InteractionRun } from '../assets/scripts/core/InteractionRun';
import { Inventory } from '../assets/scripts/core/Inventory';
import { Pc } from '../assets/scripts/core/Pc';
import { LocalQuizProvider } from '../assets/scripts/core/QuizProvider';
import { resolveSkill } from '../assets/scripts/core/VfxMap';

const json = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const catalog = json('../assets/bundles/companions/catalog.json').companions;
const skill = resolveSkill(json('../assets/bundles/companions/vfx-map.json'), 210);
const questions = json('../assets/resources/quiz/local-bank.json').questions;
const items = json('../assets/resources/config/items.json').items;

test('an M05 challenge dies to real water waves, drops collectible XP, presents distinct one-pick drafts and unlocks a playable free chest', async () => {
  const bag = new Inventory(items);
  // A legal M05 loadout provides an area attack and enough pickup reach for the 8–11 m challenge ring.
  for (const id of ['dawn-weave', 'branch-crown', 'far-beacon', 'iron-bark']) assert.ok(bag.grant(id));
  const weapon = new Combat(skill, bag, new Pc(311));
  const terrain = { height: () => 0, colliders: [], limit: 96 };
  const orbs = new ExperienceOrbs(terrain.height, new Pc(89));
  const site = makeSite(0, 'challenge', 0, 0, 0),
    player = { x: 0, y: 0, z: 0 };
  const hurtRng = new Pc(38),
    deaths = new Set<number>(),
    completed: number[] = [];
  let droppedXp = 0,
    waterHits = 0,
    groundEnemies = 0;
  const run = new InteractionRun(
    [site],
    bag,
    new LocalQuizProvider(questions, new Pc(43)),
    [136, 129, 187],
    new Pc(7),
    terrain.height,
    {
      battle: (event) => assert.equal(world.handleBattle(event), true),
    },
  );
  const world = new EnemyWorld(new SpawnDirector(catalog, 1234), 1234, terrain, {
    onAttack: (source, damage) => hurtTrainer(bag, damage, hurtRng, source.element, skill.element) > 0,
    onDeath: (enemy) => {
      assert.ok(!deaths.has(enemy.id));
      deaths.add(enemy.id);
      if (enemy.element === '土') groundEnemies++;
      orbs.spawn(enemy.x, enemy.y, enemy.z, enemy.xp);
      droppedXp += enemy.xp;
    },
    onChallengeClear: (id) => {
      assert.equal(deaths.size, 11, 'the elite and every pending spawn must have died');
      assert.ok(run.finishChallenge(id));
      completed.push(id);
    },
  });
  world.ambient = false;
  const sink: CombatSink = {
    hit: (id, damage, info) => {
      const victim = world.get(id)!;
      const lost = world.hit(id, damage, { x: victim.x - info.dx, z: victim.z - info.dz }, info.knock);
      if (lost > 0) {
        waterHits++;
        assert.equal(info.effectiveness, 2);
      }
    },
    event: () => {},
    surface: terrain.height,
  };
  await run.interact(0, 0);
  assert.equal(site.used, true);
  assert.equal(run.sites.length, 1);
  let drafts = 0,
    priorCard: ReturnType<Combat['draft']>[number] | undefined;
  const dt = 1 / 60;
  for (let frame = 0; frame < 60 * 60; frame++) {
    if (weapon.level < bag.level) {
      const cards = weapon.draft();
      assert.equal(cards.length, 3);
      assert.equal(new Set(cards.map((c) => c.key)).size, 3);
      assert.equal(weapon.draft(), cards, 'redrawing the modal must keep the available cards');
      if (priorCard)
        assert.equal(weapon.upgrade(priorCard), false, 'a stale click must not consume the new level');
      const card = cards.find((c) => c.key === 'damage') ?? cards[0];
      assert.equal(weapon.upgrade(card), true);
      assert.equal(weapon.upgrade(cards[1]), false);
      priorCard = card;
      drafts++;
      continue;
    }
    if (completed.length) {
      const orb = orbs.active[0];
      if (!orb) break;
      const dx = orb.x - player.x,
        dz = orb.z - player.z,
        step = Math.min(1, (6 * dt) / (Math.hypot(dx, dz) || 1));
      player.x += dx * step;
      player.z += dz * step;
    }
    bag.advance(dt);
    world.tick(dt, player);
    weapon.step(dt, player, world.targets, sink);
    orbs.step(dt, player, bag);
    assert.ok(bag.hp > 0, 'the trainer must survive the complete challenge');
  }
  assert.deepEqual(completed, [0]);
  assert.equal(waterHits >= 11, true);
  assert.equal(groundEnemies, 11);
  assert.equal(orbs.active.length, 0);
  assert.ok(drafts >= 2);
  assert.equal(weapon.level, bag.level);
  assert.equal(drafts, bag.level - 1);
  const expected = new Inventory(items);
  expected.grant('far-beacon');
  expected.addXp(droppedXp);
  assert.ok(Math.abs(expected.xp - bag.xp) < 1e-8);
  assert.equal(expected.level, bag.level);
  assert.equal(run.finishChallenge(site.id), undefined);
  const [chest] = run.sites.filter((s) => s.kind === 'freechest');
  assert.ok(chest);
  await run.interact(chest.x, chest.z);
  const quiz = run.session;
  assert.equal(quiz?.phase, 'quiz');
  if (quiz?.phase !== 'quiz') throw Error('missing chest quiz');
  assert.equal(quiz.queue.total, 2);
  while (run.session?.phase === 'quiz') assert.ok(run.answer(run.session.queue.current.answer));
  const reward = run.session as { phase: string; offers: { id: string }[] };
  assert.equal(reward.phase, 'reward');
  assert.ok(run.choose(reward.offers[0].id));
  assert.equal(run.session, undefined);
  assert.equal(run.sites.length, 2);
});
