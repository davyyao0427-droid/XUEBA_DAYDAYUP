// node tools/codex/plaza06-performance.cjs <local mock build URL> <report.json>
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { launchBrowser, local, offlineContext, openBuiltScene } = require('./local-browser.cjs');

const base = new URL(process.argv[2] || 'http://127.0.0.1:18766/');
assert.ok(local(base.hostname));
const output = process.argv[3] || path.resolve(__dirname, '../../../plaza-kit/reports/06/performance.json');
const viewport = { width: 1280, height: 720 };
const tiers = { low: { scale: .7, shadow: 'off' }, medium: { scale: .85, shadow: 'flat' }, high: { scale: 1, shadow: 'terrain' } };

async function enter(page, tier) {
  const url = new URL(base);
  url.searchParams.set('entry', 'plaza');
  url.searchParams.set('tier', tier);
  url.searchParams.set('bots', '19');
  await openBuiltScene(page, url);
  await page.waitForFunction(() => engine.director.getScene()?.getComponentInChildren('PlazaFlow')?.actors?.actors.size === 20,
    undefined, { timeout: 45000 });
}

async function measure(page) {
  await page.evaluate(() => {
    const scene = engine.director.getScene();
    const world = scene.getComponentInChildren('PlazaWorld');
    // Frame the entire room with ordinary camera settings; the plate and all actors still draw.
    world.motor.teleport(0, 0);
    world.rig.distance = 26;
    world.rig.pitch = 1.05;
    world.camera.fov = 90;
  });
  await page.waitForFunction(() => {
    const scene = engine.director.getScene();
    const actors = scene.getComponentInChildren('PlazaFlow').actors;
    const target = scene.getComponentInChildren('PlazaWorld').rig.target;
    return Math.hypot(target.x, target.z) < .02 && actors.actors.size === 20 && [...actors.actors.values()].every(a => a.alpha === 1 && a.trainer.animation && a.pet.animation);
  }, undefined, { timeout: 45000 });
  return page.evaluate(async () => {
    const scene = engine.director.getScene();
    const camera = scene.getChildByName('Main Camera').getComponent(engine.Camera);
    const settings = camera.node.getComponent('BuiltinPipelineSettings');
    const actors = scene.getComponentInChildren('PlazaFlow').actors;
    const point = new engine.Vec3(), screen = new engine.Vec3();
    const visible = (body, position) => {
      const atlas = actors.atlases.get(body.key);
      if (!atlas || !body.animation || !atlas.batch.node.activeInHierarchy) return false;
      const top = atlas.sheet.anchor[1] * atlas.sheet.metresPerPixel;
      for (const height of [0, top]) {
        camera.worldToScreen(point.set(position.x, position.y + height, position.z), screen);
        if (screen.x < 0 || screen.x >= camera.camera.width || screen.y < 0 || screen.y >= camera.camera.height ||
            screen.z < 0 || screen.z > 1) return false;
      }
      return true;
    };
    const intervals = [];
    let drawn = 0, minTrainers = 20, minCompanions = 20;
    const { first, last } = await new Promise((resolve, reject) => {
      let first, previous;
      const sample = () => {
        const now = performance.now();
        let trainers = 0, companions = 0;
        for (const member of actors.actors.values()) {
          if (!member.present || member.alpha < 1) continue;
          trainers += Number(visible(member.trainer, member.leader));
          companions += Number(visible(member.pet, member.follow));
        }
        minTrainers = Math.min(minTrainers, trainers);
        minCompanions = Math.min(minCompanions, companions);
        if (first === undefined) first = now;
        else { drawn++; intervals.push(now - previous); }
        previous = now;
        if (now - first < 6000) return;
        engine.director.off(engine.Director.EVENT_AFTER_DRAW, sample);
        clearTimeout(deadline);
        resolve({ first, last: now });
      };
      const deadline = setTimeout(() => {
        engine.director.off(engine.Director.EVENT_AFTER_DRAW, sample);
        reject(Error('Plaza stopped drawing during the frame-rate sample'));
      }, 20000);
      engine.director.on(engine.Director.EVENT_AFTER_DRAW, sample);
    });
    intervals.sort((a,b) => a-b);
    const gl = document.getElementById('GameCanvas').getContext('webgl2') || document.getElementById('GameCanvas').getContext('webgl');
    const debug = gl?.getExtension('WEBGL_debug_renderer_info');
    return {
      renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl?.getParameter(gl.RENDERER),
      viewport: [camera.camera.width, camera.camera.height], frameRate: engine.game.frameRate,
      shadingScale: settings.shadingScaleEnable ? settings.shadingScale : 1,
      shadow: actors.shadow, drawsContactShadows: !!actors.shadows?.node.activeInHierarchy,
      minVisibleTrainers: minTrainers, minVisibleCompanions: minCompanions,
      frames: drawn, elapsedMs: +(last - first).toFixed(2),
      meanFps: +(drawn * 1000 / (last - first)).toFixed(2),
      p95FrameMs: +intervals[Math.ceil(intervals.length * .95)-1].toFixed(2),
    };
  });
}

async function cycles(page) {
  return page.evaluate(async () => {
    const scene = engine.director.getScene();
    const bootstrap = scene.getComponentInChildren('Bootstrap');
    const camera = scene.getChildByName('Main Camera').getComponent(engine.Camera);
    const afterDraw = () => new Promise((resolve, reject) => {
      const event = engine.Director.EVENT_AFTER_DRAW;
      const ready = () => { clearTimeout(timer); resolve(); };
      const timer = setTimeout(() => { engine.director.off(event, ready); reject(Error('No Cocos frame during teardown')); }, 3000);
      engine.director.once(event, ready);
    });
    const nodes = node => [node, ...node.children.flatMap(nodes)];
    const rows = [];
    let root = bootstrap.node.getChildByName('PlazaRoot');
    const plazaNodes = new Set(nodes(root));
    const baseline = nodes(scene).filter(n => !plazaNodes.has(n));
    const idleNames = baseline.map(n => n.name);
    for (let i = 1; i <= 10; i++) {
      const end = performance.now() + 15000;
      const actors = root.getComponent('PlazaFlow').actors;
      while (actors.actors.size !== 20 || [...actors.actors.values()].some(a => !a.trainer.animation || !a.pet.animation)) {
        if (performance.now() >= end) throw Error('Full room did not render in cycle ' + i);
        await afterDraw();
      }
      const active = nodes(scene).length;
      root.destroy();
      await afterDraw();
      await afterDraw();
      const idle = nodes(scene);
      const restored = idle.length === baseline.length && idle.every(n => baseline.includes(n));
      if (!restored) throw Error('Unexpected idle scene nodes ' + idle.map(n => n.name).join(', '));
      if (actors.actors.size || actors.atlases.size || !actors.disposed) throw Error('Retained actor assets in cycle ' + i);
      rows.push({ cycle: i, activeNodes: active, idleNodes: idle.length });
      if (i < 10) root = await bootstrap.openPlaza(undefined, new URLSearchParams('entry=plaza&bots=19'), 'high', camera);
    }
    return { baselineNodes: baseline.length, baselineNames: idleNames, cycles: rows };
  });
}

(async () => {
  const browser = await launchBrowser();
  const external = [], errors = [];
  const report = { test: 'Plaza06', date: new Date().toISOString(), chromium: browser.version(), viewport,
    method: '本机 Chromium，Cocos 每次 EVENT_AFTER_DRAW 计帧。预热至所有图集显示。在场中央以 26 米镜距、俯角 1.05 弧度和 90° 视野逐帧投影每个角色的脚部和头顶。每档单独启动，至少采样 6 秒。',
    quality: {} };
  try {
    for (const [tier, expected] of Object.entries(tiers)) {
      const context = await offlineContext(browser, viewport, external);
      try {
        const page = await context.newPage();
        const noteError = message => {
          if (errors.length < 8 && !errors.includes(message)) { errors.push(message); console.error(message); }
        };
        page.on('pageerror', e => noteError(e.stack || e.message));
        page.on('console', msg => { if (msg.type() === 'error') noteError(msg.text()); });
        await enter(page, tier);
        const stats = await measure(page);
        assert.equal(stats.frameRate, 30);
        assert.ok(Math.abs(stats.shadingScale - expected.scale) < .001);
        assert.equal(stats.shadow, expected.shadow);
        assert.equal(stats.drawsContactShadows, tier !== 'low');
        assert.equal(stats.minVisibleTrainers, 20);
        assert.equal(stats.minVisibleCompanions, 20);
        report.quality[tier] = stats;
        console.log(tier, JSON.stringify(stats));
        if (tier === 'high') {
          report.teardown = await cycles(page);
          const authored = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../assets/scenes/Explore.scene'), 'utf8'))
            .filter(n => n.__type__ === 'cc.Scene' || n.__type__ === 'cc.Node').map(n => n._name);
          assert.deepEqual([...report.teardown.baselineNames].sort(), authored.sort());
        }
      } finally { await context.close(); }
    }
    assert.deepEqual(external, []);
    assert.deepEqual(errors, []);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
    console.log('Plaza06 teardown', JSON.stringify(report.teardown));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
