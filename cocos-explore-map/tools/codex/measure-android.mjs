// Passive timing on an already-open Android forest page, through USB-forwarded Chrome/WebView CDP.
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';

const help = `先在安卓设备上进入森林关卡，确保页面在前台并关掉暂停、答题等面板。
node tools/codex/measure-android.mjs --url 'http://127.0.0.1:8790/play/' \\
  --cdp http://127.0.0.1:9222 --seconds 15 --windows 2 --gap-seconds 3 --label ordinary
--url 必填，必须与设备测试页的完整 URL 相同。其余参数以上面示例为默认值。
可以把标准输出重定向到 JSON 文件。每次窗口独立计时，受中断窗口退出码为 1。
普通局与压力场景请分别执行命令，并用 --label 记录条件。脚本不调整游戏负载。`;

function localUrl(value, name) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.username || url.password) {
    throw Error(name + ' 需要 USB 转发的本机 HTTP(S) 地址');
  }
  return url;
}

function numeric(value, name, min, max, integer = false) {
  const n = Number(value);
  if (!String(value).trim() || !Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) {
    throw Error(name + ' 取值范围为 ' + min + ' 至 ' + max);
  }
  return n;
}

// This function runs on the selected page. Avoid per-frame CDP traffic and framebuffer readbacks.
export function measureWindow({ url, durationMs, graceMs }) {
  if (location.href !== url || document.hidden) throw Error('测试页 URL 已改变或设备不在前台');
  if (!/Android/i.test(navigator.userAgent)) throw Error('目标页未报告 Android 系统');
  const system = globalThis.System;
  const cc = globalThis.cc?.director ? globalThis.cc : system?.get(system.resolve('cc'));
  const director = cc?.director, event = cc?.Director?.EVENT_AFTER_DRAW;
  const scene = director?.getScene(), battle = scene?.getComponentInChildren('EnemyController');
  const canvas = document.querySelector('#GameCanvas'), gl = director?.root?.device?.gl;
  if (!event || !battle?.world || !battle.game?.controls || !canvas) throw Error('请等待森林关卡初始化完成');

  function context() {
    const rect = canvas.getBoundingClientRect();
    return {
      gameSeconds: battle.world.director.time, enemies: battle.world.count,
      visibleEnemies: battle.game.view?.drawn, projectiles: battle.weapon?.projectiles.active.length,
      bossState: battle.world.boss.state, kills: battle.kills, level: battle.game.bag?.level,
      targetFps: cc.game.frameRate, dpr: devicePixelRatio,
      canvasCssPx: [rect.width, rect.height], canvasBackingPx: [canvas.width, canvas.height],
      drawingBufferPx: gl ? [gl.drawingBufferWidth, gl.drawingBufferHeight] : null,
    };
  }

  function interruption() {
    if (location.href !== url || director.getScene() !== scene) return 'page-or-scene-changed';
    if (document.hidden) return 'background';
    if (director.isPaused() || cc.game.isPaused() || battle.game.controls.paused) return 'paused';
    if (battle.game.controls.modal) return 'modal-open';
    if (battle.game.sites?.result) return 'run-ended';
    return null;
  }

  return new Promise(resolve => {
    const startedAt = new Date().toISOString(), requestedAt = performance.now(), intervals = [], start = context();
    const controlsNode = battle.game.controls.node;
    let first = null, previous = null, minEnemies = start.enemies, maxEnemies = start.enemies;
    let finished = false;
    function finish(reason) {
      if (finished) return;
      finished = true;
      clearTimeout(deadline);
      director.off(event, onDraw);
      controlsNode.off('pause-changed', pauseChanged);
      cc.game.off(cc.Game.EVENT_PAUSE, enginePause);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', pageHide);
      const now = performance.now();
      resolve({
        status: reason ? 'incomplete' : 'complete', reason, startedAt,
        wallMs: now - requestedAt, firstDrawWaitMs: first === null ? null : first - requestedAt,
        tailSinceDrawMs: previous === null ? null : now - previous,
        minEnemies, maxEnemies, start, end: director.getScene() === scene ? context() : null, intervals,
      });
    }
    function onDraw() {
      const now = performance.now(), reason = interruption();
      if (reason) { finish(reason); return; }
      if (first === null) first = now;
      if (previous !== null && now > previous) intervals.push(now - previous);
      previous = now;
      minEnemies = Math.min(minEnemies, battle.world.count);
      maxEnemies = Math.max(maxEnemies, battle.world.count);
      if (now - first >= durationMs) finish(null);
    }
    function visibility() { if (document.hidden) finish('background'); }
    function pageHide() { finish('page-hidden'); }
    function pauseChanged(paused) { if (paused) finish('paused'); }
    function enginePause() { finish('paused'); }
    // A stall counts in full if the next draw arrives. Windows without a closing draw are incomplete.
    const deadline = setTimeout(() => finish(interruption() ?? 'draw-timeout'), durationMs + graceMs);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', pageHide);
    director.on(event, onDraw);
    controlsNode.on('pause-changed', pauseChanged);
    cc.game.on(cc.Game.EVENT_PAUSE, enginePause);
    const reason = interruption();
    if (reason) finish(reason);
  });
}

export function summarize({ intervals, ...sample }) {
  const sorted = intervals.toSorted((a, b) => a - b), frames = sorted.length;
  const measuredMs = intervals.reduce((sum, ms) => sum + ms, 0);
  const percentile = p => frames ? sorted[Math.ceil(frames * p) - 1] : null;
  const over50ms = intervals.filter(ms => ms > 50).length;
  return {
    ...sample, validFrameIntervals: frames, measuredMs,
    meanFps: measuredMs ? frames * 1000 / measuredMs : null,
    p50Ms: percentile(.50), p95Ms: percentile(.95), p99Ms: percentile(.99),
    over50ms, over50msPercent: frames ? 100 * over50ms / frames : null,
  };
}

async function main() {
  const { values } = parseArgs({ options: {
    help: { type: 'boolean', short: 'h' }, cdp: { type: 'string', default: 'http://127.0.0.1:9222' },
    url: { type: 'string' }, seconds: { type: 'string', default: '15' },
    windows: { type: 'string', default: '2' }, 'gap-seconds': { type: 'string', default: '3' },
    label: { type: 'string', default: 'ordinary' },
  } });
  if (values.help) { console.log(help); return; }
  if (!values.url) throw Error('--url 必填，请指定设备上已打开的森林测试页');
  const url = localUrl(values.url, '--url'), cdp = localUrl(values.cdp, '--cdp');
  const seconds = numeric(values.seconds, '--seconds', 1, 300);
  const windows = numeric(values.windows, '--windows', 1, 10, true);
  const gap = numeric(values['gap-seconds'], '--gap-seconds', 0, 300);
  const durationMs = seconds * 1000, graceMs = 15000;
  const require = createRequire(new URL('../../package.json', import.meta.url));
  const { chromium } = require(require('./tools/codex/inputs.json').playwright.path);
  const browser = await chromium.connectOverCDP(cdp.href, { noDefaults: true, timeout: 12000 });
  const samples = [];
  try {
    const pages = browser.contexts().flatMap(c => c.pages()).filter(p => p.url() === url.href);
    if (pages.length !== 1) throw Error('需要唯一且已打开的指定 URL，匹配数量为 ' + pages.length);
    const page = pages[0];
    const agent = await page.evaluate(() => navigator.userAgent);
    for (let window = 1; window <= windows; window++) {
      if (window > 1) await delay(gap * 1000);
      let timer;
      try {
        const raw = await Promise.race([
          page.evaluate(measureWindow, { url: url.href, durationMs, graceMs }),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(Error('设备没有返回结果，可能已锁屏或渲染进程挂起')), durationMs + graceMs + 5000);
          }),
        ]);
        samples.push({ window, ...summarize(raw) });
        if (raw.status !== 'complete') break;
      } catch (error) {
        samples.push({ window, status: 'incomplete', reason: error.message });
        break;
      } finally {
        clearTimeout(timer);
      }
    }
    console.log(JSON.stringify({ label: values.label, page: url.origin + url.pathname, userAgent: agent,
      event: 'Director.EVENT_AFTER_DRAW', requestedSeconds: seconds, requestedWindows: windows,
      gapSeconds: gap, samples }, null, 2));
    if (samples.some(sample => sample.status !== 'complete')) process.exitCode = 1;
  } finally {
    await browser.close(); // connectOverCDP disconnects the transport; existing pages stay open.
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
