// Offline acceptance against shipped entry pages and the running Creator preview.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { local, launchBrowser, offlineContext } = require('./local-browser.cjs');
const root = path.resolve(__dirname, '../..');
const output = path.join(root, 'docs/screens');
const roster = require('../../assets/bundles/companions/catalog.json').companions;
const map = require('../../assets/resources/maps/forest_1234_third.json');
const action = process.argv[2] ?? 'loadout';
const mock = new URL(process.argv[3] ?? (action === 'editor' ? 'http://127.0.0.1:7456/' : 'http://127.0.0.1:8789/index.html'));
const server = new URL(process.argv[4] ?? 'http://127.0.0.1:8790/');
assert.ok(local(mock.hostname) && local(server.hostname));
const log = (label, data) => console.log(label, JSON.stringify(data));
const imagePath = name => path.join(output, 'M09_' + name + '.png');
const normal = { trainer: 'blue', skin: 'classic', companion: 174 };
const supplied = { trainer: 'purple', skin: 'knight', companion: 187 };

async function openGame(page, url) {
  await page.goto(url.href);
  await page.evaluate(async () => { window.engine = globalThis.cc?.director ? cc : await System.import('cc'); });
  await page.waitForFunction(() => engine.director.getScene()?.getComponentInChildren('InteractionUI')?.minimap?.ready,
    undefined, { timeout: 45000 });
  await page.evaluate(() => {
    const scene = engine.director.getScene();
    const battle = scene.getComponentInChildren('EnemyController'), g = battle.game;
    window.qa = { ...g, battle, world: battle.world };
    qa.text = () => qa.ui.node.getComponentsInChildren(engine.Label).filter(l => l.node.activeInHierarchy).map(l => l.string);
    qa.checkArt = ({ trainer, skin, companion }) => {
      const trainers = engine.assetManager.getBundle('trainers'), pets = engine.assetManager.getBundle('companions');
      const c = trainers.get(skin + '/manifest').json.characters.find(c => c.id === 'trainer_' + trainer);
      const texture = file => trainers.get(skin + '/' + file.replace(/\.png$/, '/texture'), engine.Texture2D);
      const art = pets.get(companion + '/all_128/texture', engine.Texture2D);
      const anim = pets.get(companion + '/animations', engine.JsonAsset);
      const skill = battle.weapon.skill, vitals = qa.ui.hud.vitals;
      const icon = engine.resources.get('config/attributes', engine.JsonAsset).json.attributes.find(i => i.name === skill.element);
      const inst = qa.companion.node.getComponent('ActorBillboard');
      if (!art?.getGFXTexture() || !anim?.json.directions.S.clips.attack.frames.length
        || !texture(c.atlas)?.getGFXTexture() || !texture(c.portrait)?.getGFXTexture()
        || inst.material.getProperty('atlasMap') !== art || qa.fx.ghosts.texture !== art
        || qa.trainer.material.getProperty('atlasMap') !== texture(c.atlas) || vitals.portrait.spriteFrame.texture !== texture(c.portrait)
        || vitals.type.spriteFrame.texture !== engine.resources.get(icon.icon.replace(/\.png$/, '/texture'), engine.Texture2D)
        || skill.no !== companion || !qa.text().includes(c.label) || !qa.text().includes(skill.skillName))
        throw Error('角色、头像、属性或技能绑定不一致 ' + JSON.stringify({ trainer, skin, companion }));
      return { trainer: c.label, skin, no: skill.no, skill: skill.skillName };
    };
  });
  await page.locator('#GameCanvas').focus();
}

async function locomotion(page) {
  // Use the same two identifiable obstacles as the M04 collision acceptance.
  const obstacle = (kind, x) => map.colliders.find(c => map.props[c.propIndex]?.kind === kind && Math.abs(c.x - x) < .02);
  const logProp = obstacle('log', 60.302), tree = obstacle('tree0', 22.342);
  const place = async (x, z, yaw = 0) => {
    await page.evaluate(([x, z, yaw]) => { __explore.teleport(x, z); qa.camera.rig.yaw = yaw; }, [x, z, yaw]);
    await page.waitForFunction(() => Math.hypot(qa.camera.rig.target.x - qa.motor.x, qa.camera.rig.target.z - qa.motor.z) < .3);
  };
  await page.evaluate(() => { qa.world.ambient = false; });
  await place(-5, -2);
  await page.keyboard.down('Shift');
  await page.keyboard.down('ArrowRight');
  await page.waitForFunction(() => qa.motor.speed > 9.5 && qa.companion.brain.speed > 4 && qa.motor.x > -2);
  const run = await page.evaluate(() => [qa.motor.speed, qa.companion.brain.speed]);
  await page.locator('#GameCanvas').screenshot({ path: imagePath('run_follow') });
  await page.keyboard.up('ArrowRight'); await page.keyboard.up('Shift');
  await page.waitForFunction(() => qa.companion.brain.mode === 'idle');
  const distance = await page.evaluate(() => Math.hypot(qa.motor.x - qa.companion.brain.x, qa.motor.z - qa.companion.brain.z));
  assert.ok(distance >= .4 && distance <= 3);

  await place(logProp.x - logProp.r - .85, logProp.z);
  await page.keyboard.down('KeyD');
  await page.waitForFunction(() => qa.motor.speed < .01 && qa.motor.fx > .99);
  await page.evaluate(c => {
    const draw = () => {
      if (qa.motor.grounded || qa.motor.y <= c.h || Math.abs(qa.motor.x - c.x) >= .36) return;
      engine.director.off(engine.Director.EVENT_AFTER_DRAW, draw);
      qa.jump = { x: qa.motor.x, foot: qa.motor.y, top: c.h };
      engine.director.pause();
    };
    engine.director.on(engine.Director.EVENT_AFTER_DRAW, draw);
  }, logProp);
  await page.keyboard.down('Shift'); await page.keyboard.press('Space');
  await page.waitForFunction(() => qa.jump, undefined, { timeout: 5000 });
  await page.locator('#GameCanvas').screenshot({ path: imagePath('jump_log') });
  await page.evaluate(() => engine.director.resume());
  await page.waitForFunction(c => qa.motor.x > c.x + c.r + .5 && qa.motor.grounded, logProp);
  await page.keyboard.up('KeyD'); await page.keyboard.up('Shift');

  await place(tree.x - 2.12, tree.z + 2.12);
  await page.keyboard.down('ArrowUp'); await page.keyboard.down('ArrowRight');
  await page.waitForFunction(c => qa.motor.speed < .02 && Math.hypot(qa.motor.x - c.x, qa.motor.z - c.z) < c.r + .51, tree);
  const before = await page.evaluate(() => [qa.motor.x, qa.motor.z, qa.motor.y]);
  await page.keyboard.press('Space');
  await page.waitForFunction(y => qa.motor.y > y + 1.25 && qa.motor.speed < .01, before[2]);
  await page.locator('#GameCanvas').screenshot({ path: imagePath('tree') });
  await page.waitForFunction(() => qa.motor.grounded);
  const after = await page.evaluate(() => [qa.motor.x, qa.motor.z]);
  await page.keyboard.up('ArrowUp'); await page.keyboard.up('ArrowRight');
  assert.ok(Math.hypot(after[0] - before[0], after[1] - before[1]) < .02);
  log('MOVEMENT', { run, distance, jump: await page.evaluate(() => qa.jump), treeBefore: before, treeAfter: after });
}

async function mockCases(page) {
  const url = new URL(mock);
  if (action === 'editor') url.searchParams.set('scene', JSON.parse(fs.readFileSync(path.join(root, 'assets/scenes/Explore.scene.meta'))).uuid);
  await openGame(page, url);
  assert.deepEqual(await page.evaluate(() => __explore.state().loadout), normal);
  await page.evaluate(expected => qa.checkArt(expected), normal);
  if (action !== 'editor') await locomotion(page);
  url.searchParams.set('trainer', 'orange'); url.searchParams.set('knight', '1'); url.searchParams.set('sprite', '129');
  await openGame(page, url);
  log('MOCK_QUERY', await page.evaluate(() => qa.checkArt({ trainer: 'orange', skin: 'knight', companion: 129 })));
  await page.keyboard.press('Tab');
  const panel = page.getByRole('dialog', { name: '测试面板' });
  await panel.waitFor();
  const time = await page.evaluate(() => __explore.state().time);
  assert.equal(await panel.getByLabel('伙伴精灵').locator('option').count(), 96);
  await panel.getByLabel('训练家').selectOption('green');
  await panel.getByLabel('已获得骑士装').uncheck();
  await panel.getByRole('button', { name: '上一只' }).click();
  assert.equal(await panel.getByLabel('伙伴精灵').inputValue(), String(roster.at(-1).no));
  await panel.getByRole('button', { name: '下一只' }).click();
  assert.equal(await panel.getByLabel('伙伴精灵').inputValue(), '129');
  await panel.getByLabel('伙伴精灵').selectOption('187');
  if (action !== 'editor') await page.screenshot({ path: imagePath('loadout_panel') });
  assert.equal(await page.evaluate(() => __explore.state().time), time);
  await panel.getByRole('button', { name: '应用选择' }).click();
  await panel.waitFor({ state: 'hidden' });
  log('PANEL', await page.evaluate(() => qa.checkArt({ trainer: 'green', skin: 'classic', companion: 187 })));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => qa.text().some(s => s.includes('浪纹獭')) && qa.ui.overlay?.name === 'Pause');
  await page.keyboard.press('Escape');
  if (action === 'editor') return;
  await page.evaluate(() => { qa.world.ambient = false; });
  const matrix = await page.evaluate(async numbers => {
    const checked = [];
    for (const [index, companion] of numbers.entries()) {
      const trainer = ['blue', 'orange', 'green', 'purple'][index % 4];
      const knight = index % 8 >= 4;
      if (!await __explore.loadout({ trainer, knight, sprite: companion })) throw Error('选择未生效 ' + companion);
      await new Promise(done => engine.director.once(engine.Director.EVENT_AFTER_DRAW, done));
      const art = qa.checkArt({ trainer, skin: knight ? 'knight' : 'classic', companion });
      checked.push([trainer, art.skin, art.no]);
    }
    return { companions: checked.map(row => row[2]), outfits: [...new Set(checked.map(row => row.slice(0, 2).join('/')))] };
  }, roster.map(c => c.no));
  assert.deepEqual(matrix.companions, roster.map(c => c.no)); assert.equal(matrix.outfits.length, 8);
  log('ROSTER', matrix);
  const concurrency = await page.evaluate(async () => {
    const applied = await Promise.all([__explore.loadout({ sprite: 129 }), __explore.loadout({ sprite: 174 })]);
    const { x, z } = qa.motor;
    await __explore.press('KeyD', 200);
    return { applied, no: qa.battle.weapon.skill.no, moved: Math.hypot(qa.motor.x - x, qa.motor.z - z),
      spawned: __explore.spawn('wild') };
  });
  assert.deepEqual(concurrency.applied, [false, true]); assert.equal(concurrency.no, 174);
  assert.ok(concurrency.moved > 0 && concurrency.spawned); log('MOCK_TOOLS', concurrency);
}

async function serverCases(page) {
  const warnings = [];
  page.on('console', msg => { if (msg.type() === 'warning') warnings.push(msg.text()); });
  for (const [scenario, code, reason] of [
    ['no-cookie', 401, 'HTTP 401'], ['normal', 200, ''], ['401', 401, 'HTTP 401'], ['500', 500, 'HTTP 500'],
    ['bad', 200, '选择数据格式错误'], ['unknown', 200, '精灵编号不在本地目录中'],
  ]) {
    const url = new URL(scenario === 'normal' ? '/__mock/login' : '/', server);
    if (!['no-cookie', 'normal'].includes(scenario)) url.searchParams.set('scenario', scenario);
    // These mock switches must have no effect even when someone bookmarks them on the real page.
    url.searchParams.set('trainer', 'green'); url.searchParams.set('sprite', '129'); url.searchParams.set('mode', 'mock');
    warnings.length = 0;
    const [response] = await Promise.all([
      page.waitForResponse(r => new URL(r.url()).pathname === '/api/explore/loadout'), openGame(page, url),
    ]);
    assert.equal(response.status(), code);
    const headers = await response.request().allHeaders();
    assert.equal(!!headers.cookie?.split(';').some(c => c.trim() === 'ps_session=explore-local'), scenario !== 'no-cookie');
    const expected = reason ? normal : supplied;
    const identity = await page.evaluate(expected => qa.checkArt(expected), expected);
    const notice = await page.evaluate(() => qa.text().find(t => t.includes('默认搭档')) ?? '');
    if (reason) {
      assert.ok(notice.includes(reason), notice);
      assert.deepEqual(warnings, [notice]);
    } else { assert.equal(notice, ''); assert.deepEqual(warnings, []); }
    assert.equal(await page.evaluate(() => '__explore' in window), false);
    await page.keyboard.press('Tab');
    assert.equal(await page.getByRole('dialog', { name: '测试面板' }).count(), 0);
    assert.equal(await page.evaluate(() => qa.controls.modal), false);
    if (scenario === 'normal' || scenario === 'unknown') await page.locator('#GameCanvas').screenshot({ path: imagePath('server_' + scenario) });
    log('SERVER', { scenario, code, identity, notice, warnings: [...warnings], debug: false });
  }
  // A host can also truncate a successful JSON response or leave a request pending.
  for (const [fault, reason] of [['truncated', '无效 JSON'], ['timeout', '暂时无法连接']]) {
    warnings.length = 0;
    let held;
    const endpoint = '**/api/explore/loadout';
    await page.route(endpoint, route => {
      if (fault === 'truncated') return route.fulfill({ contentType: 'application/json', body: '{' });
      held = route;
    });
    try {
      await openGame(page, server);
      await page.evaluate(expected => qa.checkArt(expected), normal);
      const notice = await page.evaluate(() => qa.text().find(t => t.includes('默认搭档')) ?? '');
      assert.ok(notice.includes(reason), notice);
      assert.deepEqual(warnings, [notice]);
      log('TRANSPORT', { fault, notice });
    } finally {
      if (held) await held.abort().catch(() => {});
      await page.unroute(endpoint);
    }
  }
}

async function browserChecks() {
  const browser = await launchBrowser(), errors = [], external = [];
  try {
    const context = await offlineContext(browser, { width: 1280, height: 960 }, external);
    const page = await context.newPage();
    const apiCalls = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => { if (new URL(r.url()).pathname === '/api/explore/loadout') apiCalls.push(r.url()); });
    page.on('response', r => {
      if (r.status() >= 400 && !r.url().endsWith('/api/explore/loadout')) errors.push(r.status() + ' ' + r.url());
    });
    page.on('console', m => {
      if (m.type() === 'error' && !m.location().url.endsWith('/api/explore/loadout')) errors.push(m.text());
      if (m.type() === 'warning' && !m.text().includes('已使用默认搭档')) errors.push(m.text());
    });
    await mockCases(page);
    assert.deepEqual(apiCalls, []);
    if (action !== 'editor') {
      await serverCases(page);
      assert.equal(apiCalls.length, 8);
    }
    log('RESULT', { errors, external, loadoutRequests: apiCalls.length });
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
  } finally { await browser.close(); }
}

// Run each existing scenario against the final mock build and retain fresh M09 evidence.
function gameplay() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'forest-m09-'));
  const runs = [
    ['05', '', { chest_open: 'chest', altar_quiz: 'altar', rock: 'rock' }],
    ['06', 'web', { spawn: 'wild', electric: 'cast' }],
    ['07', 'web', { intro: 'boss_intro', phase2: 'boss_phase2', phase3: 'boss_phase3', portal: 'portal', victory: 'victory' }],
    ['07', 'live', {}],
    ['08', 'web', { hud: 'hud', pause: 'pause', boss: 'boss_music' }],
    ['06', 'perf', {}],
  ];
  try {
    for (const [ms, mode, pictures] of runs) {
      const args = [path.join(__dirname, 'verify-m' + ms + '.cjs'), mock.href];
      if (mode) args.push(mode);
      const result = spawnSync(process.execPath, args, { stdio: 'inherit', env: { ...process.env, ['M' + ms + '_SCREENS']: temp } });
      if (result.status !== 0) throw Error('M' + ms + ' ' + mode + ' 验证失败');
      for (const [source, name] of Object.entries(pictures)) fs.copyFileSync(path.join(temp, 'M' + ms + '_' + source + '.png'), imagePath(name));
    }
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}

fs.mkdirSync(output, { recursive: true });
if (action === 'gameplay') gameplay();
else if (action === 'editor' || action === 'loadout') browserChecks().catch(e => { console.error(e); process.exitCode = 1; });
else throw Error('使用 loadout、gameplay 或 editor');
