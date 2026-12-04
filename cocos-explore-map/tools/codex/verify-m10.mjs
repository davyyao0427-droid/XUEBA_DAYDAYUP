// Run real workbench and mock-game checks against an isolated profile.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, offlineContext } from './local-browser.cjs';
import { createBalanceServer } from '../balance/server.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dataDir = await mkdtemp(path.join(tmpdir(), 'forest-m10-'));
const server = await createBalanceServer({ dataDir });
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
const browser = await launchBrowser(),
  external = [],
  errors = [];
async function shot(page, name) {
  await page.screenshot({ path: path.join(root, 'docs/screens/M10_' + name + '.png') });
}
async function game(context, url) {
  const page = await context.newPage();
  await page.goto(url);
  await page.waitForFunction(() => window.__explore?.state()?.loadout, undefined, { timeout: 60000 });
  await page.evaluate(async () => {
    const engine = globalThis.cc?.director ? cc : await System.import('cc');
    window.battle = engine.director.getScene().getComponentInChildren('EnemyController');
  });
  return page;
}

async function measureRound(page) {
  return page.evaluate(async () => {
    const b = window.battle,
      g = b.game,
      { bag, motor, terrain, map } = g;
    // Use the constructors from this live Cocos scene on an isolated 1.5 m obstacle.
    const probe = new motor.constructor(
      new terrain.constructor(() => 0, [], [{ x: 2.4, z: 0, r: 0.45, h: 1.5 }], 96),
      0,
      0,
    );
    let peak = 0;
    for (let i = 0; i < 90; i++) {
      probe.update(1 / 60, { x: 1, z: 0, run: true, jump: i === 15 });
      peak = Math.max(peak, probe.y);
    }
    const no174 = b.weapon.cooldownPeriod;
    const attackMs = g.companion.actor.animation.sheet.rows[0].attack.at(-1).endMs;
    const attack174 = b.world.director.profile(174).atk;
    const fogFar = g.camera.node.scene.globals.fog.fogEnd;
    const no172 = (await __explore.loadout({ sprite: 172 })) ? b.weapon.cooldownPeriod : null;
    const cost = bag.cageCost,
      stoneGold = bag.rockGold(0);
    let rocks = 1;
    while (bag.gold < cost && rocks < 100) {
      bag.rockGold(0);
      rocks++;
    }
    const release = bag.release(174);
    __explore.setTime(301);
    return {
      peak,
      attackMs,
      fogFar,
      cleared: probe.x > 4,
      seed: map.seed,
      signature: map.balanceMapKey ?? 'base',
      no174,
      no172,
      attack174,
      cost,
      stoneGold,
      rocks,
      release,
    };
  });
}
try {
  const context = await offlineContext(browser, { width: 1440, height: 960 }, external);
  context.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)));
  const page = await context.newPage();
  const state = () => fetch(origin + '/api/balance/state').then((r) => r.json());
  await page.goto(origin);
  await page.locator('#number').waitFor({ timeout: 20000 });
  assert.equal(await page.locator('#number').inputValue(), '11');
  await shot(page, 'workbench');
  async function set(key, value) {
    await page.locator('#search').fill(key);
    await page.locator('[data-key="' + key + '"]').click();
    await page.locator('#number').fill(String(value));
    const saved = page.waitForResponse(
      (r) => r.url().endsWith('/api/balance/draft') && r.request().method() === 'PUT',
    );
    await page.getByRole('button', { name: '保存到草稿', exact: true }).click();
    assert.ok((await saved).ok(), key + ' failed to save');
    await page.waitForFunction(() => !document.querySelector('[data-action="save"]')?.disabled);
  }
  await set('MOTOR.jump', 9);
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#number')?.value === '9');
  await page.locator('#search').fill('跳跃高度');
  await page.locator('[data-key="MOTOR.gravity"]').waitFor();
  assert.equal(await page.locator('[data-key="MOTOR.walk"]').count(), 0);
  await page.waitForFunction(() => document.querySelector('#metrics')?.textContent.includes('1.35'));
  await shot(page, 'jump_risk');
  await set('WEAPON_BASE.chain.cd', 1);
  assert.ok((await page.locator('#inspector').innerText()).includes('（8）'));
  await page.waitForFunction(() => document.querySelector('#metrics')?.textContent.includes('+40%'));
  await page.locator('[data-nav="roster"]').click();
  assert.equal(await page.locator('#sprite option').count(), 96);
  await set('COMPANION.174.cd', 0.8);
  await page.locator('[data-role="WILD"]').click();
  await set('WILD.174.atk', 99);
  await page.locator('[data-role="CLIP"]').click();
  await set('CLIP.174.attackRate', 2);
  await page.locator('[data-nav="work"]').click();
  await set('REWARDS.rockMin', 3);
  await set('BOSS.deadline', 300);
  await set('FOREST_VIEW.fogFar', 145);
  await set('TERRAIN.minWallLift', 19);
  await page.locator('[data-nav="map"]').click();
  const generated = page.waitForResponse(
    (r) => r.url().endsWith('/api/balance/map') && r.request().method() === 'POST',
    { timeout: 120000 },
  );
  await page.locator('[data-action="map"]').click();
  const response = await generated,
    mapInfo = await response.json();
  assert.equal(response.status(), 200, JSON.stringify(mapInfo));
  assert.ok(
    mapInfo.summary.routeInside &&
      mapInfo.summary.completePonds >= 2 &&
      mapInfo.summary.reachablePercent > 80,
    JSON.stringify(mapInfo.summary),
  );
  await page.waitForFunction(
    () =>
      document.querySelectorAll('.map-grid img').length === 2 &&
      [...document.querySelectorAll('.map-grid img')].every((i) => i.complete && i.naturalWidth),
  );
  await shot(page, 'map');
  await page.getByRole('button', { name: '对照试玩' }).click();
  const baseline = await game(context, await page.locator('[data-play="default"]').evaluate((a) => a.href));
  const before = await measureRound(baseline);
  assert.ok(before.peak > 1.98 && before.cleared);
  assert.equal(before.no172, 1.4);
  assert.equal(before.no174, 1.4);
  assert.equal(before.stoneGold, 6);
  assert.equal(before.rocks, 5);
  assert.ok(before.release);
  await baseline.waitForTimeout(200);
  assert.equal(await baseline.evaluate(() => __explore.state().boss.state), 'exploring');
  await baseline.close();
  const trial = await game(context, await page.locator('[data-play="draft"]').evaluate((a) => a.href));
  const after = await measureRound(trial);
  assert.ok(after.peak < 1.36 && !after.cleared);
  assert.notEqual(after.signature, 'base');
  assert.equal(after.seed, before.seed);
  assert.equal(after.no174, 0.8);
  assert.equal(after.no172, 1);
  assert.equal(after.attack174, 99);
  assert.equal(after.rocks, 10);
  assert.equal(after.stoneGold, 3);
  assert.equal(after.attackMs, before.attackMs / 2);
  assert.equal(after.cost, 30);
  assert.equal(before.fogFar,170);
  assert.equal(after.fogFar,145);
  assert.ok(after.release);
  await trial.waitForFunction(() => __explore.state().boss.state !== 'exploring', undefined, {
    timeout: 10000,
  });
  console.log(
    'ROUND',
    JSON.stringify({ before, after, boss: await trial.evaluate(() => __explore.state().boss.state) }),
  );
  await shot(trial, 'draft_guardian');
  await trial.close();
  await page.locator('[data-action="close"]').click();
  await page.locator('[data-action="review"]').click();
  await page.getByRole('dialog').getByRole('heading', {name:'审阅与定稿'}).waitFor();
  assert.equal(await page.locator('.diff-row').count(), 9);
  await shot(page, 'review');
  await page.locator('[data-action="publish"]').click();
  await page.waitForFunction(() => !document.querySelector('dialog').open);
  const published = await state();
  assert.equal(published.published.snapshot.values['MOTOR.jump'], 9);
  await page.locator('[data-nav="history"]').click();
  await page.locator('[data-action="restore"][data-revision="0"]').click();
  await page.locator('[data-action="confirm-restore"]').click();
  await page.waitForFunction(() => !document.querySelector('dialog').open);
  assert.deepEqual((await state()).published.snapshot.values, {});
  await shot(page, 'history');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#mobile-nav').click();
  await page.locator('[data-nav="work"]').click();
  await page.locator('#search').fill('开笼费用');
  await page.locator('[data-key="REWARDS.cageBase"]').click();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  console.log(
    'WORKBENCH',
    JSON.stringify({
      published: published.published.revision,
      restored: (await state()).published.revision,
      edits: 9,
      companions: 96,
      map: mapInfo.summary,
      errors,
      external,
    }),
  );
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
  await rm(dataDir, { recursive: true, force: true });
}
