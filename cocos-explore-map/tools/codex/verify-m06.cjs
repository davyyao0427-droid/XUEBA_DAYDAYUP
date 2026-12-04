// Offline acceptance of the actual Explore scene, using the installed Playwright and Chromium.
// node tools/codex/verify-m06.cjs http://127.0.0.1:8786/index.html [web|perf|editor]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { local, launchBrowser, offlineContext } = require('./local-browser.cjs');
const base = new URL(process.argv[2] || 'http://127.0.0.1:8786/index.html');
const mode = process.argv[3] || 'web';
const output = process.env.M06_SCREENS || path.resolve(__dirname, '../../docs/screens');
assert.ok(local(base.hostname));
const log = (label, data) => console.log(label, JSON.stringify(data));

async function openScene(page, no, ambient = false) {
  const url = new URL(base);
  url.searchParams.set('sprite', String(no));
  await page.goto(url.href);
  await page.evaluate(async () => {
    window.engine = globalThis.cc?.director ? cc : await System.import('cc');
  });
  await page.waitForFunction(
    () => engine.director.getScene()?.getComponentInChildren('EnemyController')?.world,
    undefined,
    { timeout: 45000 },
  );
  await page.locator('#GameCanvas').focus();
  await page.evaluate(
    ([no, ambient]) => {
      const b = engine.director.getScene().getComponentInChildren('EnemyController');
      const game = b.game;
      if (game.skill.no !== no) throw Error('Wrong companion ' + game.skill.no);
      if (!b.world.director.cards.every((card) => game.view.species.has(card.no)))
        throw Error('Opening enemy atlases are not ready on the first playable frame');
      b.world.ambient = ambient;
      const q = (window.qa = {
        b,
        ...game,
        world: b.world,
        casts: [],
        trainerHits: [],
        deaths: [],
        battles: [],
        cleared: [],
      });
      game.controls.node.on('forest-skill', (e) => {
        if (q.casts.length < 256) q.casts.push(e);
      });
      game.controls.node.on('forest-trainer-hit', (damage) => q.trainerHits.push(damage));
      game.controls.node.on('forest-enemy-defeated', (e) => q.deaths.push({ no: e.no, xp: e.xp }));
      game.controls.node.on('forest-battle', (e) => q.battles.push(e));
      game.controls.node.on('forest-challenge-cleared', (id) => q.cleared.push(id));
      q.summary = () => ({
        no: q.skill.no,
        skill: q.skill.skillName,
        template: q.skill.archetype,
        variant: q.skill.variant,
        spawned: q.world.enemies.length,
        drawn: q.view.drawn,
        kills: b.kills,
        hp: q.bag.hp,
        level: q.bag.level,
        xp: q.bag.xp,
        orbs: b.orbs.active.length,
        effects: q.fx.state(),
      });
      // Freeze only after Cocos presents the requested gameplay frame.
      q.arm = (test) => {
        q.shot = undefined;
        const check = () => {
          if (!test()) return;
          engine.director.off(engine.Director.EVENT_AFTER_DRAW, check);
          q.shot = q.summary();
          engine.director.pause();
        };
        engine.director.on(engine.Director.EVENT_AFTER_DRAW, check);
      };
    },
    [no, ambient],
  );
}

async function shot(page, suffix) {
  await page.waitForFunction(() => qa.shot, undefined, { timeout: 15000 });
  fs.mkdirSync(output, { recursive: true });
  await page.locator('#GameCanvas').screenshot({ path: path.join(output, 'M06_' + suffix + '.png') });
  const captured = await page.evaluate(() => qa.shot);
  log(suffix.toUpperCase(), captured);
  return captured;
}

async function cast(page, no, suffix) {
  await openScene(page, no);
  if (suffix === 'steel') {
    const coverage = await page.evaluate(() => {
      const canvas = qa.fx.atlas.image.data;
      const ctx = canvas.getContext('2d'),
        fingerprints = new Set();
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let filled = 0;
      for (let id = 0; id < 139; id++) {
        const cellX = (id % 8) * 64, cellY = Math.floor(id / 8) * 64;
        let fingerprint = 2166136261,
          opaque = 0;
        for (let y = 0; y < 64; y++) {
          const start = ((cellY + y) * canvas.width + cellX) * 4;
          for (let i = start; i < start + 64 * 4; i++) {
            fingerprint = Math.imul(fingerprint ^ pixels[i], 16777619);
            if (i % 4 === 3 && pixels[i] > 10) opaque++;
          }
        }
        if (opaque) filled++;
        fingerprints.add(fingerprint);
      }
      return [canvas.width, canvas.height, filled, fingerprints.size];
    });
    assert.deepEqual(coverage, [512, 1152, 139, 139]);
    log('ATLAS', coverage);
  }
  await page.evaluate(async () => {
    const q = qa;
    await Promise.all([q.view.prepare(185), q.view.prepare(233)]);
    const p = q.companion.brain;
    const ranged = q.skill.archetype === 'bolt';
    const targets = ranged
      ? [
          [-7.5, -2.2, 185],
          [-8.5, -3.4, 233],
        ]
      : [
          [3.2, -1.0, 185],
          [4.2, -2.9, 233],
        ];
    for (const [dx, dz, species] of targets) {
      const offsets = [[0, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-2, -1], [2, -1]];
      const placed = offsets.some(([ox, oz]) => q.world.spawn(species, p.x + dx + ox, p.z + dz + oz));
      if (!placed) throw Error('Cannot place cast target ' + species);
    }
    q.arm(() => {
      if (!q.view.drawn || !q.casts.some((e) => e.kind === 'cast')) return false;
      const counts = q.fx.state().counts;
      switch (q.skill.archetype) {
        case 'strike':
          return counts.beams >= 8 && counts.glyphs > 0;
        case 'nova':
          return counts.rings >= 3 && counts.groundN >= 6;
        case 'chain':
          return counts.beams >= 12 && counts.glyphs > 0;
        case 'bolt':
          return counts.projectileDetails >= 4 && q.b.weapon.projectiles.active.some(
            (shot) => Math.hypot(shot.x - p.x, shot.z - p.z) > 4.5,
          );
        case 'dash':
          return counts.ghosts === 5 && counts.beams >= 3;
        default:
          return false;
      }
    });
  });
  const frame = await shot(page, suffix);
  assert.equal(frame.no, no);
  const events = await page.evaluate(() => qa.casts.map((e) => e.kind));
  assert.ok(events.includes('cast'));
  log('CAST_EVENTS', events);
}

async function ambientAndDamage(page) {
  await openScene(page, 174, true);
  await page.evaluate(() => {
    qa.world.setTime(120);
    qa.camera.rig.distance = 19;
    qa.camera.rig.pitch = 0.8;
    qa.arm(
      () =>
        qa.view.drawn >= 12 &&
        qa.world.targets.filter((e) => Math.hypot(e.x - qa.motor.x, e.z - qa.motor.z) < 11).length >= 5,
    );
  });
  const wild = await shot(page, 'spawn');
  assert.ok(wild.drawn >= 12);
  await openScene(page, 174);
  await page.evaluate(async () => {
    await qa.view.prepare(136);
    const e = qa.world.spawn(136, qa.motor.x + 0.7, qa.motor.z - 0.1);
    if (!e) throw Error('Cannot place contact enemy');
    let frames = 0;
    qa.arm(() => qa.trainerHits.length > 0 && qa.bag.protection > 0 && ++frames >= 4);
  });
  const frame = await shot(page, 'hurt');
  assert.ok(frame.hp < 100);
}

async function challengeAndLevel(page) {
  await openScene(page, 187);
  await page.evaluate(() => {
    const q = qa;
    // Exercise a late-run backpack through its normal effects. XP and upgrades start at level one.
    for (const id of ['ember-vow', 'drum-seed', 'branch-crown', 'iron-bark', 'keen-prism']) {
      const item = q.bag.items.find((i) => i.id === id);
      for (let i = 0; i < item.max; i++) q.bag.grant(id);
    }
    const site = q.sites.run.sites.find((s) => s.kind === 'challenge');
    q.challenge = site;
    q.oldChests = q.sites.run.sites.filter((s) => s.kind === 'freechest').length;
    q.motor.teleport(site.x + 1.4, site.z + 0.4);
    q.arm(() => !!q.sites.upgrade);
  });
  await page.waitForTimeout(220);
  await page.keyboard.press('e');
  await page.waitForFunction(() => qa.battles.some((e) => e.type === 'challenge'));
  // Follow dropped orbs into range, allowing actual pickup physics to award XP.
  const collect = async () =>
    page.evaluate(() => {
      const q = qa;
      if (q.controls.blocked || engine.director.isPaused()) return;
      const orb = q.b.orbs.active[0];
      if (orb) q.motor.teleport(orb.x + 0.3, orb.z);
    });
  for (let i = 0; i < 140 && !(await page.evaluate(() => !!qa.shot)); i++) {
    await collect();
    await page.waitForTimeout(180);
  }
  const level = await shot(page, 'level');
  assert.ok(level.level >= 2 && level.kills > 0);
  const draft = await page.evaluate(() => qa.sites.upgrade.offers.map((c) => c.key));
  assert.equal(new Set(draft).size, 3);
  const before = await page.evaluate(() => [qa.motor.x, qa.motor.z, qa.world.director.time]);
  await page.evaluate(() => engine.director.resume());
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(200);
  await page.keyboard.up('ArrowRight');
  assert.deepEqual(await page.evaluate(() => [qa.motor.x, qa.motor.z, qa.world.director.time]), before);
  await page.keyboard.press('1');
  for (let i = 0; i < 240 && !(await page.evaluate(() => qa.cleared.length)); i++) {
    if (await page.evaluate(() => !!qa.sites.upgrade)) await page.keyboard.press('2');
    await collect();
    await page.waitForTimeout(160);
  }
  const result = await page.evaluate(() => {
    const q = qa,
      event = q.battles.find((e) => e.type === 'challenge');
    const chests = q.sites.run.sites.filter((s) => s.kind === 'freechest');
    return {
      requested: event.species.length,
      kills: q.deaths.length,
      cleared: q.cleared,
      expectedSite: event.siteId,
      addedChests: chests.length - q.oldChests,
      offset: [chests.at(-1).x - q.challenge.x, chests.at(-1).z - q.challenge.z],
      levelsChosen: q.b.draftedLevel - 1,
      level: q.bag.level,
    };
  });
  log('CHALLENGE', { ...result, draft });
  assert.deepEqual(result.cleared, [result.expectedSite]);
  assert.equal(result.addedChests, 1);
  assert.deepEqual(result.offset, [2.5, 2.5]);
  assert.ok(result.kills >= result.requested && result.levelsChosen >= 1);
}

async function quizWaves(page) {
  for (const [kind, type] of [
    ['altar', 'altar-wave'],
    ['cursedchest', 'ambush'],
  ]) {
    await openScene(page, 174);
    await page.evaluate((kind) => {
      const q = qa;
      const site = q.sites.run.sites.find((s) => s.kind === kind && (kind !== 'altar' || s.tier === 2));
      q.motor.teleport(site.x + 1.3, site.z);
    }, kind);
    await page.keyboard.press('e');
    await page.waitForFunction(() => qa.sites.run.session?.phase === 'quiz');
    while (await page.evaluate(() => qa.sites.run.session?.phase === 'quiz')) {
      const keys = await page.evaluate(() => qa.sites.run.session.queue.current.answer);
      for (const i of keys) await page.keyboard.press(String(i + 1));
    }
    await page.waitForFunction(() => qa.ui.overlay?.name === 'Reward');
    await page.keyboard.press('1');
    await page.waitForFunction(
      (type) => {
        const wave = qa.battles.find((b) => b.type === type);
        return (
          wave && qa.world.enemies.filter((e) => e.siteId === wave.siteId).length === wave.species.length
        );
      },
      type,
      { timeout: 8000 },
    );
    const result = await page.evaluate((type) => {
      const e = qa.battles.find((b) => b.type === type);
      const actual = qa.world.enemies.filter((n) => n.siteId === e.siteId);
      return {
        type,
        expected: e.species,
        actual: actual.map((x) => x.no),
        tints: actual.map((x) => x.tint),
        difficulty: qa.bag.stat('difficulty', 1),
      };
    }, type);
    log('QUIZ_WAVE', result);
    assert.deepEqual(result.actual.slice().sort(), result.expected.slice().sort());
    if (type === 'ambush') {
      assert.ok(result.tints.every((t) => t === '#9a65ff'));
      assert.ok(Math.abs(result.difficulty - 1.05) < 1e-8);
    }
  }
}

async function secondaryEffects(page) {
  for (const [no, kind] of [
    [132, 'burst'],
    [150, 'impact'],
    [180, 'beam'],
    [231, 'beam'],
    [233, 'burst'],
  ]) {
    await openScene(page, no);
    await page.evaluate(async () => {
      await qa.view.prepare(185);
      const p = qa.companion.brain;
      if (!qa.world.spawn(185, p.x + 2.5, p.z - 1.5)) throw Error('Missing secondary target');
    });
    await page.waitForFunction((kind) => qa.casts.some((e) => e.kind === kind), kind, { timeout: 6500 });
    log(
      'SECONDARY',
      await page.evaluate(() => [
        qa.skill.no,
        qa.skill.variant,
        Array.from(new Set(qa.casts.map((e) => e.kind))),
      ]),
    );
  }
}

async function perf(page) {
  // Size the desktop template before the engine creates its swapchain, as a 1080p host would.
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      const frame = document.getElementById('GameDiv');
      if (!frame) return;
      frame.style.width = '1920px';
      frame.style.height = '1080px';
      observer.disconnect();
    });
    observer.observe(document, { childList: true, subtree: true });
  });
  await openScene(page, 174, true);
  await page.waitForFunction(() => {
    const c = document.querySelector('#GameCanvas');
    return c.width === 1920 && c.height === 1080;
  });
  log(
    'GPU',
    await page.locator('#GameCanvas').evaluate((c) => {
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return [gl.drawingBufferWidth, gl.drawingBufferHeight, gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)];
    }),
  );
  async function measure(label) {
    const sample = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const times = [];
          const startSim = qa.world.director.time;
          let lastX = qa.motor.x, lastZ = qa.motor.z, metres = 0;
          let previous = performance.now(),
            start = previous;
          const check = () => {
            const now = performance.now();
            times.push(now - previous);
            metres += Math.hypot(qa.motor.x - lastX, qa.motor.z - lastZ);
            lastX = qa.motor.x;
            lastZ = qa.motor.z;
            previous = now;
            if (now - start < 10000) return;
            engine.director.off(engine.Director.EVENT_AFTER_DRAW, check);
            times.sort((a, b) => a - b);
            resolve({
              ...qa.summary(),
              gpuInstances: qa.gpuInstances,
              seconds: (now - start) / 1000,
              simulatedSeconds: qa.world.director.time - startSim,
              metres,
              frames: times.length,
              fps: (times.length * 1000) / (now - start),
              medianMs: times[Math.floor(times.length * 0.5)],
              p95Ms: times[Math.floor(times.length * 0.95)],
            });
          };
          engine.director.on(engine.Director.EVENT_AFTER_DRAW, check);
        }),
    );
    log(label, sample);
    assert.ok(sample.simulatedSeconds >= sample.seconds * 0.94, 'Simulation stopped during the sample');
    if (label === 'RUNNING') assert.ok(sample.metres > 10, 'Trainer did not traverse the forest');
    if (label.startsWith('FULL')) {
      assert.equal(sample.drawn, 1400);
      for (const cap of [12000, 5000, 1500, 800, 512, 600, 3000])
        assert.ok(sample.gpuInstances.includes(cap), 'GPU is missing the ' + cap + '-instance batch');
      if (label === 'FULL_PHYSICS') assert.equal(sample.effects.counts.friendly, 3000);
    }
  }
  await measure('NORMAL');
  await page.evaluate(async () => {
    const q = qa,
      species = [129, 136, 174, 187, 233];
    q.world.ambient = false;
    q.bag.protection = 120;
    await Promise.all(species.map((no) => q.view.prepare(no)));
    let tries = 0;
    while (q.world.count < 1400 && tries < 24000) {
      const angle = tries * 2.399963,
        radius = 24 + (tries % 121) * 0.1;
      const enemy = q.world.spawn(
        species[tries % species.length],
        q.motor.x + Math.sin(angle) * radius,
        q.motor.z + Math.cos(angle) * radius,
      );
      if (enemy) enemy.hp = enemy.maxHp = 1000000;
      tries++;
    }
    if (q.world.count !== 1400) throw Error('Enemy cap not reached: ' + q.world.count);
    // Keep all slots occupied throughout the sample while movement, targeting and GPU submission run.
    q.world.enemies.forEach((e) => {
      e.hp = e.maxHp = 1000000;
    });
    q.fx.setStress(true, q.motor);
    q.gpuInstances = [];
    const proto = WebGL2RenderingContext.prototype,
      original = proto.drawElementsInstanced;
    proto.drawElementsInstanced = function (mode, count, type, offset, instances) {
      q.gpuInstances.push(instances);
      return original.call(this, mode, count, type, offset, instances);
    };
    engine.director.on(engine.Director.EVENT_BEFORE_DRAW, () => {
      q.gpuInstances.length = 0;
    });
  });
  await page.waitForTimeout(1000);
  assert.equal(await page.evaluate(() => qa.view.drawn), 1400);
  await measure('FULL');
  // Repeat with 3000 real moving, colliding bolts. Refill expired/consumed slots immediately before upload.
  const skill = require('../../assets/bundles/companions/vfx-map.json').companions['152'];
  await page.evaluate((skill) => {
    const q = qa,
      pool = q.b.weapon.projectiles,
      step = q.fx.step.bind(q.fx);
    let serial = 0;
    q.fx.step = (...args) => {
      while (pool.active.length < 3000) {
        const i = serial++,
          a = i * 2.399963,
          r = 4 + (i % 271) / 10;
        const x = q.motor.x + Math.cos(a) * r,
          z = q.motor.z + Math.sin(a) * r;
        pool.fire({
          skill,
          from: { x, y: q.terrain.height(x, z) + 1.25, z },
          dx: Math.sin(a),
          dy: 0,
          dz: Math.cos(a),
          speed: 24,
          radius: 0.5,
          life: i < 3000 ? 0.2 + (0.6 * (i % 71)) / 70 : 0.8,
          damage: 13,
          pierce: 1,
        });
      }
      return step(...args);
    };
  }, skill);
  await page.waitForTimeout(800);
  await measure('FULL_PHYSICS');
  // Repeat normal play on a fresh scene in the same browser, this time with sustained player input.
  await openScene(page, 174, true);
  await page.keyboard.down('Shift');
  const run = async () => {
    for (let i = 0; i < 10; i++) {
      const direction = i % 2 === 0 ? 'ArrowLeft' : 'ArrowRight';
      await page.keyboard.down(direction);
      await page.waitForTimeout(1000);
      await page.keyboard.up(direction);
    }
  };
  try {
    await Promise.all([measure('RUNNING'), run()]);
  } finally {
    await page.keyboard.up('Shift');
  }
}

async function main() {
  const errors = [],
    external = [],
    browser = await launchBrowser();
  try {
    const context = await offlineContext(
      browser,
      mode === 'perf' ? { width: 1920, height: 1250 } : { width: 1440, height: 1100 },
      external,
    );
    const page = await context.newPage();
    page.on('pageerror', (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    page.on('console', (m) => {
      if (['warning', 'error'].includes(m.type())) {
        errors.push(m.text());
        console.error(m.text());
      }
    });
    page.on('response', (r) => {
      if (r.status() >= 400) errors.push(r.status() + ' ' + r.url());
    });
    if (mode === 'perf') await perf(page);
    else if (mode === 'editor') {
      await openScene(page, 174, true);
      await page.waitForFunction(() => qa.world.count > 0 && qa.view.drawn > 0);
      await page.evaluate(async () => {
        await qa.view.prepare(185);
        qa.world.spawn(185, qa.motor.x + 2, qa.motor.z - 1.4);
      });
      await page.waitForFunction(() => qa.casts.some(e => e.kind === 'link'));
      log('PREVIEW', await page.evaluate(() => qa.summary()));
    } else {
      for (const [no, key] of [
        [129, 'steel'],
        [158, 'ground'],
        [182, 'electric'],
        [187, 'water'],
        [249, 'normal'],
      ])
        await cast(page, no, key);
      await ambientAndDamage(page);
      await challengeAndLevel(page);
      await quizWaves(page);
      await secondaryEffects(page);
      await openScene(page,174);
      await page.evaluate(() => qa.world.setTime(qa.world.director.timeline.find(mark => mark.kind === 'event').time));
      await page.waitForFunction(() => qa.world.weather && engine.director.getScene().globals.fog.fogEnd < 160);
      log('ENCOUNTER', await page.evaluate(() => ({
        kind: qa.world.weather.kind, time: qa.world.director.time, fogEnd: engine.director.getScene().globals.fog.fogEnd,
      })));
    }
    log('RESULT', { errors, external });
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
