// Loaded only by the separate temporary probe APK for the Plaza09 dual-emulator
// full-chain journey (Plaza -> Forest 30s capture -> Settlement -> Plaza -> Home).
// Product APK app-debug.apk remains completely unmodified.
System.import('cc').then(({ Canvas, Director, director, Label, native, screen, UITransform }) => {
  const files = native.fileUtils;
  const commandPath = files.getWritablePath() + 'plaza09-cmd.txt';
  let lastPoll = 0;
  let lastCommand = '';
  let joinCount = 0;
  let startCount = 0;
  let captureCount = 0;
  let finishCount = 0;

  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...args) {
    if (method === 'POST') {
      if (url.endsWith('/api/plaza/join')) joinCount++;
      else if (url.endsWith('/api/fun/runs')) startCount++;
      else if (url.endsWith('/captures')) captureCount++;
      else if (url.endsWith('/finish')) finishCount++;
    }
    return open.call(this, method, url, ...args);
  };

  function countNodes(node) {
    return 1 + node.children.reduce((sum, child) => sum + countNodes(child), 0);
  }

  const watchedLabels = new Set([
    '匹配', '匹配中', '回广场', '再来一局', '带它去学习', '继续', '知道了', '返回', '重试', '直接开始游戏',
  ]);
  const watchedNames = /^(Touch-|Ball-|Continue$|Retry$|Return$|Replay$|Study$|GiveUp$|ExitForest$|Match$)/;

  director.on(Director.EVENT_AFTER_DRAW, () => {
    const now = Date.now();
    if (now - lastPoll < 150) return;
    lastPoll = now;
    const scene = director.getScene();
    if (!scene) return;

    const plaza = scene.getComponentInChildren('PlazaFlow');
    const sites = scene.getComponentInChildren('Interactables');
    const forest = !!sites?.ui?.minimap?.ready;
    const command = files.isFileExist(commandPath) ? files.getStringFromFile(commandPath).trim() : '';

    if (command && command !== lastCommand && forest && !sites.fun?.page) {
      const [action] = command.split('-');
      const enemies = scene.getComponentInChildren('EnemyController');
      const { run, motor } = sites;
      if (action.startsWith('cage')) {
        const idx = Number(action.slice(4)) || 0;
        const cages = run.sites.filter(s => s.kind === 'cage');
        const pos = cages[idx];
        if (pos) {
          motor.teleport(pos.x - 0.4, pos.z);
          run.bag.gold = Math.max(run.bag.gold, run.bag.cageCost);
          run.bag.protection = 30;
          lastCommand = command;
        }
      } else if (action === 'defeat') {
        run.bag.protection = 0;
        if (enemies.hurt({ id: -1, kind: 'wild', element: '一般' }, run.bag.maxHp * 100, 'event')) {
          lastCommand = command;
        }
      } else if (action === 'guardian') {
        const g = enemies.world.guardian;
        if (g && enemies.world.boss.state !== 'intro' &&
            enemies.world.hit(g.id, (g.maxHp + g.shield) * 100, motor, 0)) {
          lastCommand = command;
        }
      } else {
        const site = run.sites.find(s => s.kind === action);
        if (site) {
          motor.teleport(site.x - 0.4, site.z);
          run.bag.protection = 30;
          lastCommand = command;
        }
      }
    }

    if (forest && !lastCommand.startsWith('defeat')) {
      sites.run.bag.protection = Math.max(sites.run.bag.protection, 15);
    }

    const points = {};
    const canvas = plaza?.ui?.node.getComponent(Canvas) ?? sites?.ui?.node.getComponent(Canvas);
    if (canvas) {
      const camera = canvas.cameraComponent;
      const xy = node => {
        const p = camera.worldToScreen(node.worldPosition);
        return [Math.round(p.x), Math.round(screen.windowSize.height - p.y)];
      };
      for (const l of canvas.node.getComponentsInChildren(Label)) {
        if (l.node.activeInHierarchy && watchedLabels.has(l.string)) {
          points[l.string] = xy(l.node);
        }
      }
      for (const t of canvas.node.getComponentsInChildren(UITransform)) {
        if (t.node.activeInHierarchy && watchedNames.test(t.node.name)) {
          points[t.node.name] = xy(t.node);
        }
      }
    }

    const actors = plaza?.actors?.actors;
    const dialog = plaza?.ui?.dialog?.getComponentsInChildren(Label).map(l => l.string) ?? [];
    const state = {
      now, joinCount, startCount, captureCount, finishCount,
      nodes: countNodes(scene), lastCommand, points, forest,
      pose: plaza?.world?.pose ?? null,
      slot: plaza?.self?.slot ?? null,
      roomId: plaza?.connection?.roomId ?? null,
      count: plaza?.ui?.count?.string ?? null,
      status: plaza?.ui?.reconnecting?.active ? plaza?.ui?.status?.string : null,
      dialog,
      actors: actors ? [...actors.values()].filter(a => a.trainer.animation && a.pet.animation && a.present).length : 0,
      panel: forest ? (sites.ui.overlay?.name ?? '') : null,
      nearest: forest ? (sites.run.nearest(sites.motor.x, sites.motor.z)?.kind ?? null) : null,
      boss: forest ? scene.getComponentInChildren('EnemyController')?.world?.boss?.state : null,
    };
    console.info('PLAZA09_STATE ' + JSON.stringify(state));
  });
});
