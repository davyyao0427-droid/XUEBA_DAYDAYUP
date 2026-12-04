// Installed only in the separate F08 device-test export. Native touches still open and resolve every panel.
System.import('cc').then(({ Canvas, Director, director, native, screen, UITransform }) => {
  const files = native.fileUtils;
  const commandFile = files.getWritablePath() + 'f08-command.txt';
  let last = 0;
  let lastCommand = '';
  director.on(Director.EVENT_AFTER_UPDATE, () => {
    if (Date.now() - last < 250) return;
    last = Date.now();
    const scene = director.getScene();
    const sites = scene?.getComponentInChildren('Interactables');
    const ui = sites?.ui;
    if (!ui?.minimap?.ready) return;
    const battle = scene.getComponentInChildren('EnemyController');
    const { motor, run } = sites;
    const command = files.isFileExist(commandFile) ? files.getStringFromFile(commandFile).trim() : '';
    if (command && command !== lastCommand) {
      const cages = run.sites.filter(p => p.kind === 'cage');
      const pos = command.startsWith('cage') ? cages[Number(command.slice(-1))] :
        run.sites.find(p => p.kind === command);
      if (pos) {
        motor.teleport(pos.x - .4, pos.z);
        if (pos.kind === 'cage') run.bag.gold = run.bag.cageCost;
        lastCommand = command;
      } else if (command === 'guardian-hit' && battle.world.guardian && battle.world.boss.state !== 'intro') {
        const g = battle.world.guardian;
        if (battle.world.hit(g.id, (g.maxHp + g.shield) * 100, motor, 0)) lastCommand = command;
      } else if (command === 'trainer-hit') {
        run.bag.protection = 0;
        if (battle.hurt({ id: -1, kind: 'wild', element: '一般' }, run.bag.maxHp * 100, 'event')) lastCommand = command;
      }
    }
    // Keep random damage out of the scripted walk between the two cage positions.
    if (command !== 'trainer-hit') run.bag.protection = 30;
    const camera = ui.node.getComponent(Canvas).cameraComponent;
    const points = {};
    for (const t of ui.node.getComponentsInChildren(UITransform)) {
      const n = t.node;
      if (!n.activeInHierarchy) continue;
      const actionable = /^(Touch-|Ball-|Continue$|Retry$|Return$|Replay$|Study$|GiveUp$|ExitForest$)/.test(n.name);
      if (!actionable) continue;
      const p = camera.worldToScreen(n.worldPosition);
      points[n.name] = [Math.round(p.x), Math.round(screen.windowSize.height - p.y)];
    }
    console.info('F08_STATE ' + JSON.stringify({ command: lastCommand, panel: ui.overlay?.name ?? null, points,
      gold: run.bag.gold, nearest: run.nearest(motor.x, motor.z)?.kind,
      guardian: battle.world.guardian?.no, boss: battle.world.boss.state,
      cages: run.sites.filter(p => p.kind === 'cage').map(p => ({ cardNo: p.species, used: p.used })) }));
  });
});
