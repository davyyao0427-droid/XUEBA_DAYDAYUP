// Shared by the desktop device-emulation check and the real Android page check.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

// Project the actual rendered HUD into the same CSS-pixel coordinate system as the touch overlay.
export async function verifyTouchLayout(page) {
  const result = await page.evaluate(() => {
    const canvas = document.querySelector('#GameCanvas'), viewport = canvas.getBoundingClientRect();
    const ui = engine.director.getScene().getComponentInChildren('InteractionUI');
    const camera = ui.node.getComponent(engine.Canvas).cameraComponent;
    const hud = ui.node.getComponentsInChildren(engine.UITransform).filter(transform =>
      transform.node.activeInHierarchy && /^(CompanionNameplate|Skill-[123]|UltimateTitle|InventorySlot-\d+|Bag|Gold)$/.test(transform.node.name));
    const targets = [...document.querySelectorAll('#forest-touch [data-control]:not([data-control="look"])')].map(element =>
      ({ name: element.dataset.control, rect: element.getBoundingClientRect() }));
    const collisions = [];
    let stickNameGap = null;
    for (const transform of hud) {
      const { width, height, anchorX, anchorY } = transform;
      const bounds = [];
      for (const dx of [0, 1]) for (const dy of [0, 1]) {
        const local = new engine.Vec3((dx - anchorX) * width, (dy - anchorY) * height, 0);
        const screen = camera.worldToScreen(transform.convertToWorldSpaceAR(local));
        bounds.push([viewport.left + screen.x * viewport.width / canvas.width,
                     viewport.bottom - screen.y * viewport.height / canvas.height]);
      }
      const xs = bounds.map(([x]) => x), ys = bounds.map(([, y]) => y);
      const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
      for (const { name, rect } of targets) {
        const overlapX = Math.min(right, rect.right) - Math.max(left, rect.left);
        if (overlapX <= 0) continue;
        const overlapY = Math.min(bottom, rect.bottom) - Math.max(top, rect.top);
        if (name === 'move' && transform.node.name === 'CompanionNameplate') stickNameGap = top - rect.bottom;
        if (overlapY > 0) collisions.push({ control: name, hud: transform.node.name, width: +overlapX.toFixed(1), height: +overlapY.toFixed(1) });
      }
    }
    return { viewport: [innerWidth, innerHeight], stickNameGap, hud: hud.map(t => t.node.name), collisions,
      controlsVisible: targets.length === 6 && targets.every(button => button.rect.width > 0 && button.rect.height > 0) };
  });
  assert.ok(result.controlsVisible && ['CompanionNameplate', 'Skill-1', 'UltimateTitle', 'InventorySlot-0', 'Bag']
    .every(name => result.hud.includes(name)), '触屏层或 Cocos HUD 尚未就绪');
  assert.deepEqual(result.collisions, [], '触控遮住 HUD：' + JSON.stringify(result));
  return { viewport: result.viewport, checkedHud: result.hud.length, stickNameGap: result.stickNameGap };
}

export async function prepareScene(page) {
  await page.waitForFunction(() => Boolean(globalThis.cc?.director || globalThis.System?.import),
    undefined, { timeout: 45000 });
  await page.evaluate(async () => { window.engine = globalThis.cc?.director ? cc : await System.import('cc'); });
  await page.waitForFunction(() => engine.director.getScene()?.getComponentInChildren('InteractionUI')?.minimap?.ready,
    undefined, { timeout: 45000 });
  return page.evaluate(() => {
    const scene = engine.director.getScene(), sites = scene.getComponentInChildren('Interactables');
    const observeUltimate = () => touchScene.ultimateInputs++;
    window.touchScene = { sites, motor: sites.motor, camera: scene.getComponentInChildren('FollowCamera'), ultimateInputs: 0, observeUltimate };
    sites.controls.node.on('ultimate', observeUltimate);
    return { mode: document.documentElement.dataset.exploreMode, points: navigator.maxTouchPoints, debug: Boolean(window.__explore) };
  });
}

export async function releaseScene(page) {
  await page.evaluate(() => {
    const state = window.touchScene;
    if (state && state.observeUltimate) {
      state.sites.controls.node.off('ultimate', state.observeUltimate);
      delete window.touchScene;
    }
  });
}

const controlsVisible = page => page.evaluate(() => Boolean(document.getElementById('forest-touch')?.getClientRects().length));
const panel = (page, name) => page.waitForFunction(n => (touchScene.sites.ui.overlay?.name ?? null) === n, name);
const stopped = page => page.waitForFunction(() => touchScene.motor.speed < 0.05);

async function buttonCentre(page, name) {
  return page.evaluate(name => {
    const element = document.querySelector(`#forest-touch [data-control="${name}"]`);
    const rect = element?.getBoundingClientRect();
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft ?? 0, top = viewport?.offsetTop ?? 0;
    const right = left + (viewport?.width ?? innerWidth), bottom = top + (viewport?.height ?? innerHeight);
    if (!rect?.width || !rect.height || rect.left < left - 1 || rect.top < top - 1 ||
        rect.right > right + 1 || rect.bottom > bottom + 1 || getComputedStyle(element).visibility !== 'visible') {
      throw Error('触控隐藏或超出可视区：' + name + ' ' + JSON.stringify({ rect: rect?.toJSON(), left, top, right, bottom }));
    }
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    if (!element.contains(hit)) throw Error('触控中心被遮挡：' + name + ' ' + (hit?.id || hit?.tagName));
    return { x, y, width: rect.width };
  }, name);
}

async function tapControl(page, name) {
  const point = await buttonCentre(page, name);
  await page.touchscreen.tap(point.x, point.y);
}

async function canvasCentre(page, name) {
  return page.evaluate(name => {
    const ui = touchScene.sites.ui, n = ui.overlay?.getChildByName(name);
    if (!n?.activeInHierarchy) throw Error('找不到 Cocos 控件 ' + name);
    const screen = ui.node.getComponent(engine.Canvas).cameraComponent.worldToScreen(n.worldPosition);
    const canvas = document.querySelector('#GameCanvas'), rect = canvas.getBoundingClientRect();
    const x = rect.left + screen.x / canvas.width * rect.width;
    const y = rect.bottom - screen.y / canvas.height * rect.height;
    if (document.elementFromPoint(x, y) !== canvas) throw Error('遮住或超出屏幕的 Cocos 控件 ' + name + ' ' + [x, y]);
    return { x, y };
  }, name);
}

async function canvasButton(page, name, touch) {
  const point = await canvasCentre(page, name);
  if (touch) await page.touchscreen.tap(point.x, point.y);
  else await page.mouse.click(point.x, point.y);
}

async function readPlayer(page) {
  return page.evaluate(() => {
    const { motor, camera } = touchScene;
    return { x: motor.x, y: motor.y, z: motor.z, speed: motor.speed, yaw: camera.yaw, pitch: camera.rig.pitch };
  });
}

export async function gestures(page, cdp) {
  const layout = await verifyTouchLayout(page);
  const stick = await buttonCentre(page, 'move'), look = await buttonCentre(page, 'look');
  const finger = (id, pos, dx = 0, dy = 0) => ({ id, x: Math.round(pos.x + dx), y: Math.round(pos.y + dy) });
  const move = finger(1, stick), camera = finger(2, look);
  const walking = finger(1, stick, 0, -stick.width * .16), running = finger(1, stick, 0, -stick.width * .34);
  const turn = finger(2, look, 60, 14);
  const send = (type, touchPoints = []) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  const start = await readPlayer(page);
  await send('touchStart', [move]);
  await send('touchMove', [walking]);
  await page.waitForFunction(() => touchScene.motor.speed > 3 && touchScene.motor.speed < 7);
  const walk = await readPlayer(page);
  await send('touchStart', [walking, camera]);
  await send('touchMove', [running, turn]);
  await page.waitForFunction(start => Math.abs(touchScene.camera.yaw - start.yaw) > .05 &&
    Math.abs(touchScene.camera.rig.pitch - start.pitch) > .01 && touchScene.motor.speed > 7.5 &&
    Math.hypot(touchScene.motor.x - start.x, touchScene.motor.z - start.z) > .5, start);
  const run = await readPlayer(page);
  await send('touchCancel');
  await stopped(page);
  const rest = await readPlayer(page);
  await delay(130);
  const later = await readPlayer(page);
  assert.ok(Math.hypot(rest.x - later.x, rest.z - later.z) < .06 && Math.abs(rest.yaw - later.yaw) < .001,
    '取消后角色或镜头仍在移动');
  // Inject browser lifecycle notifications while touch points remain down. This
  // verifies the game's cleanup separately from an Android OS background/resume.
  for (const interrupt of ['blur', 'pagehide']) {
    await send('touchStart', [camera, move]);
    await send('touchMove', [turn, walking]);
    await page.waitForFunction(() => touchScene.motor.speed > 2);
    await page.evaluate(name => {
      window.dispatchEvent(new Event(name));
      // The engine may suspend frame updates while backgrounded. Resume by sending
      // the matching browser notification before observing the first new motor tick.
      window.dispatchEvent(new Event(name === 'blur' ? 'focus' : 'pageshow'));
    }, interrupt);
    await stopped(page);
    const here = await readPlayer(page);
    await send('touchMove', [finger(2, look, -50), running]);
    await send('touchEnd');
    await delay(85);
    const after = await readPlayer(page);
    assert.ok(Math.hypot(after.x - here.x, after.z - here.z) < .06 && Math.abs(after.yaw - here.yaw) < .001,
      interrupt + ' 后旧触点重新驱动了角色或镜头');
  }
  await tapControl(page, 'jump');
  await page.waitForFunction(() => !touchScene.motor.grounded && touchScene.motor.verticalSpeed > 0);
  const jump = await readPlayer(page);
  await page.waitForFunction(() => touchScene.motor.grounded);
  await tapControl(page, 'ultimate');
  await page.waitForFunction(() => touchScene.ultimateInputs === 1);
  // Keep the first finger physically down while a second opens and closes a Cocos panel.
  const bag = finger(3, await buttonCentre(page, 'inventory'));
  await send('touchStart', [move]);
  await send('touchMove', [walking]);
  await page.waitForFunction(() => touchScene.motor.speed > 2);
  await send('touchStart', [bag]);
  await send('touchEnd', [bag]);
  await panel(page, 'Inventory');
  assert.equal(await controlsVisible(page), false);
  const close = finger(4, await canvasCentre(page, 'CloseBag'));
  await send('touchStart', [close]);
  await send('touchEnd', [close]);
  await panel(page, null);
  await stopped(page);
  const returned = await readPlayer(page);
  await send('touchMove', [running]);
  await delay(130);
  const resumed = await readPlayer(page);
  assert.ok(Math.hypot(resumed.x - returned.x, resumed.z - returned.z) < .06, '背包关闭后仍响应旧摇杆触点');
  await send('touchEnd');
  await tapControl(page, 'pause');
  await panel(page, 'Pause');
  assert.equal(await controlsVisible(page), false);
  await canvasButton(page, 'Resume', true);
  await panel(page, null);
  await stopped(page);
  return { layout, walkSpeed: Number(walk.speed.toFixed(2)), runSpeed: Number(run.speed.toFixed(2)),
    distance: Number(Math.hypot(run.x - start.x, run.z - start.z).toFixed(2)),
    yawChange: Number((run.yaw - start.yaw).toFixed(3)), pitchChange: Number((run.pitch - start.pitch).toFixed(3)),
    jumpY: Number(jump.y.toFixed(2)), interrupts: ['touchCancel', 'blur', 'pagehide'], ultimateInputs: 1,
    inventoryClosed: true, oldTouchAfterModal: false, pauseResumed: true };
}

async function portraitPanel(page) {
  const box = await page.evaluate(() => {
    const { sites } = touchScene, ui = sites.ui, overlay = ui.overlay;
    const transform = overlay.getComponent(engine.UITransform);
    const camera = ui.node.getComponent(engine.Canvas).cameraComponent;
    const canvas = document.querySelector('#GameCanvas'), rect = canvas.getBoundingClientRect();
    const cssX = world => rect.left + camera.worldToScreen(world).x * rect.width / canvas.width;
    const left = cssX(transform.convertToWorldSpaceAR(new engine.Vec3(-transform.width / 2, 0, 0)));
    const right = cssX(transform.convertToWorldSpaceAR(new engine.Vec3(transform.width / 2, 0, 0)));
    const question = sites.run.session?.queue?.current;
    const prompt = question && overlay.children.find(n => n.getComponent(engine.Label)?.string === question.prompt);
    return { name: overlay.name, left, right, width: innerWidth, promptX: prompt ? cssX(prompt.worldPosition) : null };
  });
  const fraction = (box.right - box.left) / box.width;
  assert.ok(Math.abs(fraction - .94) < .025, box.name + ' 竖屏宽度比例为 ' + fraction);
  assert.ok(Math.abs((box.left + box.right) / 2 - box.width / 2) < 3, box.name + ' 竖屏面板未居中');
  if (box.name === 'Quiz') assert.ok(box.promptX !== null && Math.abs(box.promptX - box.width / 2) < 3, '竖屏题干未居中');
  return { panel: box.name, widthRatio: Number(fraction.toFixed(3)), promptX: box.promptX && Math.round(box.promptX) };
}

export async function chest(page, touch, screenshot, portrait) {
  // Arrange only the starting location; code below uses the same controls as a player.
  const id = await page.evaluate(() => {
    const { sites, motor } = touchScene;
    const p = sites.run.sites.find(p => p.kind === 'chest' && !p.used);
    motor.teleport(p.x + 2, p.z);
    if (sites.run.nearest(motor.x, motor.z)?.id !== p.id) motor.teleport(p.x, p.z);
    return p.id;
  });
  await page.waitForFunction(() => {
    const { motor, camera } = touchScene;
    return Math.hypot(camera.rig.target.x - motor.x, camera.rig.target.z - motor.z) < .5;
  });
  if (screenshot) await page.screenshot({ path: screenshot });
  if (touch) await tapControl(page, 'interact');
  else { await page.locator('#GameCanvas').focus(); await page.keyboard.press('KeyE'); }
  await panel(page, 'Quiz');
  if (touch) assert.equal(await controlsVisible(page), false);
  assert.equal(await page.evaluate(() => touchScene.sites.run.session.site.id), id);
  const ids = [], portraitLayout = [];
  for (let n = 0; n < 2; n++) {
    if (portrait) portraitLayout.push(await portraitPanel(page));
    const q = await page.evaluate(() => touchScene.sites.run.session.queue.current);
    ids.push(q.id);
    for (const choice of q.answer) await canvasButton(page, 'Option-' + choice, touch);
    await page.waitForFunction(prev => touchScene.sites.run.session?.queue?.current?.id !== prev, q.id);
  }
  await panel(page, 'Reward');
  if (portrait) portraitLayout.push(await portraitPanel(page));
  const [item, priorCount] = await page.evaluate(() => {
    const { run } = touchScene.sites, id = run.session.offers[0].id;
    return [id, run.bag.stacks.get(id) ?? 0];
  });
  await canvasButton(page, 'Reward-0', touch);
  await panel(page, null);
  await page.waitForFunction(({ id, item, priorCount }) => {
    const { run } = touchScene.sites;
    return !run.session && run.sites.find(p => p.id === id)?.used && run.bag.stacks.get(item) === priorCount + 1;
  }, { id, item, priorCount });
  if (touch) assert.equal(await controlsVisible(page), true);
  return { chest: id, questions: ids, acquired: item, ...(portrait ? { portraitLayout } : {}) };
}

