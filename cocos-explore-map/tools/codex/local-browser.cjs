// Local Creator acceptance helpers. Only loopback traffic may leave a test page.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(path.resolve(__dirname, '../..', require('./inputs.json').playwright.path));
const local = (host) => ['127.0.0.1', 'localhost', '[::1]'].includes(host);

function browserPath() {
  if (process.env.EXPLORE_CHROMIUM) return process.env.EXPLORE_CHROMIUM;
  const expected = chromium.executablePath();
  if (fs.existsSync(expected)) return expected;
  const part = expected.split(path.sep).find((p) => /^chromium-\d+$/.test(p));
  if (part) {
    const cache = expected.slice(0, expected.indexOf(part));
    if (fs.existsSync(cache))
      for (const version of fs
        .readdirSync(cache)
        .filter((n) => /^chromium-\d+$/.test(n))
        .sort()
        .reverse()) {
        const installed = expected.replace(part, version);
        if (fs.existsSync(installed)) return installed;
      }
  }
  throw Error('请将 EXPLORE_CHROMIUM 指向本机 Chromium 可执行文件');
}

async function launchBrowser() {
  return chromium.launch({
    headless: true,
    executablePath: browserPath(),
    args: [
      '--use-angle=metal',
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
    ],
  });
}

async function offlineContext(browser, viewport, external, { hasTouch = false, isMobile = false, deviceScaleFactor = 1 } = {}) {
  const context = await browser.newContext({ viewport, hasTouch, isMobile, deviceScaleFactor, serviceWorkers: 'block' });
  await context.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (local(u.hostname) || ['blob:', 'data:'].includes(u.protocol)) return route.continue();
    external.push(u.origin);
    return route.abort();
  });
  await context.routeWebSocket('**/*', (ws) => {
    const u = new URL(ws.url());
    if (local(u.hostname)) return ws.connectToServer();
    external.push(u.origin);
    ws.close();
  });
  return context;
}

// Creator's build template installs its import map asynchronously. Wait for the game
// bundle before importing cc so the probe observes the same engine as the scene.
async function openBuiltScene(page, url) {
  await page.goto(url.href);
  await page.waitForFunction(() => performance.getEntriesByType('resource').some(entry =>
    new URL(entry.name).pathname.endsWith('/assets/main/index.js')), null, { polling: 100, timeout: 30000 });
  await page.evaluate(async () => { window.engine = await System.import('cc'); });
}

module.exports = { local, launchBrowser, offlineContext, openBuiltScene };
