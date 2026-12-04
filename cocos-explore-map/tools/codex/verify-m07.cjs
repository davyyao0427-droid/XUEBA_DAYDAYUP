// Offline Cocos Web / editor acceptance. Capture only frames submitted by the running game.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { local, launchBrowser, offlineContext } = require('./local-browser.cjs');
const url = new URL(process.argv[2] || 'http://127.0.0.1:8787/index.html');
assert.ok(local(url.hostname));
const editor = process.argv[3] === 'editor';
const live = process.argv[3] === 'live';
if (editor)
  url.searchParams.set(
    'scene',
    JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../assets/scenes/Explore.scene.meta'))).uuid,
  );
const output = process.env.M07_SCREENS || path.resolve(__dirname, '../../docs/screens');
const log = (label, state) => console.log(label, JSON.stringify(state));

async function open(page, companion) {
  const start = new URL(url);
  if (companion) start.searchParams.set('sprite', String(companion));
  await page.goto(start.href);
  await page.waitForFunction(() => window.__explore?.state, undefined, { timeout: 45000 });
  await page.evaluate(async () => {
    const engine = globalThis.cc?.director ? cc : await System.import('cc');
    const scene = engine.director.getScene(),
      b = scene.getComponentInChildren('EnemyController'),
      game = b.game;
    const q = (window.qa = {
      engine,
      b,
      ...game,
      world: b.world,
      cues: [],
      hits: 0,
      deaths: [],
      yaw: [],
      casts: 0,
    });
    q.text = () =>
      q.ui.node
        .getComponentsInChildren(engine.Label)
        .filter((l) => l.node.activeInHierarchy)
        .map((l) => l.string);
    q.read = () => ({ ...__explore.state(), text: q.text(), fx: q.fx.state().counts, yaw: q.camera.yaw });
    q.controls.node.on('forest-guardian-cue', (c) => q.cues.push(c.kind));
    q.controls.node.on('forest-enemy-defeated', (e) => q.deaths.push(e.kind));
    q.controls.node.on('forest-skill', (e) => {
      if (e.kind === 'cast') q.casts++;
    });
    q.controls.node.on('forest-trainer-hit', () => q.hits++);
    engine.director.on(engine.Director.EVENT_AFTER_DRAW, () => {
      if (q.world.boss.state === 'intro') q.yaw.push(q.camera.yaw);
      // Complete incidental real XP drafts so they cannot hide the boss encounter indefinitely.
      if (q.sites.upgrade) q.sites.option(0);
    });
    q.arm = (key) => {
      q.frame = undefined;
      const presented = () => {
        const b = q.world.boss,
          e = q.world.guardian,
          visible = (name) => q.ui.hud.root.getChildByName(name)?.activeInHierarchy;
        let ready;
        switch (key) {
          case 'intro':
            ready = b.state === 'intro' && b.introTime >= 1.08 && q.cues.includes('arrival');
            break;
          case 'phase2':
            ready = b.state === 'fight' && b.phase === 2 && !b.enraged && e.flash < 0.15;
            break;
          case 'fury':
            ready =
              b.state === 'fight' && b.enraged && b.phase === 2 && visible('GuardianBanner') && e.flash < 0.15;
            break;
          case 'phase3':
            ready = b.state === 'fight' && b.phase === 3 && !visible('GuardianBanner') && e.flash < 0.15;
            break;
          case 'defeated':
            ready = b.state === 'portal' && q.text().includes('最终守卫击败！');
            break;
          case 'portal':
            ready =
              b.state === 'portal' &&
              !visible('GuardianBanner') &&
              q.text().some((s) => s.includes('进入传送门'));
            break;
          case 'victory':
            ready = b.state === 'victory' && q.text().includes('探索胜利');
            break;
          case 'defeat':
            ready = b.state === 'defeat' && q.text().includes('探索失败');
            break;
        }
        if (!ready) return;
        engine.director.off(engine.Director.EVENT_AFTER_DRAW, presented);
        q.frame = q.read();
        engine.director.pause();
      };
      engine.director.on(engine.Director.EVENT_AFTER_DRAW, presented);
    };
  });
  await page.locator('#GameCanvas').focus();
  await page.keyboard.press('Shift');
}

async function capture(page, key) {
  await page.evaluate((k) => {
    qa.arm(k);
    qa.engine.director.resume();
  }, key);
  try {
    await page.waitForFunction(() => qa.frame, undefined, { timeout: 50000 });
  } catch (error) {
    log('LAST_FRAME', await page.evaluate(() => qa.read()));
    throw error;
  }
  const frame = await page.evaluate(() => qa.frame);
  if (!editor) await page.locator('#GameCanvas').screenshot({ path: path.join(output, 'M07_' + key + '.png') });
  log(key.toUpperCase(), {
    time: frame.time,
    hp: frame.player.hp,
    kills: frame.kills,
    boss: frame.boss,
    portal: frame.portal,
    labels: frame.text,
  });
  return frame;
}

async function timedVictory(page) {
  await open(page);
  await page.evaluate(() => {
    // A late-game bag, obtained through the normal stacking limits. The companion deals every hit.
    for (const [id, count] of [
      ['hearth-seed', 10],
      ['iron-bark', 10],
      ['rain-knot', 10],
      ['bark-tile', 10],
      ['veil-leaf', 10],
      ['dew-cup', 10],
      ['echo-cone', 8],
      ['night-weave', 7],
      ['ember-vow', 4],
      ['aurora-leaf', 8],
      ['dawn-weave', 2],
      ['drum-seed', 5],
    ]) {
      for (let i = 0; i < count; i++) if (!qa.bag.grant(id)) throw Error('Could not equip ' + id);
    }
    // Isolate the guardian for the eight pictures. Its own attacks, escorts and damage use the live simulation.
    qa.world.ambient = false;
    __explore.setTime(595);
  });
  await page.keyboard.press('Escape');
  const stopped = await page.evaluate(() => __explore.state().time);
  await page.waitForTimeout(250);
  assert.equal(await page.evaluate(() => __explore.state().time), stopped);
  await page.keyboard.press('Escape');
  const intro = await capture(page, 'intro');
  assert.equal(intro.boss.no, 237);
  assert.equal(intro.boss.hp, intro.boss.maxHp);
  assert.ok(intro.time >= 600 - 1e-6 && intro.time < 600.1);
  assert.ok(intro.fx.rings >= 2);
  assert.ok(intro.text.includes('最终守卫现身'));
  const sound = await page.evaluate(() => ({
    tones: window.heard,
    yawRange: Math.max(...qa.yaw) - Math.min(...qa.yaw),
  }));
  assert.ok(sound.yawRange > 0.25);
  for (const note of [55, 220, 207, 196]) assert.ok(sound.tones.includes(note), 'missing boss note ' + note);
  log('INTRO_AUDIO_ORBIT', sound);
  await capture(page, 'phase2');
  await capture(page, 'fury');
  await capture(page, 'phase3');
  const kill = await capture(page, 'defeated');
  assert.ok(kill.portal && !kill.portal.used);
  assert.equal(kill.boss.hp, 0);
  const counts = await page.evaluate(() => ({
    guardians: qa.deaths.filter((k) => k === 'guardian').length,
    casts: qa.casts,
    hits: qa.hits,
  }));
  assert.equal(counts.guardians, 1);
  assert.ok(counts.casts > 0);
  log('COMBAT', counts);
  await page.evaluate(() => {
    const portal = __explore.state().portal;
    const rig = qa.camera.rig;
    // Stand at the near side of the portal and face it with the ordinary follow camera.
    const distance = 2.3;
    __explore.teleport(portal.x + Math.sin(rig.yaw) * distance, portal.z + Math.cos(rig.yaw) * distance);
  });
  await capture(page, 'portal');
  await page.evaluate(() => qa.engine.director.resume());
  await page.keyboard.press('e');
  const win = await capture(page, 'victory');
  assert.equal(win.portal.used, true);
  assert.ok(win.text.includes('重新探索'));
  await page.evaluate(() => qa.engine.director.resume());
  await page.keyboard.press('Escape');
  await page.keyboard.press('b');
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => __explore.state().time), win.time);
  assert.equal(await page.evaluate(() => __explore.state().boss.state), 'victory');
}

async function altarDefeat(page) {
  await open(page);
  await page.evaluate(() => {
    const altar = qa.sites.run.sites.find((p) => p.kind === 'boss');
    __explore.teleport(altar.x, altar.z);
  });
  await page.keyboard.press('e');
  await page.waitForFunction(() => __explore.state().boss.state === 'fight');
  const early = await page.evaluate(() => ({
    ...__explore.state(),
    used: qa.sites.run.sites.find((p) => p.kind === 'boss').used,
  }));
  assert.ok(early.time < 30 && early.used && !early.portal);
  log('EARLY_ALTAR', { time: early.time, no: early.boss.no, state: early.boss.state });
  const loss = await capture(page, 'defeat');
  assert.equal(loss.player.hp, 0);
  assert.equal(loss.portal, null);
  assert.ok(await page.evaluate(() => qa.hits > 0));
  await page.evaluate(() => qa.engine.director.resume());
  // Press the actual Cocos settlement button in canvas coordinates.
  const point = await page.evaluate(() => {
    const n = qa.ui.node.getChildByPath('Interface/Settlement/Restart');
    const v = new qa.engine.Vec3(),
      camera = qa.ui.node.getComponent(qa.engine.Canvas).cameraComponent;
    camera.worldToScreen(n.worldPosition, v);
    const canvas = document.querySelector('#GameCanvas'),
      r = canvas.getBoundingClientRect();
    return { x: r.left + (r.width * v.x) / canvas.width, y: r.bottom - (r.height * v.y) / canvas.height };
  });
  await page.mouse.click(point.x, point.y);
  await page.waitForFunction(
    () => window.__explore?.state().boss.state === 'exploring' && __explore.state().kills === 0,
  );
  assert.equal(await page.evaluate(() => __explore.state().player.hp), 100);
}

async function liveVictory(page) {
  await open(page, 158);
  await page.evaluate(() => {
    // Retain the director, combat, HP, clocks and XP. Equip late-game items through their ordinary grant limits.
    for (const id of [
      'hearth-seed',
      'iron-bark',
      'bark-tile',
      'rain-knot',
      'dew-cup',
      'veil-leaf',
      'ram-fibre',
      'echo-cone',
      'night-weave',
      'keen-prism',
      'cut-glass',
      'ember-vow',
      'aurora-leaf',
      'dawn-weave',
      'drum-seed',
      'swift-plume',
      'ring-stone',
      'branch-crown',
    ]) {
      const item = qa.bag.items.find((item) => item.id === id);
      for (let i = 0; i < item.max; i++) {
        if (!qa.bag.grant(id)) throw Error('Could not equip ' + id);
      }
    }
    qa.peak = 0;
    qa.engine.director.on(qa.engine.Director.EVENT_AFTER_DRAW, () => {
      qa.peak = Math.max(qa.peak, qa.world.count);
    });
    __explore.setTime(595);
  });
  await page.waitForFunction(() => ['portal', 'defeat'].includes(__explore.state().boss.state), undefined, {
    timeout: 100000,
  });
  const clear = await page.evaluate(() => ({
    ...__explore.state(),
    ambient: qa.world.ambient,
    peakEnemies: qa.peak,
    casts: qa.casts,
    hits: qa.hits,
    guardians: qa.deaths.filter((kind) => kind === 'guardian').length,
  }));
  log('LIVE_FOREST', clear);
  assert.ok(clear.ambient && clear.peakEnemies > 1 && clear.kills > 1 && clear.casts > 0);
  assert.ok(clear.portal && clear.guardians === 1 && clear.player.hp > 0);
  await page.waitForFunction(() => !qa.controls.blocked);
  await page.evaluate(() => {
    const p = __explore.state().portal;
    __explore.teleport(p.x, p.z);
  });
  await page.keyboard.press('e');
  await page.waitForFunction(() => __explore.state().boss.state === 'victory');
  log('LIVE_RESULT', await page.evaluate(() => qa.text()));
}

async function main() {
  const errors = [],
    external = [],
    browser = await launchBrowser();
  try {
    if (!editor) fs.mkdirSync(output, { recursive: true });
    const context = await offlineContext(browser, { width: 1440, height: 1100 }, external);
    await context.addInitScript(() => {
      window.heard = [];
      const set = AudioParam.prototype.setValueAtTime;
      AudioParam.prototype.setValueAtTime = function (value, time) {
        if ([55, 220, 207, 196].includes(value)) window.heard.push(value);
        return set.call(this, value, time);
      };
    });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text());
    });
    page.on('response', (r) => {
      if (r.status() >= 400) errors.push(r.status() + ' ' + r.url());
    });
    if (editor) {
      await open(page);
      await page.evaluate(() => __explore.setTime(595));
      const state = await capture(page, 'intro');
      assert.ok(state.boss.no === 237 && state.fx.rings > 0);
      await page.evaluate(() => qa.engine.director.resume());
      await page.waitForFunction(() => __explore.state().boss.state === 'fight');
    } else if (live) await liveVictory(page);
    else {
      await timedVictory(page);
      await altarDefeat(page);
      // M09 checks the real server artifact, including its Tab handler and all five API responses.
    }
    log('RESULT', { errors, external });
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
