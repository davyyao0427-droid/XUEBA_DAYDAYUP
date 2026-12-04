// Chromium device emulation. All gameplay actions enter through the browser's input APIs.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import browserTools from './local-browser.cjs';
import { prepareScene, gestures, chest } from './touch-journey.mjs';

const mock = new URL(process.argv[2] || 'http://127.0.0.1:8788/play/');
const server = new URL(process.argv[3] || 'http://127.0.0.1:8790/__mock/login');
assert.ok([mock, server].every(url => browserTools.local(url.hostname)), '需要本机游戏入口');
const image = fileURLToPath(new URL('../../docs/screens/M15_phone.png', import.meta.url));
async function game(browser, name, mode, url, viewport, touch) {
  const external = [], errors = [], loadout = [];
  const context = await browserTools.offlineContext(browser, viewport, external,
    { isMobile: touch, hasTouch: touch, deviceScaleFactor: touch ? 2 : 1 });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('response', res => { if (new URL(res.url()).pathname === '/api/explore/loadout') loadout.push(res.status()); });
    const cdp = await context.newCDPSession(page);
    if (touch) await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await page.goto(url.href);
    const entry = await prepareScene(page);
    assert.equal(entry.mode, mode);
    assert.equal(entry.debug, mode === 'mock');
    assert.equal(await page.locator('#forest-touch').count(), 1, '触摸设备场景已就绪，森林触屏控制层不存在');
    assert.equal(await page.locator('#forest-touch').isVisible(), touch);
    let actions;
    if (touch) {
      assert.ok(entry.points >= 2);
      actions = await gestures(page, cdp);
    }
    const reward = await chest(page, touch, name === 'phone' ? image : null, viewport.height > viewport.width);
    assert.deepEqual(loadout, mode === 'server' ? [200] : []);
    assert.deepEqual(external, []);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ device: name, viewport, mode, ...actions, ...reward, loadout,
      externalRequests: external.length, pageErrors: errors.length }));
  } finally { await context.close(); }
}

const browser = await browserTools.launchBrowser();
try {
  await game(browser, 'phone', 'mock', mock, { width: 844, height: 390 }, true);
  await game(browser, 'tablet', 'server', server, { width: 1024, height: 768 }, true);
  await game(browser, 'phone-portrait', 'mock', mock, { width: 390, height: 844 }, true);
  await game(browser, 'desktop', 'mock', mock, { width: 1366, height: 768 }, false);
} finally { await browser.close(); }
