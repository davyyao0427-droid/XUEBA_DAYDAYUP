// Exercise the rendered plaza controls through real touch events on a loopback Web build.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { local, launchBrowser, offlineContext, openBuiltScene } = require('./local-browser.cjs');

const cases = [
  ['unavailable', null, '广场暂时进不去', [['重试', 'retry'], ['直接开始游戏', 'startForest']]],
  ['disconnected', null, '广场连接断开了', [['重试', 'retry'], ['直接开始游戏', 'startForest']]],
  ['replaced', null, '你的账号在别处进入了广场', [['知道了', 'return']]],
  ['idle', null, '你休息太久了', [['回到广场', 'reenter'], ['返回', 'return']]],
  ['timeUp', null, '今天的游戏时间用完啦', [['知道了', 'return']]],
  ['outOfWindow', null, '现在不在允许的时段', [['知道了', 'return']]],
  ['draining', null, '正在换一个广场', []],
  ['matchDenied', 'STRICT_DAY', '今天是严肃学日', [['知道了', 'dismiss']]],
  ['matchDenied', 'OUT_OF_WINDOW', '现在不在允许的时段', [['知道了', 'dismiss']]],
  ['matchDenied', 'FUN_TIME_USED_UP', '今日趣味练时长已用完', [['知道了', 'dismiss']]],
  ['matchDenied', 'STUDY_FIRST', '请先完成今日学习计划', [['知道了', 'dismiss']]],
];

async function run(browser, url, viewport, full) {
  const external = [], actions = [], pageErrors = [];
  const context = await offlineContext(browser, viewport, external, { hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    await page.bringToFront();
    // Headless Chromium has no physical camera cutout. Supply the same CSS custom properties
    // Creator's web screen adapter uses to obtain physical insets on a notched display.
    const insets = { left: 28, top: 6, right: 14, bottom: 10 };
    await page.addInitScript(edges => {
      document.addEventListener('DOMContentLoaded', () => {
        for (const [side, value] of Object.entries(edges)) document.documentElement.style.setProperty('--safe-' + side, value + 'px');
      });
    }, insets);
    page.on('console', message => {
      if (message.type() === 'error' && pageErrors.length < 8) pageErrors.push(message.text().slice(0, 400));
      const action = message.text().match(/\[plaza\] (\w+)$/);
      if (action) actions.push(action[1]);
    });
    page.on('pageerror', error => { pageErrors.push(error.message); });
    await openBuiltScene(page, url);
    await page.waitForFunction(() => {
      const engine = window.engine;
      const ui = engine.director.getScene()?.getComponentInChildren('PlazaUI');
      const safe = ui?.node.getChildByName('PlazaSafeArea');
      const count = safe?.getChildByName('Occupancy')?.getComponentInChildren(engine.Label)?.string;
      if (count !== '9 / 20') return false;
      window.plazaUiQA = {
        ui, safe,
        labels: node => node.getComponentsInChildren(engine.Label).filter(l => l.node.activeInHierarchy).map(l => l.string),
        bounds: path => {
          const n = safe.getChildByPath(path), box = n.getComponent(engine.UITransform).getBoundingBoxToWorld();
          const lo = ui.camera.worldToScreen(new engine.Vec3(box.xMin, box.yMin, 0));
          const hi = ui.camera.worldToScreen(new engine.Vec3(box.xMax, box.yMax, 0));
          const canvas = document.getElementById('GameCanvas').getBoundingClientRect(), pixels = engine.screen.windowSize;
          return {
            left: canvas.left + lo.x * canvas.width / pixels.width, right: canvas.left + hi.x * canvas.width / pixels.width,
            top: canvas.bottom - hi.y * canvas.height / pixels.height, bottom: canvas.bottom - lo.y * canvas.height / pixels.height,
          };
        },
      };
      return true;
    }, null, { polling: 100, timeout: 30000 }).catch(error => {
      throw new Error('Plaza HUD failed to show 9 / 20: ' + pageErrors.join(' | '), { cause: error });
    });
    async function drawn(stage) {
      await page.evaluate(() => {
        const engine = window.engine;
        window.plazaUiQA.drew = false;
        engine.director.once(engine.Director.EVENT_AFTER_DRAW, () => { window.plazaUiQA.drew = true; });
      });
      await page.waitForFunction(() => window.plazaUiQA.drew, null, { polling: 50, timeout: 8000 }).catch(error => {
        throw new Error('No rendered frame at ' + stage + ': ' + pageErrors.join(' | '), { cause: error });
      });
    }
    await drawn('HUD');
    const hud = await page.evaluate(() => {
      const { ui, safe, bounds, labels } = window.plazaUiQA;
      const reconnect = safe.getChildByName('Reconnecting');
      const initiallyHidden = !reconnect.activeInHierarchy;
      ui.setReconnecting(true);
      const status = labels(reconnect);
      ui.setReconnecting(false);
      return { initiallyHidden, status, hiddenAgain: !reconnect.activeInHierarchy,
        count: labels(safe.getChildByName('Occupancy')), back: bounds('Return'), match: bounds('Match'),
        stick: bounds('NativeTouch/Touch-move') };
    });
    assert.equal(hud.initiallyHidden && hud.hiddenAgain, true);
    assert.deepEqual(hud.status, ['正在重新连接']);
    assert.deepEqual(hud.count, ['9 / 20']);
    for (const box of [hud.back, hud.match, hud.stick]) {
      assert.ok(box.left >= insets.left && box.right <= viewport.width - insets.right, JSON.stringify(hud));
      assert.ok(box.top >= insets.top && box.bottom <= viewport.height - insets.bottom, JSON.stringify(hud));
    }
    assert.ok(hud.back.right < viewport.width / 2 && hud.back.bottom < viewport.height / 2);
    assert.ok(hud.match.left > viewport.width / 2 && hud.match.top > viewport.height / 2);
    assert.ok(hud.stick.right < viewport.width / 2 && hud.stick.top > viewport.height / 2);
    assert.ok(hud.match.right - hud.match.left > hud.back.right - hud.back.left);

    async function tap(path, expectedAction) {
      const { left, top, right, bottom } = await page.evaluate(key => window.plazaUiQA.bounds(key), path);
      const before = actions.length;
      const logged = page.waitForEvent('console', { predicate: m => m.text().endsWith('[plaza] ' + expectedAction), timeout: 5000 });
      await Promise.all([logged, page.touchscreen.tap((left + right) / 2, (top + bottom) / 2)]);
      assert.deepEqual(actions.slice(before), [expectedAction]);
    }
    await tap('Return', 'return');
    await tap('Match', 'match');
    const dialogs = [];
    if (full) for (const [kind, reason, message, buttons] of cases) {
      for (const action of buttons.length ? buttons.map(b => b[1]) : [null]) {
        await page.evaluate(([kind, reason]) => window.plazaUiQA.ui.showDialog(kind, reason), [kind, reason]);
        await drawn(kind);
        const labels = await page.evaluate(() => {
          const { safe, labels } = window.plazaUiQA;
          return labels(safe.getChildByName('Dialog'));
        });
        assert.deepEqual(labels, [message, ...buttons.map(b => b[0])]);
        if (action) {
          await tap('Dialog/' + action, action);
          await page.waitForFunction(() => !window.plazaUiQA.safe.getChildByName('Dialog')?.activeInHierarchy);
        } else {
          await page.evaluate(() => window.plazaUiQA.ui.hideDialog());
        }
        await drawn('closed ' + kind);
      }
      dialogs.push({ kind, reason, message, buttons });
    }
    assert.deepEqual(external, []);
    assert.deepEqual(pageErrors, []);
    return { viewport, insets, hud, actions, dialogs };
  } finally { await context.close(); }
}

async function main() {
  if (!process.argv[2]) throw new Error('用法：node tools/codex/plaza06-dialogs.cjs <本机广场构建 URL>');
  const url = new URL(process.argv[2]);
  assert.ok(local(url.hostname) && url.searchParams.get('entry') === 'plaza');
  const browser = await launchBrowser();
  try {
    const phone = await run(browser, url, { width: 844, height: 390 }, true);
    const tablet = await run(browser, url, { width: 1024, height: 768 }, false);
    assert.ok(tablet.hud.match.bottom - tablet.hud.match.top > phone.hud.match.bottom - phone.hud.match.top);
    const result = JSON.stringify({ phone, tablet }, null, 2) + '\n';
    if (process.argv[3]) fs.writeFileSync(process.argv[3], result);
    else process.stdout.write(result);
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
