// Attach to one existing Android Chrome/WebView page through a local adb-forwarded CDP port.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { prepareScene, releaseScene, gestures, chest } from './touch-journey.mjs';

const { values } = parseArgs({ options: {
  port: { type: 'string' }, url: { type: 'string' }, 'target-id': { type: 'string' },
  adb: { type: 'string' }, serial: { type: 'string' },
  screenshot: { type: 'string' }, reload: { type: 'boolean', default: false },
} });
const port = Number(values.port);
assert.ok(Number.isInteger(port) && port > 0 && port < 65536 && values.url,
  '用法：node tools/codex/verify-m16.mjs --port <本机 CDP 端口> --url <专属页完整 URL> [--target-id <id>] [--reload] [--screenshot <png>] [--adb <exe> --serial <serial>]');
assert.equal(Boolean(values.adb), Boolean(values.serial), '--adb 和 --serial 必须同时指定');
const expectedURL = new URL(values.url).href;
const screenshot = path.resolve(values.screenshot || fileURLToPath(new URL('../../docs/screens/M16_android.png', import.meta.url)));

const qaPackage = 'org.perfectsync.forest.usbqa'; // tools/android-qa/AndroidManifest.xml
const exec = promisify(execFile);
const screenshotSource = values.adb ? 'adb exec-out screencap -p' : 'CDP Page.captureScreenshot';
async function requireForegroundQA() {
  // Filter on-device. Do not collect or print the window hierarchy of unrelated apps.
  const { stdout } = await exec(values.adb,
    ['-s', values.serial, 'shell', 'dumpsys window | grep mCurrentFocus='],
    { encoding: 'utf8', timeout: 12000 });
  const windows = stdout.trim().split(/\r?\n/).map(line =>
    line.match(/\bmCurrentFocus=Window\{([a-z0-9]+)\s+[^}]*?\s([\w.]+)\//i));
  assert.ok(windows.length && windows.every(m => m && m[2] === qaPackage),
    '当前聚焦窗口未确认属于森林 QA 包');
  return windows[0][1];
}

async function qaWindowFrame(token, viewport) {
  // Select the active WindowState, not the activity task bounds or the natural panel orientation.
  const command = `dumpsys window windows | awk '/Window #[0-9]+ Window[{]/{active=index($0,"Window{${token} ")>0} active && /([[:space:]]frame=|mFrame=)/{print}'`;
  const run = async cmd => (await exec(values.adb, ['-s', values.serial, 'shell', cmd],
    { encoding: 'utf8', timeout: 12000 })).stdout;
  const text = await run(command);
  const m = text.match(/(?:^|\s)(?:frame|mFrame)=\[(-?\d+),\s*(-?\d+)\]\[(-?\d+),\s*(-?\d+)\]/m);
  if (m) {
    const [left, top, right, bottom] = m.slice(1).map(Number);
    return { left, top, width: right - left, height: bottom - top, source: 'focused WindowState.frame' };
  }
  // Some WebViews redact WindowState details. The isolated QA activity is fullscreen with
  // one edge-to-edge WebView; verify that the oriented logical display fits it before using it.
  const sizes = await run('wm size');
  const match = sizes.match(/Override size:\s*(\d+)x(\d+)/i) ?? sizes.match(/Physical size:\s*(\d+)x(\d+)/i);
  assert.ok(match, '无法取得 QA 窗口或逻辑屏幕尺寸');
  let [width, height] = match.slice(1).map(Number);
  if ((width > height) !== (viewport.width > viewport.height)) [width, height] = [height, width];
  assert.ok(Math.abs(width - viewport.width * viewport.dpr) <= 4 &&
    Math.abs(height - viewport.height * viewport.dpr) <= 4,
    '全屏 QA WebView 与系统逻辑屏幕尺寸未对齐，无法使用后备坐标');
  return { left: 0, top: 0, width, height, source: 'verified fullscreen QA / wm size' };
}

function exceptionStack(details) {
  const description = details.exception?.description || details.text || 'JavaScript exception';
  const lines = [description];
  if (details.url) lines.push(details.url + ':' + (details.lineNumber + 1) + ':' + (details.columnNumber + 1));
  for (let level = details.stackTrace; level; level = level.parent) {
    if (level.description) lines.push('[' + level.description + ']');
    for (const f of level.callFrames ?? []) {
      lines.push('  at ' + (f.functionName || '<anonymous>') + ' (' +
        (f.url || 'script ' + f.scriptId) + ':' + (f.lineNumber + 1) + ':' + (f.columnNumber + 1) + ')');
    }
  }
  return lines.join('\n');
}

async function targetSocket() {
  const origin = 'http://127.0.0.1:' + port;
  const res = await fetch(origin + '/json/list', { redirect: 'error', signal: AbortSignal.timeout(5000) });
  assert.ok(res.ok, '调试端口未返回页面列表，HTTP ' + res.status);
  const targets = (await res.json()).filter(t => t.type === 'page' && t.url === expectedURL &&
    (!values['target-id'] || t.id === values['target-id']));
  assert.equal(targets.length, 1, '需要恰好一个匹配的专属页面。多个同 URL 页面时请补 --target-id');
  const target = targets[0];
  // Android may advertise a device-side host: keep the WebSocket on the local forwarded port.
  const endpoint = new URL(target.webSocketDebuggerUrl);
  assert.ok(endpoint.pathname.startsWith('/devtools/page/'), '需要单页面调试端点');
  const socket = new WebSocket('ws://127.0.0.1:' + port + endpoint.pathname + endpoint.search);
  let sequence = 0;
  const pending = new Map();
  const events = new EventTarget();
  socket.addEventListener('message', ({ data }) => {
    const msg = JSON.parse(data);
    if (!msg.id) {
      events.dispatchEvent(new CustomEvent(msg.method, { detail: msg.params }));
      return;
    }
    const waiter = pending.get(msg.id);
    if (!waiter) return;
    pending.delete(msg.id);
    clearTimeout(waiter.timer);
    if (msg.error) waiter.reject(new Error(waiter.method + ': ' + msg.error.message));
    else waiter.resolve(msg.result);
  });
  socket.addEventListener('close', () => {
    for (const { timer, reject, method } of pending.values()) {
      clearTimeout(timer);
      reject(new Error('页面调试连接已关闭，未完成 ' + method));
    }
    pending.clear();
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.close(); reject(new Error('页面调试连接超时')); }, 8000);
    socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('无法连接指定的页面调试端点')); }, { once: true });
  });
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (socket.readyState !== WebSocket.OPEN) return reject(new Error('页面调试连接不可用'));
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(method + ' 等待页面响应超时'));
      }, 45000);
      pending.set(id, { method, resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  return { id: target.id, send, events, disconnect: () => socket.close() };
}

function devicePage(cdp) {
  async function evaluate(fn, arg) {
    const expression = '(' + fn.toString() + ')(' + (JSON.stringify(arg) ?? 'undefined') + ')';
    const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionStack(exceptionDetails));
    return result.value;
  }
  async function waitForFunction(fn, arg, { timeout = 15000 } = {}) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (await evaluate(fn, arg)) return;
      await delay(16);
    }
    throw new Error('等待页面状态超时：' + fn.toString());
  }
  const tapEvidence = { source: values.adb ? 'adb shell input tap' : 'CDP Input.dispatchTouchEvent', count: 0 };
  let frameKey = '';
  async function tap(x, y) {
    if (values.adb) {
      const token = await requireForegroundQA();
      const viewport = await evaluate(() => {
        const v = visualViewport;
        return { left: v.offsetLeft, top: v.offsetTop, width: v.width, height: v.height,
          scale: v.scale, dpr: devicePixelRatio, visible: document.visibilityState };
      });
      assert.ok(viewport.visible === 'visible' && Math.abs(viewport.scale - 1) < .001,
        'ADB 点选需要前台 QA 页面保持 visualViewport.scale=1');
      const key = [token, viewport.width, viewport.height, viewport.dpr].join(':');
      if (key !== frameKey) {
        tapEvidence.frame = await qaWindowFrame(token, viewport);
        frameKey = key;
      }
      const frame = tapEvidence.frame;
      const u = (x - viewport.left) / viewport.width, v = (y - viewport.top) / viewport.height;
      assert.ok(frame.width > 0 && frame.height > 0 && u >= 0 && u < 1 && v >= 0 && v < 1 &&
        Math.abs((frame.width / frame.height) / (viewport.width / viewport.height) - 1) < .025,
        '触点或可视视口与 QA 窗口不符：' + JSON.stringify({ x, y, viewport, frame }));
      const px = frame.left + Math.min(frame.width - 1, Math.round(u * frame.width));
      const py = frame.top + Math.min(frame.height - 1, Math.round(v * frame.height));
      tapEvidence.last = { css: [x, y], system: [px, py] };
      await exec(values.adb, ['-s', values.serial, 'shell', 'input', 'tap', String(px), String(py)], { timeout: 12000 });
    } else {
      tapEvidence.last = { css: [x, y] };
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
    tapEvidence.count++;
  }
  return {
    evaluate, waitForFunction, touchscreen: { tap }, tapEvidence,
    async screenshot({ path: destination }) {
      let bytes;
      if (values.adb) {
        await requireForegroundQA();
        const capture = await exec(values.adb, ['-s', values.serial, 'exec-out', 'screencap', '-p'],
          { encoding: null, maxBuffer: 64 * 1024 * 1024, timeout: 20000 });
        await requireForegroundQA();
        bytes = capture.stdout;
      } else {
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
        bytes = Buffer.from(data, 'base64');
      }
      assert.ok(bytes.length > 24 && bytes.readUInt32BE(0) === 0x89504e47, '设备页面截图不是有效的 PNG');
      await mkdir(path.dirname(destination), { recursive: true });
      await writeFile(destination, bytes);
    },
  };
}

const cdp = await targetSocket();
const page = devicePage(cdp), pageErrors = [], preReloadErrors = [];
let sceneReady = false, reloadArmed = false, inCurrentDocument = !values.reload;
// Runtime.enable can replay failures from the already open document. Start observing first.
// The first context clear after Page.reload marks the new document. Later clears never
// erase errors from that document's early bootstrap or from a same-page redirect.
cdp.events.addEventListener('Runtime.executionContextsCleared', () => {
  if (reloadArmed) inCurrentDocument = true;
});
cdp.events.addEventListener('Runtime.exceptionThrown', ({ detail }) => {
  const d = detail.exceptionDetails;
  const stack = exceptionStack(d);
  (inCurrentDocument ? pageErrors : preReloadErrors).push(stack);
  process.stderr.write('[' + (inCurrentDocument ? '本次页面异常' : '重载前页面异常') +
    '，context ' + (d.executionContextId ?? '?') + ']\n' + stack + '\n', 'utf8');
});
try {
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  assert.equal(await page.evaluate(() => location.href), expectedURL, '连接期间目标页已跳转');
  if (values.reload) {
    // Install the listener before reloading. No Android activity or other page is touched.
    const loaded = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('未观察到指定页面先清理执行上下文再完成加载')), 45000);
      cdp.events.addEventListener('Page.loadEventFired', function onLoad() {
        if (!inCurrentDocument) return;
        cdp.events.removeEventListener('Page.loadEventFired', onLoad);
        clearTimeout(timer);
        resolve();
      });
    });
    reloadArmed = true;
    await Promise.all([cdp.send('Page.reload'), loaded]);
    assert.equal(await page.evaluate(() => location.href), expectedURL, '重开后不是指定的游戏页');
  }
  const entry = await prepareScene(page);
  sceneReady = true;
  const device = await page.evaluate(() => ({
    userAgent: navigator.userAgent, platform: navigator.userAgentData?.platform ?? navigator.platform,
    screen: { width: screen.width, height: screen.height },
    viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
    visible: document.visibilityState, controls: Boolean(document.getElementById('forest-touch')?.getClientRects().length),
  }));
  assert.equal(device.visible, 'visible', '请在平板上置前指定页面');
  assert.ok(entry.points >= 2 && device.controls, '设备未报告多点触控或触屏控件不可见');
  assert.ok(['mock', 'server'].includes(entry.mode));
  assert.equal(entry.debug, entry.mode === 'mock', '包模式与调试入口不一致');
  await page.evaluate(() => {
    const state = window.touchScene;
    state.recentInput = [];
    state.observePointer = e => {
      const el = e.target instanceof Element ? e.target : null;
      state.recentInput.push({ type: e.type, target: el?.closest('[data-control]')?.dataset.control ?? el?.id ?? null,
        id: e.pointerId, x: e.clientX, y: e.clientY, time: Math.round(performance.now()) });
      if (state.recentInput.length > 12) state.recentInput.shift();
    };
    for (const type of ['pointerdown','pointerup','pointercancel','click']) document.addEventListener(type, state.observePointer, true);
  });
  const actions = await gestures(page, cdp);
  const portrait = device.viewport.height > device.viewport.width;
  const reward = await chest(page, true, screenshot, portrait);
  assert.deepEqual(pageErrors, [], '目标页面抛出运行时错误');
  console.log(JSON.stringify({ target: cdp.id, url: expectedURL, ...device, ...entry, ...actions, ...reward,
    screenshot, screenshotSource, ...(values.adb ? { screenshotPackage: qaPackage } : {}),
    preReloadErrors: preReloadErrors.length, pageErrors: pageErrors.length, singleTaps: page.tapEvidence, multiTouch: 'CDP Input.dispatchTouchEvent' }, null, 2));
} catch (error) {
  if (sceneReady) {
    const state = await page.evaluate(() => {
      const s = window.touchScene;
      return { overlay: s.sites.ui.overlay?.name ?? null, speed: s.motor.speed,
        position: [s.motor.x, s.motor.y, s.motor.z], lastInput: s.recentInput };
    }).catch(() => null);
    process.stderr.write('真机动作失败现场 ' + JSON.stringify({ state, taps: page.tapEvidence }) + '\n', 'utf8');
  }
  throw error;
} finally {
  // Clear only our contacts/listener, then disconnect the debugger. Leave the tab and activity open.
  if (sceneReady) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }).catch(() => {});
    await page.evaluate(() => {
      const listener = window.touchScene?.observePointer;
      if (listener) for (const type of ['pointerdown','pointerup','pointercancel','click'])
        document.removeEventListener(type, listener, true);
    }).catch(() => {});
    await releaseScene(page).catch(() => {});
  }
  cdp.disconnect();
}
