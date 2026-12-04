import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import browserTools from './local-browser.cjs';
import { startReplayStudy } from '../balance/replay-study.mjs';

const baselineCounts = {
  chest: 26, freechest: 4, cursedchest: 4, altar: 10, rock: 11, berry: 4,
  cage: 2, challenge: 2, greed: 1, cursed: 1, boss: 1, shroom: 7,
};
const layoutHash = sites => createHash('sha256').update(JSON.stringify(sites)).digest('hex');

async function playRound(page, url, reload = false) {
  if (reload) await page.reload();
  else await page.goto(url);
  await page.evaluate(async () => {
    window.engine = globalThis.cc?.director ? cc : await System.import('cc');
  });
  await page.waitForFunction(() => engine.director.getScene()?.getComponentInChildren('InteractionUI')?.minimap?.ready ||
    document.querySelector('[role=alert]'), undefined, { timeout: 45000 });
  const start = await page.evaluate(async () => {
    const alert = document.querySelector('[role=alert]');
    if (alert) throw Error(alert.textContent);
    const battle = engine.director.getScene().getComponentInChildren('EnemyController');
    const { map, sites, motor } = battle.game;
    window.studySites = sites;
    const points = sites.run.sites.map(({ id, kind, x, z }) => ({ id, kind, x, z }));
    const mapBytes = new TextEncoder().encode(JSON.stringify(map));
    const digest = await crypto.subtle.digest('SHA-256', mapBytes);
    return {
      seed: map.seed, companion: battle.weapon.skill.no, spawn: map.spawn,
      player: [motor.x, motor.z], mapHash: Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join(''),
      points,
    };
  });
  assert.equal(start.seed, 1234);
  assert.equal(start.companion, 174);
  assert.deepEqual(start.player, [start.spawn[0], start.spawn[2]]);
  assert.equal(new Set(start.points.map(p => p.id)).size, start.points.length);
  const counts = {};
  for (const point of start.points) {
    assert.ok(Number.isFinite(point.x) && Number.isFinite(point.z));
    counts[point.kind] = (counts[point.kind] || 0) + 1;
  }
  assert.deepEqual(counts, baselineCounts);

  const chest = start.points.find(p => p.kind === 'chest');
  await page.evaluate(({ x, z }) => studySites.motor.teleport(x + 2, z), chest);
  await page.locator('#GameCanvas').focus();
  await page.keyboard.press('KeyE');
  await page.waitForFunction(id => studySites.ui.overlay?.name === 'Quiz' && studySites.run.session?.site.id === id, chest.id);
  const questions = [];
  for (let i = 0; i < 2; i++) {
    const question = await page.evaluate(() => studySites.run.session.queue.current);
    questions.push(question.id);
    for (const option of question.answer) await page.keyboard.press('Digit' + (option + 1));
  }
  await page.waitForFunction(() => studySites.ui.overlay?.name === 'Reward');
  const item = await page.evaluate(() => studySites.run.session.offers[0].id);
  await page.keyboard.press('Digit1');
  await page.waitForFunction(({ id, item }) => !studySites.run.session &&
    studySites.run.sites.find(p => p.id === id)?.used && studySites.run.bag.stacks.get(item) === 1, { id: chest.id, item });
  return { ...start, counts, chest, questions, item };
}

const study = await startReplayStudy();
try {
  const browser = await browserTools.launchBrowser();
  try {
    const external = [], errors = [];
    const context = await browserTools.offlineContext(browser, { width: 1366, height: 768 }, external);
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    const a = await playRound(page, study.a);
    const b = await playRound(page, study.b);
    const restart = await playRound(page, study.b, true);
    assert.deepEqual(restart, b);
    assert.equal(a.mapHash, b.mapHash);
    assert.deepEqual(a.spawn, b.spawn);
    assert.deepEqual(a.questions, b.questions);
    assert.equal(a.item, b.item);
    const byId = new Map(b.points.map(p => [p.id, p]));
    const moved = {};
    for (const point of a.points) {
      const other = byId.get(point.id);
      assert.equal(other?.kind, point.kind);
      if (point.x !== other.x || point.z !== other.z) moved[point.kind] = (moved[point.kind] || 0) + 1;
    }
    const movedCount = Object.values(moved).reduce((sum, n) => sum + n, 0);
    assert.ok(movedCount > 0, '两组的实际点位完全相同');
    assert.deepEqual(external, []);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({
      seed: a.seed, companion: a.companion, spawn: a.spawn, mapSha256: a.mapHash,
      counts: a.counts, total: a.points.length, moved: movedCount, movedByKind: moved,
      rounds: [a, b, restart].map(({ points, chest, questions, item }, i) => ({
        entry: ['A', 'B', 'B 重开'][i], layoutSha256: layoutHash(points), chest, questions, item,
      })), externalRequests: external.length, pageErrors: errors.length,
    }, null, 2));
  } finally { await browser.close(); }
} finally { await study.close(); }
