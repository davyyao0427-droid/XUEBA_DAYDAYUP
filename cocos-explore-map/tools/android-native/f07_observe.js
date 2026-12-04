// Loaded only by the instrumented copy of the JSB export (see f07_probe.py).
// Isolate the touch journey from random combat and place a chest within reach after the movement and jump checks.
System.import('cc').then(({ Canvas, Director, director, screen, UITransform }) => {
  let start, chest, offer, countBefore, moved = 0, jumped = false, placed = false, last = 0;
  director.on(Director.EVENT_AFTER_UPDATE, () => {
    const scene = director.getScene();
    const sites = scene?.getComponentInChildren('Interactables');
    const ui = sites?.ui;
    if (!ui?.minimap?.ready) return;
    const { run, motor } = sites;
    if (!chest) {
      // Enemy knockback could otherwise be miscounted as joystick movement.
      scene.getComponentInChildren('EnemyController').enabled = false;
      chest = run.sites.find(s => s.kind === 'chest' && !s.used);
      start = [motor.x, motor.z];
    }
    if (!placed && motor.speed > 0.1) moved = Math.max(moved, Math.hypot(motor.x - start[0], motor.z - start[1]));
    if (!motor.grounded && motor.y > motor.shadowY + 0.08) jumped = true;
    if (jumped && motor.grounded && !placed) {
      motor.teleport(chest.x - 1, chest.z);
      placed = true;
    }
    if (Date.now() - last < 220) return;
    last = Date.now();
    const session = run.session;
    if (!offer && session?.phase === 'reward') {
      offer = session.offers[0].id;
      countBefore = run.bag.stacks.get(offer) ?? 0;
    }
    const camera = ui.node.getComponent(Canvas).cameraComponent;
    const coords = n => {
      const point = camera.worldToScreen(n.worldPosition);
      return [Math.round(point.x), Math.round(screen.windowSize.height - point.y)];
    };
    const controls = {}, buttons = {};
    for (const transform of ui.node.getComponentsInChildren(UITransform)) {
      const n = transform.node;
      if (!n.activeInHierarchy) continue;
      if (n.name.startsWith('Touch-')) controls[n.name.slice(6)] = coords(n);
      if (ui.overlay && n.parent === ui.overlay) buttons[n.name] = coords(n);
    }
    const q = session?.phase === 'quiz' && session.queue.current;
    console.info('F07_STATE ' + JSON.stringify({
      controls, buttons, panel: ui.overlay?.name ?? null, chest: chest.id,
      moved, jumped, placed, used: chest.used, q: q ? { id: q.id, answer: q.answer } : null,
      offer: offer ?? null, collected: offer && run.bag.stacks.get(offer) === countBefore + 1 ? offer : null,
    }));
  });
});
