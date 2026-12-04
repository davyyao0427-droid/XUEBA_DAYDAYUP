import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { InteractionRun, type BattleEvent } from '../assets/scripts/core/InteractionRun';
import { makeSite, type Kind } from '../assets/scripts/core/Interactables';
import { Inventory } from '../assets/scripts/core/Inventory';
import { LocalQuizProvider, type QuizProvider, type Question } from '../assets/scripts/core/QuizProvider';
import { Pc } from '../assets/scripts/core/Pc';

const read = (name: string) => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const bank: Question[] = read('../assets/resources/quiz/local-bank.json').questions;
const items = read('../assets/resources/config/items.json').items;
const roster = [129, 174, 252];
function setup(kind: Kind, tier = 0, provider?: QuizProvider, seed = 1234) {
  const bag = new Inventory(items),
    events: BattleEvent[] = [];
  const site = makeSite(0, kind, 0, 0, 0, tier);
  if (kind === 'cage') site.species = 174;
  const run = new InteractionRun(
    [site],
    bag,
    provider ?? new LocalQuizProvider(bank, new Pc(1)),
    roster,
    new Pc(seed),
    (x, z) => x + z,
    { battle: (e) => events.push(e) },
  );
  return { run, site, bag, events };
}
const solve = (run: InteractionRun) => {
  while (run.session?.phase === 'quiz') run.answer(run.session.queue.current.answer);
};

test('a cursed chest waits for two correct answers, opens once and settles only an offered item', async () => {
  const { run, site, events, bag } = setup('cursedchest');
  await run.interact(4, 0);
  assert.equal(run.session, undefined);
  await run.interact(2, 0);
  let session = run.session!;
  assert.equal(session.phase, 'quiz');
  if (session.phase !== 'quiz') throw Error();
  assert.equal(session.queue.total, 2);
  assert.equal(run.answer([]), false);
  assert.equal(site.used, false);
  solve(run);
  session = run.session!;
  if (session.phase !== 'reward') throw Error();
  assert.equal(session.offers.length, 3);
  assert.equal(new Set(session.offers.map((i) => i.id)).size, 3);
  assert.equal(site.used, true);
  assert.equal(bag.stat('difficulty', 1), 1.05);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'ambush');
  assert.ok(
    events[0].species.length >= 4 &&
      events[0].species.length <= 6 &&
      events[0].species.every((no) => roster.includes(no)),
  );
  assert.ok(events[0].tint);
  assert.equal(run.choose('outside'), false);
  const id = session.offers[0].id;
  assert.equal(run.choose(id), true);
  assert.equal(run.choose(id), false);
  await run.interact(0, 0);
  assert.equal(bag.stacks.get(id), 1);
  assert.equal(events.length, 1);
});

test('gold altar requires its circle, three correct answers and two different blessings from four', async () => {
  const { run, events, bag } = setup('altar', 3);
  await run.interact(5, 0);
  assert.equal(run.session, undefined);
  await run.interact(4.5, 0);
  if (run.session?.phase !== 'quiz') throw Error();
  assert.equal(run.session.queue.total, 3);
  solve(run);
  const reward = run.session as any;
  assert.equal(reward.offers.length, 4);
  assert.ok(reward.offers.every((o) => o.rarity >= 3));
  const [a, b] = reward.offers;
  assert.ok(run.choose(a.id));
  assert.equal(run.choose(a.id), false);
  assert.ok(run.choose(b.id));
  assert.equal(bag.blessings.length, 2);
  assert.equal(events[0].type, 'altar-wave');
  assert.equal(events[0].species.length, 6);
});

test('cancelled or failed async questions cannot complete a new or cancelled chest', async () => {
  let finish: (q: Question[]) => void;
  const provider: QuizProvider = {
    getQuestions: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  };
  const { run, site } = setup('chest', 0, provider);
  const pending = run.interact(0, 0);
  await run.interact(0, 0);
  run.cancelQuiz();
  finish!(bank.slice(0, 2));
  await pending;
  assert.equal(run.session, undefined);
  assert.equal(site.used, false);
  provider.getQuestions = async () => {
    throw Error('unavailable');
  };
  await assert.rejects(run.interact(0, 0), /unavailable/);
  assert.equal(run.session, undefined);
  provider.getQuestions = async () => bank.slice(0, 2);
  await run.interact(0, 0);
  solve(run);
  assert.equal(site.used, true);
});

test('cages debit only when funded and credit research and XP exactly once', async () => {
  const { run, site, bag } = setup('cage');
  await run.interact(0, 0);
  assert.equal(site.used, false);
  assert.equal(bag.gold, 0);
  bag.gold = 30;
  await run.interact(0, 0);
  await run.interact(0, 0);
  assert.equal(bag.gold, 0);
  assert.equal(site.used, true);
  assert.equal(bag.research.get(174), 25);
  assert.equal(bag.xp, bag.xpNext * 0.5);
});

test('challenge clearance spawns one free chest on the terrain at the reserved offset', async () => {
  const { run, events } = setup('challenge');
  assert.equal(run.finishChallenge(0), undefined);
  await run.interact(0, 0);
  assert.equal(events[0].type, 'challenge');
  assert.equal(events[0].species.length, 11);
  assert.equal(run.sites.length, 1);
  const reward = run.finishChallenge(0)!;
  assert.deepEqual([reward.kind, reward.x, reward.y, reward.z], ['freechest', 2.5, 5, 2.5]);
  assert.equal(run.finishChallenge(0), undefined);
  assert.equal(run.sites.length, 2);
});

test('rocks pay coins, roll a separate 15% pickup and only credit the bag when collected', async () => {
  for (const seed of [1, 7, 33, 67]) {
    const rng = new Pc(seed),
      shouldDrop = (rng.next(), rng.next() < 0.15);
    const { run, bag } = setup('rock', 0, undefined, seed);
    await run.interact(0, 0);
    assert.ok(bag.gold >= 6 && bag.gold <= 14);
    assert.equal(bag.stacks.size, 0);
    const drops = run.sites.filter((p) => p.kind === 'pickup');
    assert.equal(drops.length, Number(shouldDrop));
    if (drops.length) {
      run.collect(20, 20);
      assert.equal(bag.stacks.size, 0);
      run.collect(drops[0].x, drops[0].z);
      run.collect(drops[0].x, drops[0].z);
      assert.equal(bag.stacks.get(drops[0].itemId!), 1);
    }
  }
});
test('berries clamp health and the curse grants a rare item only once', async () => {
  const berry = setup('berry');
  berry.bag.hp = 24;
  await berry.run.interact(0, 0);
  await berry.run.interact(0, 0);
  assert.equal(berry.bag.hp, 74);
  const curse = setup('cursed');
  await curse.run.interact(0, 0);
  await curse.run.interact(0, 0);
  assert.equal(curse.bag.stat('enemyAmount', 1), 1.15);
  assert.equal(curse.bag.stacks.size, 1);
  assert.ok(items.find((i) => i.id === [...curse.bag.stacks.keys()][0]).rarity >= 2);
});

test('stepping on a pad from the ground triggers once per 25 seconds and never awards loot', () => {
  const { run, site, bag } = setup('shroom');
  site.landing = { x: 6, y: 4.6, z: 0 };
  let launches = 0;
  const launch = () => {
    launches++;
    return true;
  };
  run.stepPads(0, { x: 0, y: 0, z: 0, grounded: false }, launch);
  run.stepPads(0, { x: 1.41, y: 0, z: 0, grounded: true }, launch);
  run.stepPads(0, { x: 0, y: 1.1, z: 0, grounded: true }, launch);
  assert.equal(launches, 0);
  const feet = { x: 1.4, y: 0, z: 0, grounded: true };
  run.stepPads(0, feet, launch);
  run.stepPads(24.99, feet, launch);
  assert.equal(launches, 1);
  run.stepPads(0.02, feet, launch);
  assert.equal(launches, 2);
  assert.equal(bag.stacks.size, 0);
});
test('the boss and its later portal dispatch once, with no portal in the initial population', async () => {
  const { run, events } = setup('boss');
  await run.interact(0, 0);
  await run.interact(0, 0);
  assert.deepEqual(
    events.map((e) => e.type),
    ['wake-boss'],
  );
  const p = run.spawnPortal(10, 10);
  assert.equal(run.spawnPortal(11, 11), p);
  await run.interact(10, 10);
  await run.interact(10, 10);
  assert.deepEqual(
    events.map((e) => e.type),
    ['wake-boss', 'enter-portal'],
  );
});
