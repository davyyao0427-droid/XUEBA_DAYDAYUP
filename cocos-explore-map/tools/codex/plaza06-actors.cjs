// Run against a local Creator web build. Drive the renderer with actual plaza state,
// keeping its clock deterministic for the two 150 ms halves of a fade.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { local, launchBrowser, offlineContext, openBuiltScene } = require('./local-browser.cjs');

async function run() {
  const url = new URL(process.argv[2]);
  assert.ok(local(url.hostname), 'loopback preview required');
  url.searchParams.set('entry', 'plaza');
  const external = [], errors = [];
  const browser = await launchBrowser();
  try {
    const context = await offlineContext(browser, { width: 960, height: 540 }, external);
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', msg => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    await openBuiltScene(page, url);
    await page.waitForFunction(() => {
      const renderer = engine.director.getScene()?.getComponentInChildren('PlazaFlow')?.actors;
      return renderer?.actors.size === 9 && [...renderer.actors.values()].every(actor =>
        actor.trainer.animation && actor.pet.animation && actor.alpha === 1);
    }, null, { timeout: 60000 });

    // Read back two rendered frames with only the nameplate layer changed. The
    // screen-projection assertion alone would miss a label with no visible glyphs.
    const projection = await page.evaluate(() => {
      const flow = engine.director.getScene().getComponentInChildren('PlazaFlow');
      flow.enabled = false;
      flow.world.enabled = false;
      const renderer = flow.actors, own = renderer.actors.get(0);
      const sheet = renderer.atlases.get(own.trainer.key).sheet;
      const head = new engine.Vec3(own.leader.x, own.leader.y + sheet.anchor[1] * sheet.metresPerPixel + .1, own.leader.z);
      const wanted = renderer.camera.worldToScreen(head);
      const actual = flow.ui.camera.worldToScreen(own.name.node.worldPosition);
      return { x: actual.x, y: actual.y, width: renderer.camera.camera.width, height: renderer.camera.camera.height,
        errorPx: Math.hypot(actual.x - wanted.x, actual.y - wanted.y) };
    });
    assert.ok(projection.errorPx <= 1 && projection.x > 0 && projection.x < projection.width &&
      projection.y > 0 && projection.y < projection.height, 'own label is projected onto the trainer’s head');
    await page.waitForTimeout(100);
    const withNames = await page.screenshot();
    await page.evaluate(() => { engine.director.getScene().getComponentInChildren('PlazaFlow').actors.nameplates.active = false; });
    await page.waitForTimeout(100);
    const withoutNames = await page.screenshot();
    const changedPixels = await page.evaluate(async ({ images, point }) => {
      const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      async function pixels(encoded) {
        const img = new Image();
        img.src = 'data:image/png;base64,' + encoded;
        await img.decode();
        ctx.canvas.width = img.width;
        ctx.canvas.height = img.height;
        ctx.drawImage(img, 0, 0);
        const x = Math.round(point.x * img.width / point.width), y = Math.round((1 - point.y / point.height) * img.height);
        return ctx.getImageData(x - 45, y - 8, 90, 16).data;
      }
      const first = await pixels(images[0]), second = await pixels(images[1]);
      let count = 0;
      for (let i = 0; i < first.length; i += 4) {
        if (Math.abs(first[i] - second[i]) + Math.abs(first[i+1] - second[i+1]) + Math.abs(first[i+2] - second[i+2]) > 40) count++;
      }
      engine.director.getScene().getComponentInChildren('PlazaFlow').actors.nameplates.active = true;
      return count;
    }, { point: projection, images: [withNames.toString('base64'), withoutNames.toString('base64')] });
    assert.ok(changedPixels > 30, 'own label draws visible glyphs over its trainer');

    const result = await page.evaluate(() => {
      const flow = engine.director.getScene().getComponentInChildren('PlazaFlow');
      const { state, actors: renderer } = flow;
      const self = renderer.actors.get(0).player, sample = state.players.get(1);
      const now = performance.now(), clone = { ...sample, slot: 19, nickname: '小禾', x: -600, z: 0, d: 2, m: 0 };
      const draw = (dt, offset = 0, showNick = true) => renderer.draw(dt, now + offset, 0, self, state, showNick);
      const spriteCount = key => {
        const batch = renderer.atlases.get(key).batch;
        return batch.node.active ? batch.mesh.struct.primitives[0].indexView.count / 6 : 0;
      };
      const original = renderer.actors.get(sample.slot);
      const trainer = renderer.atlases.get(original.trainer.key), pet = renderer.atlases.get(original.pet.key);
      const originalArtCount = renderer.atlases.size, originalSprites = spriteCount(original.trainer.key);
      const baseLabels = renderer.nameplates.children.map(node => node.getComponent(engine.Label).string);
      const ownColor = renderer.actors.get(0).name.color.toHEX(), otherColor = original.name.color.toHEX();

      state.join(clone, now);
      draw(0);
      const cloneActor = renderer.actors.get(19);
      const opacity = [cloneActor.alpha];
      draw(.15);
      opacity.push(cloneActor.alpha);
      draw(.15);
      opacity.push(cloneActor.alpha);
      const extraSprites = spriteCount(original.trainer.key) - originalSprites;
      const shared = renderer.atlases.size === originalArtCount &&
        renderer.atlases.get(cloneActor.trainer.key) === trainer && renderer.atlases.get(cloneActor.pet.key) === pet;
      const displayed = cloneActor.name.string;
      draw(0, 0, false);
      const hidden = cloneActor.name.string, own = renderer.actors.get(0).name.string;
      const initialPosition = [cloneActor.follow.x, cloneActor.follow.z];
      state.sample(19, { x: -200, z: 0, d: 2, m: 1 }, now + 500);
      for (let i = 1; i <= 20; i++) draw(.035, i * 35);
      const finalPosition = [cloneActor.follow.x, cloneActor.follow.z];
      const leader = [cloneActor.leader.x, cloneActor.leader.z];
      const source = [state.players.get(19).x, state.players.get(19).z];
      state.leave(sample.slot);
      draw(.3, 700);
      const remaining = renderer.actors.has(19) && renderer.atlases.get(cloneActor.trainer.key) === trainer;
      state.leave(19);
      draw(.15, 850);
      opacity.push(cloneActor.alpha);
      draw(.15, 1000);
      opacity.push(cloneActor.alpha);
      return { baseLabels, distinctColors: ownColor !== otherColor, ownColor, otherColor,
        atlasCount: originalArtCount, shared, extraSprites, remaining, displayed, hidden, own,
        level: sample.level, opacity, removed: !renderer.actors.has(19),
        initialPosition, finalPosition, leader, source };
    });
    assert.equal(result.baseLabels.length, 9);
    assert.ok(result.baseLabels.every(name => /\S+ Lv\.\d+$/.test(name)));
    assert.ok(result.distinctColors);
    assert.ok(result.shared && result.remaining && result.removed);
    assert.equal(result.extraSprites, 1);
    assert.deepEqual(result.opacity, [0, .5, 1, .5, 0]);
    assert.equal(result.displayed, '小禾 Lv.' + result.level);
    assert.equal(result.hidden, '训练家 Lv.' + result.level);
    assert.equal(result.own, result.baseLabels[0]);
    assert.ok(Math.hypot(...result.finalPosition.map((value, i) => value - result.initialPosition[i])) > 1);
    assert.ok(result.finalPosition[0] < result.leader[0]);
    assert.deepEqual(result.leader.map(v => v * 100), result.source);
    assert.deepEqual(external, []);
    assert.deepEqual(errors, []);
    const report = JSON.stringify({ check: 'Plaza06 actor rendering', viewport: '960×540',
      playerLabels: result.baseLabels.length, nameplateProjectionErrorPx: projection.errorPx, visibleNameplatePixels: changedPixels,
      ownColor: result.ownColor, otherColor: result.otherColor,
      nicknameSwitchVerified: true, atlasCount: result.atlasCount, reusedTrainerAndCompanion: result.shared,
      quadsAddedToExistingTrainerBatch: result.extraSprites, otherPlayerStillRenderedAfterFirstLeft: result.remaining,
      alphaAt0_150_300msThenLeave150_300ms: result.opacity, removedAfterFade: result.removed,
      companionStartMetres: result.initialPosition, companionEndMetres: result.finalPosition,
      trainerEndMetres: result.leader, external, engineErrors: errors,
    }, null, 2) + '\n';
    if (process.argv[3]) fs.writeFileSync(process.argv[3], report);
    process.stdout.write(report);
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
