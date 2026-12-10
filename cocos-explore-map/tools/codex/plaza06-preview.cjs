// Offline browser acceptance of the two scene entries and the plaza's real touch and keyboard controls.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { local, launchBrowser, offlineContext, openBuiltScene } = require('./local-browser.cjs');

const base = new URL(process.argv[2] ?? 'http://127.0.0.1:18766/');
assert.ok(local(base.hostname));
const output = path.resolve(process.argv[3] ?? '../plaza-kit/reports/06');
fs.mkdirSync(output, { recursive: true });

async function engine(page, entry) {
  const url = new URL(base);
  if (entry) url.searchParams.set('entry', entry);
  else url.searchParams.delete('entry');
  await openBuiltScene(page, url);
}
async function forest(browser, entry) {
  const external = [], context = await offlineContext(browser, { width: 844, height: 390 }, external);
  try {
    const page = await context.newPage();
    await engine(page, entry);
    await page.waitForFunction(() => window.__explore?.state().loadout, undefined, {timeout: 45000});
    const result = await page.evaluate(() => ({
      roots: engine.director.getScene().getComponentInChildren('Bootstrap').node.children.map(n => n.name),
      frameRate: engine.game.frameRate, loadout: window.__explore.state().loadout,
    }));
    assert.deepEqual(result.roots, ['ForestRoot']);
    assert.equal(result.frameRate, 30);
    assert.deepEqual(external, []);
    return result;
  } finally { await context.close(); }
}

async function plaza(browser, kind, viewport, deviceScaleFactor) {
  const external = [], context = await offlineContext(browser, viewport, external, { hasTouch: true, isMobile: true, deviceScaleFactor });
  const errors = [];
  try {
    const page = await context.newPage();
    page.on('pageerror', err => errors.push(err.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await engine(page, 'plaza');
    await page.waitForFunction(() => {
      const scene = engine.director.getScene(), f = scene?.getComponentInChildren('PlazaFlow');
      if (f?.actors?.actors.size !== 9) return false;
      if (![...f.actors.actors.values()].every(a => a.trainer.animation && a.pet.animation && a.alpha === 1)) return false;
      window.flow = f; window.world = f.world;
      return true;
    }, undefined, {timeout: 35000});
    const opened = await page.evaluate(() => ({
      roots: engine.director.getScene().getComponentInChildren('Bootstrap').node.children.map(n=>n.name),
      count: flow.ui.count.string, frameRate: engine.game.frameRate, position: world.pose, yaw: world.yaw,
      distance: world.rig.distance, others: flow.state.players.size,
      nameplates: [...flow.actors.actors.values()].map(a=>a.name.string),
      css: [window.innerWidth, window.innerHeight],
    }));
    assert.deepEqual(opened.roots, ['PlazaRoot']); assert.equal(opened.count, '9 / 20');
    assert.equal(opened.frameRate, 30); assert.equal(opened.others, 8); assert.equal(new Set(opened.nameplates).size, 9);
    const client = await context.newCDPSession(page);
    const touch = (type, points) => client.send('Input.dispatchTouchEvent', {type, touchPoints: points.map(([id,x,y]) => ({id,x,y}))});
    const [w,h] = opened.css, compact = h < 480;
    const inset = compact ? 14 : 24, radius = compact ? 58 : 72;
    const sx = inset + radius, sy = h - inset - radius;
    await touch('touchStart', [[1,sx,sy]]); await touch('touchMove', [[1,sx,sy-42]]);
    await page.waitForTimeout(350); await touch('touchEnd', []);
    const afterStick = await page.evaluate(() => world.pose);
    assert.ok(Math.hypot(afterStick.x - opened.position.x, afterStick.z - opened.position.z) > 25, 'stick moves the trainer');
    await touch('touchStart', [[1,w*.55,h*.6]]); await touch('touchMove', [[1,w*.62,h*.62]]); await touch('touchEnd', []);
    await page.waitForTimeout(120);
    const afterOrbit = await page.evaluate(() => world.yaw);
    assert.ok(Math.abs(afterOrbit-opened.yaw) > .02, 'drag orbits camera');
    await touch('touchStart', [[1,w*.45,h*.63],[2,w*.62,h*.63]]);
    await touch('touchMove', [[1,w*.48,h*.63],[2,w*.59,h*.63]]); await touch('touchEnd', []);
    await page.waitForTimeout(150);
    const afterPinch = await page.evaluate(() => world.rig.distance);
    assert.ok(Math.abs(afterPinch - opened.distance) > .2, 'pinch changes camera distance');
    const imageFile = kind+'.png';
    await page.screenshot({path: path.join(output, imageFile)});

    // Place the local trainer near each edge, then keep pressing the real movement key into it.
    await page.locator('#GameCanvas').focus();
    const edges = {};
    for (const [key,x,z,axis,expected] of [['KeyD',1990,0,'x',2000],['KeyA',-1990,0,'x',-2000],
      ['KeyS',0,1990,'z',2000],['KeyW',0,-1990,'z',-2000]]) {
      await page.evaluate(([x,z]) => { world.spawn({x,z,d:0,m:0}); world.rig.yaw = 0; },[x,z]);
      await page.keyboard.down(key); await page.waitForTimeout(280); await page.keyboard.up(key);
      const pose = await page.evaluate(() => world.pose);
      assert.equal(pose[axis], expected); edges[key]=pose;
    }
    const directions = [];
    for (const keys of [['KeyS'],['KeyS','KeyD'],['KeyD'],['KeyD','KeyW'],['KeyW'],['KeyW','KeyA'],['KeyA'],['KeyA','KeyS']]) {
      await page.evaluate(() => { world.spawn({x:0,z:0,d:0,m:0}); world.rig.yaw=0; });
      for (const key of keys) await page.keyboard.down(key);
      await page.waitForTimeout(140);
      directions.push(await page.evaluate(()=>world.pose.d));
      for (const key of keys) await page.keyboard.up(key);
    }
    assert.deepEqual(directions,[0,1,2,3,4,5,6,7]);
    await page.keyboard.press('Space'); assert.equal(await page.evaluate(()=>world.motor.verticalSpeed),0);
    assert.deepEqual(external, []); assert.deepEqual(errors, []);
    return {viewport, deviceScaleFactor, opened, afterStick, afterOrbit, afterPinch, edges, directions, imageFile};
  } finally { await context.close(); }
}

(async()=>{
  const browser = await launchBrowser();
  try {
    const results = {default: await forest(browser), forest: await forest(browser,'forest'),
      phone: await plaza(browser,'phone',{width:844,height:390},2),
      tablet: await plaza(browser,'tablet',{width:1024,height:768},1.5)};
    fs.writeFileSync(path.join(output,'preview.json'), JSON.stringify(results,null,2)+'\n');
    console.log('Plaza06 two forest launches and two touch plaza viewports passed.');
  } finally { await browser.close(); }
})().catch(err=>{ console.error(err); process.exitCode=1; });
