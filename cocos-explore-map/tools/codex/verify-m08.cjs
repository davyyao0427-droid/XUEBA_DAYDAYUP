// Exercises actual Cocos controls, audio nodes and locally hosted assets in Chromium.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { local, launchBrowser, offlineContext } = require('./local-browser.cjs');
const root = path.resolve(__dirname, '../..');
const url = new URL(process.argv[2] || 'http://127.0.0.1:8788/index.html');
assert.ok(local(url.hostname));
const editor = process.argv[3] === 'editor';
if (editor) url.searchParams.set('scene', JSON.parse(fs.readFileSync(path.join(root, 'assets/scenes/Explore.scene.meta'), 'utf8')).uuid);
const output = process.env.M08_SCREENS || path.join(root, 'docs/screens');
const loopAt = { menu: 70.18, ingame1: 79.93, ingame2: 48.38, ingame3: 47.84, ingame4: 65.43, boss: 8.96 };
const log = (label, value) => console.log(label, JSON.stringify(value));
const nearly = (x, y, tolerance = .001) => assert.ok(Math.abs(x - y) <= tolerance, x + ' vs ' + y);

async function attach(page) {
  await page.waitForFunction(() => window.__explore?.state, undefined, { timeout: 45000 });
  await page.evaluate(async () => {
    const cc = globalThis.cc?.director ? globalThis.cc : await System.import('cc');
    const b = cc.director.getScene().getComponentInChildren('EnemyController');
    const qa = window.qa = { ...b.game, cc, b, world: b.world, audio: b.game.audio };
    qa.text = () => qa.ui.node.getComponentsInChildren(cc.Label).filter(l => l.node.activeInHierarchy).map(l => l.string);
    qa.map = () => {
      const m = qa.ui.minimap, host = m.node;
      return {
        yaw: qa.camera.yaw, north: m.northUp,
        terrain: host.getChildByPath('MapAperture/MapTerrain').angle,
        arrow: host.getChildByPath('MapAperture/TrainerHeading').angle,
        icons: host.getChildByPath('MapAperture/SiteMarkers').getComponentsInChildren(cc.Sprite)
          .filter(s => s.node.activeInHierarchy && s.spriteFrame?.texture).length,
      };
    };
    // Isolate the HUD scenarios from environmental waves. Creature combat and rewards still use the run.
    qa.world.ambient = false;
  });
  await page.waitForFunction(() => qa.ui.minimap && qa.map().icons > 0);
  await page.locator('#GameCanvas').focus();
}
async function shot(page, name) {
  if (editor) return;
  await page.evaluate(() => new Promise(done => qa.cc.director.once(qa.cc.Director.EVENT_AFTER_DRAW, () => {
    qa.cc.director.pause(); done();
  })));
  try { await page.locator('#GameCanvas').screenshot({ path: path.join(output, 'M08_' + name + '.png') }); }
  finally { await page.evaluate(() => qa.cc.director.resume()); }
}
async function click(page, name, localX = 0) {
  const p = await page.evaluate(([name, localX]) => {
    const n = qa.ui.overlay?.getChildByName(name);
    if (!n?.activeInHierarchy) throw Error('Missing active button ' + name);
    const world = n.worldPosition.clone();
    world.x += localX * n.worldScale.x;
    const xy = qa.ui.node.getComponent(qa.cc.Canvas).cameraComponent.worldToScreen(world);
    const c = document.querySelector('#GameCanvas'), r = c.getBoundingClientRect();
    return { x: r.left + xy.x / c.width * r.width, y: r.bottom - xy.y / c.height * r.height };
  }, [name, localX]);
  await page.mouse.click(p.x, p.y);
}
const panel = (page, name) => page.waitForFunction(n => qa.ui.overlay?.name === n, name);
async function site(page, kind) {
  await page.evaluate(kind => {
    const p = qa.sites.run.sites.find(s => s.kind === kind && !s.used && (kind !== 'altar' || s.tier === 0));
    if (!p) throw Error('Missing ' + kind);
    const offset = kind === 'altar' ? 1 : 2;
    __explore.teleport(p.x + offset, p.z + .4);
    if (qa.sites.run.nearest(qa.motor.x, qa.motor.z)?.id !== p.id) __explore.teleport(p.x, p.z);
  }, kind);
  // Allow the ordinary follow camera to catch up after the test teleports between distant sites.
  await page.waitForFunction(() => Math.hypot(qa.camera.rig.target.x - qa.motor.x, qa.camera.rig.target.z - qa.motor.z) < .45);
}
async function quiz(page, kind) {
  await site(page, kind);
  await page.keyboard.press('e');
  await panel(page, 'Quiz');
  await shot(page, kind + '_quiz');
  for (let n = 0; n < 3; n++) {
    const answer = await page.evaluate(() => qa.sites.run.session?.queue?.current.answer);
    if (!answer) break;
    for (const i of answer) await page.keyboard.press(String(i + 1));
  }
  await panel(page, 'Reward');
  const offers = await page.evaluate(() => qa.sites.run.session.offers.map(o => o.name));
  assert.equal(new Set(offers).size, 3);
  await shot(page, kind === 'altar' ? 'blessing' : 'chest_reward');
  await click(page, 'Reward-0');
  await page.waitForFunction(() => !qa.controls.modal);
  return offers;
}
async function settings(page) {
  await page.keyboard.down('q');
  await page.waitForFunction(() => Math.abs(qa.camera.yaw) > 1.0);
  await page.keyboard.up('q');
  await page.waitForFunction(() => Math.abs(qa.map().terrain + qa.camera.yaw * 180 / Math.PI) < .1);
  const follow = await page.evaluate(() => qa.map());
  nearly(follow.arrow, 0);
  await shot(page, 'map_rotated');
  await page.keyboard.press('Escape');
  await panel(page, 'Pause');
  await shot(page, 'pause');
  const frozen = await page.evaluate(() => [__explore.state().time, qa.motor.x, qa.motor.z]);
  await click(page, 'Settings');
  await panel(page, 'Settings');
  for (const key of ['fov', 'master', 'music', 'sfx']) await click(page, 'Slider-' + key, key === 'music' ? -97 : 0);
  await click(page, 'Toggle-showMinimap');
  assert.equal(await page.evaluate(() => qa.ui.hud.minimapHost.active), false);
  await click(page, 'Toggle-showMinimap');
  await click(page, 'Toggle-mapNorthUp');
  await shot(page, 'settings');
  await page.keyboard.press('w');
  assert.deepEqual(await page.evaluate(() => [__explore.state().time, qa.motor.x, qa.motor.z]), frozen);
  const changed = await page.evaluate(() => ({
    ...qa.ui.settings, fovApplied: qa.camera.node.getComponent(qa.cc.Camera).fov, mix: qa.audio.snapshot().gains,
  }));
  assert.equal(changed.fov, 80);
  assert.equal(changed.fovApplied, 80);
  assert.equal(changed.music, 0);
  nearly(changed.mix.music, 0);
  nearly(changed.mix.master, .5);
  nearly(changed.mix.sfx, .5 * .55);
  const north = await page.evaluate(() => qa.map());
  nearly(north.terrain, 0);
  nearly(north.arrow, north.yaw * 180 / Math.PI, .1);
  assert.ok(north.north);
  // Restore audible music via the same settings control.
  await click(page, 'Slider-music');
  await click(page, 'Back');
  await panel(page, 'Pause');
  await click(page, 'Resume');
  await page.waitForFunction(() => !qa.controls.blocked);
  await shot(page, 'map_north');
  log('MAP', { follow, north });
  log('SETTINGS', changed);
}
async function field(page) {
  const initial = await page.evaluate(() => ({ audio: qa.audio.snapshot(), labels: qa.text() }));
  for (const word of ['青翠森林', '区域 1', '蓝色男孩', '雷', '蹭蹭发电', 'R']) assert.ok(initial.labels.includes(word), word);
  await page.keyboard.press('Shift');
  await page.waitForFunction(() => /^ingame[1-4]$/.test(qa.audio.snapshot().track));
  const audio = await page.evaluate(() => qa.audio.snapshot());
  nearly(audio.loopStart, loopAt[audio.track]);
  assert.ok(audio.loop && audio.loopEnd > audio.loopStart);
  assert.deepEqual(audio.volumes, { master: .8, music: .5, sfx: .7 });
  assert.deepEqual(audio.compressor, { threshold: -14, ratio: 4 });
  log('FIELD_MUSIC', { track: audio.track, loopStart: audio.loopStart, loopEnd: audio.loopEnd,
    volumes: audio.volumes, compressor: audio.compressor });
  await page.keyboard.press('r');
  await page.keyboard.press('Space');
  await page.waitForFunction(() => qa.motor.grounded && qa.audio.snapshot().sfxLog.some(e => e.name === 'land'));
  await site(page, 'rock');
  await page.keyboard.press('e');
  await site(page, 'berry');
  await page.keyboard.press('e');
  await site(page, 'chest');
  await page.evaluate(() => qa.bag.addXp(qa.bag.xpNext * .48));
  await page.waitForFunction(() => qa.text().includes('打开木宝箱'));
  if (editor) {
    await settings(page);
    await site(page, 'boss');
    await page.keyboard.press('e');
    await page.waitForFunction(() => qa.audio.snapshot().track === 'boss' && qa.text().includes('守护者 · 一般'));
    log('EDITOR', { music: await page.evaluate(() => qa.audio.snapshot().musicLog), map: await page.evaluate(() => qa.map()) });
    return;
  }
  const chest = await quiz(page, 'chest'), altar = await quiz(page, 'altar');
  await page.keyboard.press('b');
  await panel(page, 'Inventory');
  await shot(page, 'inventory');
  await click(page, 'CloseBag');
  await site(page, 'rock');
  await shot(page, 'hud');
  await settings(page);
  await page.evaluate(() => qa.bag.addXp(qa.bag.xpNext));
  await panel(page, 'LevelUp');
  await shot(page, 'level');
  await click(page, 'Upgrade-1');
  assert.equal(await page.evaluate(() => qa.b.weapon.level), 2);
  log('CHOICES', { chest, altar, skillLevel: 2 });
}
async function ending(page) {
  await page.evaluate(() => {
    // Advance the native accumulator and put one opponent in range of the real R input.
    qa.b.ultimate.step(95);
    __explore.teleport(0, 0);
    qa.ultEnemy = qa.world.spawn(237, qa.motor.x + 2, qa.motor.z);
    qa.ultHits = qa.ultEnemy?.hp;
  });
  await page.keyboard.press('r');
  await page.waitForFunction(() => qa.b.ultimate.active > 0 && qa.ultEnemy.hp < qa.ultHits);
  log('ULTIMATE', await page.evaluate(() => ({ charge: qa.b.ultimate.charge, remaining: qa.b.ultimate.active,
    hpBefore: qa.ultHits, hpAfter: qa.ultEnemy.hp })));
  await page.waitForFunction(() => qa.b.ultimate.active <= 0);
  await page.evaluate(() => {
    if (qa.sites.upgrade) qa.sites.option(0);
    // M07 established the full combat route. Here we cross the thresholds through EnemyWorld.hit
    // to photograph the M08 phase display and exercise the ordinary portal and music callbacks.
    qa.bag.protection = 40;
  });
  await site(page, 'boss');
  await page.keyboard.press('e');
  await page.waitForFunction(() => qa.audio.snapshot().track === 'boss' && qa.world.boss.state === 'fight');
  await page.evaluate(() => {
    const boss = qa.world.guardian;
    qa.world.hit(boss.id, boss.maxHp * .53, qa.motor, 0);
  });
  await page.waitForFunction(() => qa.world.boss.enraged && qa.text().includes('狂暴'));
  await page.waitForFunction(() => qa.world.boss.moveTime > 0 && qa.ui.hud.notices.opacity.opacity >= 250);
  await shot(page, 'boss');
  const bossAudio = await page.evaluate(() => qa.audio.snapshot());
  nearly(bossAudio.loopStart, 8.96);
  await page.evaluate(() => {
    const boss = qa.world.guardian;
    qa.world.hit(boss.id, boss.maxHp, qa.motor, 0);
    if (qa.sites.upgrade) qa.sites.option(0);
  });
  await page.waitForFunction(() => /^ingame/.test(qa.audio.snapshot().track) && qa.world.boss.state === 'portal');
  const fieldTrack = await page.evaluate(() => qa.audio.snapshot().track);
  assert.equal(fieldTrack, bossAudio.fieldTrack);
  await site(page, 'portal');
  await page.keyboard.press('e');
  await panel(page, 'Settlement');
  await page.waitForFunction(() => qa.audio.snapshot().track === 'menu');
  assert.ok(await page.evaluate(() => qa.text().includes('探索胜利')));
  await shot(page, 'victory');
  const won = await page.evaluate(() => ({ ...qa.audio.snapshot(), actualLoops: window.musicNodes, tones: window.tones }));
  assert.deepEqual(won.musicLog.map(e => e.to), [fieldTrack, 'boss', fieldTrack, 'menu']);
  assert.ok(won.musicLog.every((e, i) => e.fadeIn === .8 && e.fadeOut === (i === 0 ? 0 : .6)));
  assert.ok(won.actualLoops.some(n => Math.abs(n.loopStart - 8.96) < .001));
  assert.ok(won.tones > 0);
  assert.ok(won.actualLoops.every(n => n.loopEnd > n.loopStart));
  for (const k of ['jump', 'land', 'chest', 'heal', 'deny', 'levelUp', 'bossStart', 'victory'])
    assert.ok(won.sfxLog.some(e => e.name === k && e.voices > 0), 'missing ' + k);
  log('MUSIC', won.musicLog);
  log('SFX', [...new Set(won.sfxLog.map(e => e.name))]);
  log('WEB_AUDIO', { loops: won.actualLoops, oscillators: won.tones });
  await click(page, 'Restart');
  await page.waitForFunction(() => window.__explore?.state().boss.state === 'exploring');
  await attach(page);
  assert.equal(await page.evaluate(() => qa.ui.settings.fov), 80);
  assert.equal(await page.evaluate(() => qa.ui.minimap.northUp), true);
  await page.keyboard.press('Shift');
  await page.waitForFunction(() => /^ingame/.test(qa.audio.snapshot().track));
  await page.evaluate(() => {
    const e = qa.world.spawn(237, qa.motor.x + 1, qa.motor.z);
    qa.b.hurt(e, qa.bag.maxHp * 4, 'contact');
  });
  await panel(page, 'Settlement');
  assert.ok(await page.evaluate(() => qa.text().includes('探索失败')));
  await shot(page, 'defeat');
  await page.waitForFunction(() => qa.audio.snapshot().track === 'menu');
  assert.ok(await page.evaluate(() => qa.audio.snapshot().sfxLog.some(e => e.name === 'defeat' && e.voices > 0)));
  log('DEFEAT', await page.evaluate(() => qa.audio.snapshot().sfxLog.map(e => e.name)));
  // Check the other randomly selectable tracks and their decoded durations through the production bus.
  for (const [name, loopStart] of Object.entries(loopAt)) {
    await page.evaluate(name => { qa.audio.playTrack(name); }, name);
    await page.waitForFunction(name => qa.audio.snapshot().track === name, name);
    const loop = await page.evaluate(() => { const s = qa.audio.snapshot(); return [s.loopStart, s.loopEnd]; });
    nearly(loop[0], loopStart); assert.ok(loop[1] > loop[0]);
    log('TRACK', { name, loopStart: loop[0], loopEnd: loop[1] });
  }
}
async function combatFeedback(page) {
  await click(page, 'Restart');
  await page.waitForFunction(() => window.__explore?.state().boss.state === 'exploring');
  await attach(page);
  await page.evaluate(() => {
    const { x, z } = qa.motor;
    const enemies = [0, .6, 1.2].map(spacing => qa.world.spawn(237, x + 6, z + spacing));
    for (const e of enemies) qa.world.hit(e.id, e.hp - 1, qa.motor, 0);
    // Start one ordinary incoming hit, then finish three weakened enemies with a real charged R.
    qa.b.hurt(enemies[0], 32, 'projectile');
    qa.b.ultimate.step(95);
  });
  await page.keyboard.press('r');
  await page.waitForFunction(() => qa.ui.hud.streakCount >= 3 && qa.text().includes('×3'));
  const state = await page.evaluate(() => ({
    kills: qa.b.kills, streak: qa.ui.hud.streakCount, hp: qa.bag.hp, maxHp: qa.bag.maxHp,
    lag: qa.ui.hud.feedback.hpLag, charge: qa.b.ultimate.charge,
  }));
  assert.equal(state.streak, 3);
  assert.ok(state.hp < state.maxHp && state.lag > state.hp / state.maxHp);
  assert.equal(state.charge, 0);
  await shot(page, 'combat');
  log('FEEDBACK', state);
}
async function main() {
  const browser = await launchBrowser(), errors = [], external = [];
  try {
    if (!editor) fs.mkdirSync(output, { recursive: true });
    const context = await offlineContext(browser, { width: 1440, height: 1100 }, external);
    await context.addInitScript(() => {
      window.musicNodes = []; window.tones = 0;
      const bufferStart = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) {
        if (this.loop) window.musicNodes.push({ loopStart: this.loopStart, loopEnd: this.loopEnd });
        return bufferStart.apply(this, args);
      };
      const toneStart = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function (...args) {
        window.tones++; return toneStart.apply(this, args);
      };
    });
    const page = await context.newPage();
    page.on('pageerror', e => { errors.push(e.message); console.error(e); });
    page.on('console', m => {
      if (['error', 'warning'].includes(m.type())) { errors.push(m.text()); console.error(m.text()); }
    });
    page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()); });
    await page.goto(url.href);
    await attach(page);
    await field(page);
    if (!editor) {
      await ending(page);
      await combatFeedback(page);
    }
    log('RESULT', { errors, external });
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
  } finally { await browser.close(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
