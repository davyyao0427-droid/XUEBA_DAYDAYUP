// Loaded only by the separate device-test export. Normal Android launches, API calls,
// end-of-battle handling, UI rendering and all navigation run through the product.
System.import('cc').then(({ Canvas, Director, director, Label, native, screen, UITransform }) => {
  const files = native.fileUtils;
  const commandPath = files.getWritablePath() + 'plaza08-test.txt';
  let lastPoll = 0;
  let lastCommand = '';
  let joinCount = 0;
  let startCount = 0;
  let finishCount = 0;
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...args) {
    if (method === 'POST') {
      if (url.endsWith('/api/plaza/join')) joinCount++;
      if (url.endsWith('/api/fun/runs')) startCount++;
      if (url.endsWith('/finish')) finishCount++;
    }
    return open.call(this, method, url, ...args);
  };
  function countNodes(node) {
    return 1 + node.children.reduce((sum, child) => sum + countNodes(child), 0);
  }
  const watched = new Set(['匹配', '匹配中', '回广场', '再来一局', '带它去学习', '继续', '知道了', '返回']);
  director.on(Director.EVENT_AFTER_DRAW, () => {
    const now = Date.now();
    if (now - lastPoll < 130) return;
    lastPoll = now;
    const scene = director.getScene();
    if (!scene) return;
    const plaza = scene.getComponentInChildren('PlazaFlow');
    const sites = scene.getComponentInChildren('Interactables');
    const forest = !!sites?.ui?.minimap?.ready;
    const command = files.isFileExist(commandPath) ? files.getStringFromFile(commandPath).trim() : '';
    if (command && command !== lastCommand) {
      const action = command.split('-')[0];
      if (action === 'gc') {
        native.garbageCollect();
        lastCommand = command;
      } else if (forest && !sites.fun?.page) {
        const enemies = scene.getComponentInChildren('EnemyController');
        const { run, motor } = sites;
        if (action === 'defeat') {
          run.bag.protection = 0;
          if (enemies.hurt({ id: -1, kind: 'wild', element: '一般' }, run.bag.maxHp * 100, 'event')) lastCommand = command;
        } else if (action === 'guardian') {
          const g = enemies.world.guardian;
          if (g && enemies.world.boss.state !== 'intro' && enemies.world.hit(g.id, (g.maxHp + g.shield) * 100, motor, 0)) lastCommand = command;
        } else {
          const site = run.sites.find(s => s.kind === action);
          if (site) { motor.teleport(site.x - .4, site.z); lastCommand = command; }
        }
      }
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
        if (l.node.activeInHierarchy && watched.has(l.string)) points[l.string] = xy(l.node);
      }
      for (const t of canvas.node.getComponentsInChildren(UITransform)) {
        if (t.node.activeInHierarchy && /^(Ball-normal|Touch-interact|Continue|Replay|Study|Return)$/.test(t.node.name))
          points[t.node.name] = xy(t.node);
      }
    }
    const actors = plaza?.actors?.actors;
    const mem = director.root?.device?.memoryStatus;
    const state = {
      now, joinCount, startCount, finishCount, nodes: countNodes(scene), lastCommand, points, forest,
      plazaRoots: scene.children.reduce((n, c) => n + Number(!!c.getChildByName('PlazaRoot')), 0),
      forestRoots: scene.children.reduce((n, c) => n + Number(!!c.getChildByName('ForestRoot')), 0),
      actors: actors ? [...actors.values()].filter(a => a.trainer.animation && a.pet.animation && a.present).length : 0,
      count: plaza?.ui?.count?.string, panel: forest ? sites.ui.overlay?.name ?? '' : null,
      boss: forest ? scene.getComponentInChildren('EnemyController')?.world?.boss?.state : undefined,
      graphics: mem ? { buffers: mem.bufferSize, textures: mem.textureSize } : undefined,
    };
    console.info('PLAZA08_STATE ' + JSON.stringify(state));
  });
});
