// Run with the local balance workbench and the existing test loadout server.
const assert = require('node:assert/strict');
const path = require('node:path');
const { launchBrowser, local, offlineContext } = require('./local-browser.cjs');

const workbench = new URL(process.argv[2] ?? 'http://127.0.0.1:8788');
const account = new URL(process.argv[3] ?? 'http://127.0.0.1:8790');
assert.ok(local(workbench.hostname) && local(account.hostname));

async function openChest(browser, url, seed, screenshot) {
  const external = [], errors = [];
  const context = await offlineContext(browser, { width: 1366, height: 768 }, external);
  try {
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    // Supply repeatable entropy to the ordinary game so the comparison never fails by chance.
    await page.addInitScript(value => {
      const next = crypto.getRandomValues.bind(crypto);
      crypto.getRandomValues = buffer => {
        if (buffer instanceof Uint32Array && buffer.length === 1) { buffer[0] = value; return buffer; }
        return next(buffer);
      };
    }, seed);
    await page.goto(url.href);
    await page.evaluate(async () => { window.engine = globalThis.cc?.director ? cc : await System.import('cc'); });
    await page.waitForFunction(() => engine.director.getScene()?.getComponentInChildren('InteractionUI')?.minimap?.ready,
      undefined, { timeout: 45000 });
    await page.evaluate(() => {
      window.sites = engine.director.getScene().getComponentInChildren('Interactables');
      const chest = sites.run.sites.find(site => site.kind === 'chest');
      sites.motor.teleport(chest.x + 2, chest.z);
    });
    await page.locator('#GameCanvas').focus();
    await page.keyboard.press('KeyE');
    await page.waitForFunction(() => sites.ui.overlay?.name === 'Quiz');
    if (screenshot) await page.locator('#GameCanvas').screenshot({ path: screenshot });
    const ids = [];
    for (let i = 0; i < 2; i++) {
      const question = await page.evaluate(() => sites.run.session.queue.current);
      ids.push(question.id);
      for (const choice of question.answer) await page.keyboard.press('Digit' + (choice + 1));
    }
    await page.waitForFunction(() => sites.ui.overlay?.name === 'Reward');
    await page.keyboard.press('Digit1');
    await page.waitForFunction(() => !sites.run.session && sites.run.bag.stacks.size > 0);
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    return ids;
  } finally { await context.close(); }
}

(async () => {
  const browser = await launchBrowser();
  try {
    const mock = new URL('/play/', workbench), server = new URL('/__mock/login', account);
    for (const [mode, url] of [['mock', mock], ['server', server]]) {
      const screenshot = mode === 'mock' ? path.resolve(__dirname, '../../docs/screens/M12_chest.png') : undefined;
      const first = await openChest(browser, url, 13579, screenshot);
      const second = await openChest(browser, url, 24680);
      assert.notDeepEqual(first, second);
      console.log(mode, JSON.stringify({ first, second, rewards: 2 }));
    }
    const baseline = await openChest(browser, new URL('/play/?balance=default', workbench), 13579);
    const draft = await openChest(browser, new URL('/play/?balance=draft', workbench), 24680);
    assert.deepEqual(draft, baseline);
    console.log('comparison', JSON.stringify({ baseline, draft, rewards: 2 }));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
