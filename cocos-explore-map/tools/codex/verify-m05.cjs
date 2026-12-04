// Run against a local Creator preview or a locally hosted web-desktop build.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const { local, launchBrowser, offlineContext } = require('./local-browser.cjs');
const url = new URL(process.argv[2] || 'http://127.0.0.1:8785/');
assert.ok(local(url.hostname), 'The scene must be hosted on loopback');
const screens = process.env.M05_SCREENS || path.join(root, 'docs/screens');

async function verify() {
  const browser = await launchBrowser();
  try {
    const errors = [], external = [];
    const context = await offlineContext(browser, { width: 1440, height: 1100 }, external);
    const page = await context.newPage();
    page.on('pageerror', (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') {
        errors.push(m.text());
        console.error(m.text());
      }
    });
    page.on('response', (r) => {
      if (r.status() >= 400) errors.push(r.status() + ' ' + r.url());
    });
    await page.goto(url.href);
    await page.evaluate(async () => {
      window.engine = globalThis.cc?.director ? globalThis.cc : await System.import('cc');
    });
    await page.waitForFunction(
      () => engine.director.getScene()?.getComponentInChildren('Interactables')?.run,
      undefined,
      { timeout: 45000 },
    );
    const canvas = page.locator('#GameCanvas').first();
    await canvas.focus();
    await page.evaluate(() => {
      const scene = engine.director.getScene(),
        g = scene.getComponentInChildren('Interactables'),
        cam = scene.getComponentInChildren('FollowCamera');
      const q = (window.m05 = { g, run: g.run, bag: g.run.bag, m: g.motor, cam, events: [], notes: [] });
      const set = AudioParam.prototype.setValueAtTime;
      AudioParam.prototype.setValueAtTime = function (value, when) {
        if ([784, 988, 1175, 1568].includes(value)) q.notes.push(value);
        return set.call(this, value, when);
      };
      g.controls.node.on('forest-battle', (e) => q.events.push(e));
      q.state = () => ({
        phase: q.run.session?.phase ?? 'play',
        gold: q.bag.gold,
        hp: q.bag.hp,
        position: [q.m.x, q.m.y, q.m.z],
      });
      // Pause only after the game has drawn the animation frame being inspected.
      q.arm = (kind) => {
        q.captured = undefined;
        const check = () => {
          const part = g.view.parts.get(q.site.id);
          const ready =
            kind === 'open'
              ? part.opened > 0.23
              : kind === 'pad'
                ? !q.m.grounded && q.site.cooldown > 0 && q.m.y - q.site.y > 4.5
                : part.consumed > 0.08 && part.consumed < 0.47;
          if (ready) {
            engine.director.off(engine.Director.EVENT_AFTER_DRAW, check);
            q.captured = {
              ...q.state(),
              site: q.site.id,
              kind,
              used: q.site.used,
              stars: g.view.sparks.length,
              lidDegrees: part.lid?.eulerAngles.x,
              flightHeight: q.m.y - q.site.y,
              cooldown: q.site.cooldown,
            };
            engine.director.pause();
          }
        };
        engine.director.on(engine.Director.EVENT_AFTER_DRAW, check);
      };
    });
    const sceneCounts = await page.evaluate(() =>
      m05.run.sites.reduce((a, s) => ((a[s.kind] = (a[s.kind] || 0) + 1), a), {}),
    );
    console.log('POPULATION', JSON.stringify(sceneCounts));
    assert.equal(sceneCounts.shroom, 7);
    async function go(kind, tier = 0) {
      await page.evaluate(
        ([kind, tier]) => {
          const q = m05;
          engine.director.resume();
          const site = q.run.sites.find(
            (s) => s.kind === kind && !s.used && (kind !== 'altar' || s.tier === tier),
          );
          if (!site) throw Error('No unused site: ' + kind);
          q.site = site;
          const dx = kind === 'shroom' ? -2.45 : 2.05,
            dz = kind === 'shroom' ? 0 : 1.2;
          q.m.teleport(site.x + dx, site.z + dz);
          const d = Math.hypot(dx, dz);
          q.m.fx = -dx / d;
          q.m.fz = -dz / d;
          q.cam.rig.yaw = 0;
          q.cam.rig.distance = kind === 'shroom' ? 12 : 7.8;
          q.cam.rig.pitch = 0.43;
        },
        [kind, tier],
      );
      await page.waitForTimeout(700);
    }
    async function click(name) {
      const point = await page.evaluate((name) => {
        const g = m05.g,
          n = g.ui.overlay?.getChildByName(name);
        if (!n) throw Error('Missing UI button ' + name);
        const xy = g.ui.node
          .getChildByName('InteractionCamera')
          .getComponent(engine.Camera)
          .worldToScreen(n.worldPosition);
        const c = document.querySelector('#GameCanvas'),
          r = c.getBoundingClientRect();
        return { x: r.left + (xy.x / c.width) * r.width, y: r.bottom - (xy.y / c.height) * r.height };
      }, name);
      await page.mouse.click(point.x, point.y);
      await page.waitForTimeout(38);
    }
    const interact = () => page.keyboard.press('KeyE');
    const phase = (name) => page.waitForFunction((name) => (m05.run.session?.phase ?? 'play') === name, name);
    const current = () =>
      page.evaluate(() => {
        const q = m05.run.session.queue.current;
        return { id: q.id, answer: q.answer, options: q.options.length };
      });
    const answer = async (indices) => {
      for (const i of indices) await click('Option-' + i);
    };
    const solve = async () => {
      while (await page.evaluate(() => m05.run.session?.phase === 'quiz'))
        await answer((await current()).answer);
    };
    const shot = async (name) => {
      fs.mkdirSync(screens, { recursive: true });
      await canvas.screenshot({ path: path.join(screens, 'M05_' + name + '.png') });
    };
    const arm = (kind) => page.evaluate((kind) => m05.arm(kind), kind);
    async function capture(name) {
      await page.waitForFunction(() => m05.captured, undefined, { timeout: 6500 });
      await shot(name);
      const state = await page.evaluate(() => m05.captured);
      console.log(name.toUpperCase(), JSON.stringify(state));
      await page.evaluate(() => engine.director.resume());
      return state;
    }
    async function rewardUI() {
      await phase('reward');
      await page.waitForFunction(() => m05.g.ui.overlay?.name === 'Reward');
    }
    await go('chest');
    await interact();
    await phase('quiz');
    const before = await page.evaluate(() => m05.state().position);
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(150);
    await page.keyboard.up('KeyW');
    assert.deepEqual(await page.evaluate(() => m05.state().position), before);
    if (process.argv.includes('--preview')) {
      await page.keyboard.press('Escape');
      await phase('play');
      await page.keyboard.press('KeyB');
      await page.waitForFunction(() => m05.g.ui.overlay?.name === 'Inventory');
      assert.deepEqual(errors, []);
      assert.deepEqual(external, []);
      console.log('PREVIEW', JSON.stringify({ chestQuiz: true, bag: true, errors, external }));
      return;
    }
    const first = await current();
    const wrong = [...first.answer];
    if (wrong.length === 1) wrong[0] = (wrong[0] + 1) % first.options;
    else wrong.reverse();
    await answer(wrong);
    const next = await current();
    assert.notEqual(next.id, first.id);
    await answer(next.answer);
    assert.equal((await current()).id, first.id);
    await arm('open');
    await answer(first.answer);
    const opened = await capture('chest_open');
    assert.ok(opened.stars > 0 && Math.abs(opened.lidDegrees) > 10);
    const notes = await page.evaluate(() => m05.notes.slice());
    assert.ok(notes.join(',').includes('784,988,1175,1568'), 'the chest arpeggio must play among other forest sounds');
    await rewardUI();
    await shot('item_choice');
    const offered = await page.evaluate(() => m05.run.session.offers.map((o) => o.id));
    assert.equal(new Set(offered).size, 3);
    await click('Reward-0');
    await phase('play');
    assert.equal(await page.evaluate((id) => m05.bag.stacks.get(id), offered[0]), 1);
    await page.keyboard.press('KeyB');
    await page.waitForFunction(() => m05.g.ui.overlay?.name === 'Inventory');
    await click('CloseBag');
    console.log('CHEST_REWARD', JSON.stringify({ offered, chosen: offered[0], wrongRequeued: true, notes }));
    await go('altar', 3);
    await interact();
    await phase('quiz');
    assert.equal(await page.evaluate(() => m05.run.session.queue.total), 3);
    await shot('altar_quiz');
    await solve();
    await rewardUI();
    assert.equal(await page.evaluate(() => m05.run.session.offers.length), 4);
    await click('Reward-0');
    await click('Reward-0');
    await phase('play');
    const blessings = await page.evaluate(() => m05.bag.blessings.map((b) => b.id));
    assert.equal(new Set(blessings).size, 2);
    console.log('GOLD_ALTAR', JSON.stringify(blessings));
    await go('rock');
    await arm('smash');
    await interact();
    const rock = await capture('rock');
    assert.ok(rock.gold >= 6 && rock.gold <= 18);
    await go('berry');
    const base = await page.evaluate(() => {
      m05.bag.hp = 30;
      return m05.bag.maxHp;
    });
    await arm('heal');
    await interact();
    const berry = await capture('berry');
    assert.ok(Math.abs(berry.hp - (30 + base * 0.5)) < 1);
    await go('shroom');
    await arm('pad');
    await page.keyboard.down('KeyD');
    const pad = await capture('shroom');
    await page.keyboard.up('KeyD');
    assert.ok(pad.cooldown > 24 && pad.flightHeight > 4.5);
    await page.waitForTimeout(900);
    const landingError = await page.evaluate(() =>
      Math.hypot(m05.m.x - m05.site.landing.x, m05.m.z - m05.site.landing.z),
    );
    assert.ok(landingError < 0.2);
    console.log('LANDING_ERROR_METRES', landingError);
    await go('cage');
    assert.ok(
      await page.evaluate(
        () =>
          !!m05.g.view.parts
            .get(m05.site.id)
            .root.getChildByName('Captive-' + m05.site.species)
            ?.getComponent('ActorBillboard'),
      ),
    );
    await interact();
    assert.equal(await page.evaluate(() => m05.site.used), false);
    while (await page.evaluate(() => m05.bag.gold < 30)) {
      await go('rock');
      await interact();
    }
    await go('cage');
    const funds = await page.evaluate(() => m05.bag.gold);
    await interact();
    assert.equal(await page.evaluate(() => m05.bag.gold), funds - 30);
    assert.equal(await page.evaluate(() => m05.bag.research.get(m05.site.species)), 25);
    await go('challenge');
    await interact();
    const reward = await page.evaluate(() => {
      const q = m05,
        n = q.run.sites.length;
      q.g.controls.node.emit('forest-challenge-cleared', q.site.id);
      q.g.controls.node.emit('forest-challenge-cleared', q.site.id);
      const c = q.run.sites[n];
      return { added: q.run.sites.length - n, kind: c.kind, dx: c.x - q.site.x, dz: c.z - q.site.z };
    });
    assert.deepEqual(reward, { added: 1, kind: 'freechest', dx: 2.5, dz: 2.5 });
    await go('cursedchest');
    await interact();
    await phase('quiz');
    await solve();
    await rewardUI();
    await click('Reward-0');
    await go('greed');
    await interact();
    await go('cursed');
    await interact();
    const result = await page.evaluate(() => ({
      research: [...m05.bag.research],
      difficulty: m05.bag.stat('difficulty', 1),
      events: m05.events.map((e) => ({
        type: e.type,
        count: e.species.length,
        tint: e.tint,
        roster: e.species.every((n) => m05.g.roster.has(n)),
      })),
    }));
    assert.deepEqual(
      result.events.map((e) => e.type),
      ['altar-wave', 'challenge', 'ambush'],
    );
    assert.ok(result.events.every((e) => e.roster));
    assert.ok(Math.abs(result.difficulty - 1.35) < 1e-8);
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
    console.log('RESULT', JSON.stringify({ ...result, challengeChest: reward, errors, external }));
  } finally {
    await browser.close();
  }
}
verify().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
