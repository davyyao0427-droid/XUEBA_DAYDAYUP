// Verify the configuration read by a real Cocos scene in each shipped build.
// Usage: node tools/balance/verify-bundles.cjs [build-directory] [expected-max-hp] [expected-minimum-wall-lift]
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { createReadStream, existsSync } = require('node:fs');
const { stat } = require('node:fs/promises');
const path = require('node:path');
const { launchBrowser, offlineContext } = require('../codex/local-browser.cjs');

const builds = path.resolve(process.argv[2] || path.join(__dirname, '../../build'));
const expected = Number(process.argv[3] ?? 100);
const expectedLift = Number(process.argv[4] ?? 18);
const mime = { '.js':'text/javascript', '.json':'application/json', '.png':'image/png', '.css':'text/css',
  '.ogg':'audio/ogg', '.jpg':'image/jpeg', '.html':'text/html', '.wasm':'application/wasm' };

async function verify(mode, browser) {
  const files = path.join(builds, 'explore-' + mode);
  assert.ok(existsSync(path.join(files, 'index.html')), files);
  const balanceCalls = [], external = [], errors = [];
  let choices = 0;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost'), route = url.pathname;
    if (route.startsWith('/api/balance/')) { balanceCalls.push(route); return res.writeHead(404).end(); }
    if (route === '/api/explore/loadout') {
      choices++;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({version:1, trainer:{id:'purple',ownedSkins:['classic']},companion:{no:187}}));
    }
    // Mount the release at /play/ as well, to exercise hostile-looking mock query flags on the actual entry.
    const rel = route.startsWith('/play/') ? route.slice(6) : route.slice(1);
    const file = path.resolve(files, rel || 'index.html');
    if (!file.startsWith(files + path.sep)) return res.writeHead(404).end();
    try {
      if (!(await stat(file)).isFile()) return res.writeHead(404).end();
      res.setHeader('Content-Type', mime[path.extname(file)] ?? 'application/octet-stream');
      createReadStream(file).on('error', () => res.destroy()).pipe(res);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const context = await offlineContext(browser, {width: 1440, height: 900}, external);
  try {
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', msg => { if (msg.text().includes('森林启动失败')) errors.push(msg.text()); });
    const address = server.address(), url = 'http://127.0.0.1:' + address.port +
      (mode === 'server' ? '/play/?balance=draft&sprite=129&mode=mock' : '/index.html?balance=draft');
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction(() => (!!globalThis.cc?.director || !!globalThis.System?.import), undefined, {timeout: 45000});
    await page.evaluate(async () => { window.engine = globalThis.cc?.director ? cc : await System.import('cc'); });
    await page.waitForFunction(() => engine.director.getScene()?.getComponentInChildren('InteractionUI')?.minimap?.ready ||
      document.querySelector('[role=alert]'), undefined, {timeout: 45000});
    const state = await page.evaluate(() => {
      const error = document.querySelector('[role=alert]');
      if (error) throw new Error(error.textContent);
      const b = engine.director.getScene().getComponentInChildren('EnemyController');
      const bundle = engine.resources.get('config/balance', engine.JsonAsset).json;
      return { bundled: bundle.values['REWARDS.hp'] ?? 100, actualHP: b.game.sites.run.bag.maxHp,
        minimumWallLift: b.game.map.crop.wall.minLift, companion: b.weapon.skill.no, debug: !!window.__explore };
    });
    assert.equal(state.bundled, expected);
    assert.equal(state.actualHP, expected);
    assert.equal(state.minimumWallLift, expectedLift);
    assert.equal(state.debug, mode === 'mock');
    assert.equal(state.companion, mode === 'mock' ? 174 : 187);
    assert.equal(choices, mode === 'mock' ? 0 : 1);
    assert.deepEqual(balanceCalls, []); assert.deepEqual(external, []); assert.deepEqual(errors, []);
    console.log(JSON.stringify({ mode, ...state, choices, workbenchRequests: balanceCalls.length, external: external.length }));
  } finally {
    await context.close();
    await new Promise(done => server.close(done));
  }
}

(async () => {
  const browser = await launchBrowser();
  try { await verify('mock', browser); await verify('server', browser); }
  finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
