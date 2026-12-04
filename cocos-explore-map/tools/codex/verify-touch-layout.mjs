import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import browserTools from './local-browser.cjs';

import { prepareScene, releaseScene, verifyTouchLayout } from './touch-journey.mjs';
export { verifyTouchLayout };

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const url = new URL(process.argv[2] ?? 'http://127.0.0.1:8790/__mock/login');
  assert.ok(browserTools.local(url.hostname));
  const browser = await browserTools.launchBrowser();
  try {
    for (const [width, height] of [[1557, 973], [1024, 768], [844, 390], [390, 844], [568, 320]]) {
      const external = [], context = await browserTools.offlineContext(browser, { width, height }, external,
        { isMobile: true, hasTouch: true, deviceScaleFactor: 1.5 });
      try {
        const page = await context.newPage();
        await page.goto(url.href);
        await prepareScene(page);
        console.log(JSON.stringify(await verifyTouchLayout(page)));
        await releaseScene(page);
        assert.deepEqual(external, []);
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
}
