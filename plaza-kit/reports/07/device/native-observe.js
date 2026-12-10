// Test-only observer for the running native game. All touches still go through Android.
System.import('cc').then(({ director, Director, Label, screen, UITransform, Vec3 }) => {
    let frames = 0, emitted = 0, fractional = 0, changes = 0, lastPose;
    const attempts = [];
    const xhrOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
        if (method === 'POST' && url.endsWith('/api/plaza/join')) attempts.push(Date.now());
        return xhrOpen.call(this, method, url, ...rest);
    };
    director.on(Director.EVENT_AFTER_DRAW, () => {
        frames++;
        const scene = director.getScene();
        const flow = scene?.getComponentInChildren('PlazaFlow');
        const ui = scene?.getComponentInChildren('PlazaUI');
        const forest = scene?.getComponentInChildren('Interactables');
        const actors = flow?.actors?.actors;
        if (actors?.size === 2) {
            const peer = [...actors.values()].find(a => a.player.slot !== flow.self?.slot);
            if (peer) {
                const pos = [peer.leader.x, peer.leader.z];
                if (lastPose && Math.hypot(pos[0]-lastPose[0], pos[1]-lastPose[1]) > 0.00001) {
                    changes++;
                    if (pos.some(v => Math.abs(v*100-Math.round(v*100)) > 1e-4)) fractional++;
                }
                lastPose = pos;
            }
        }
        if (Date.now()-emitted < 280) return;
        emitted=Date.now();
        const dialog = ui?.dialog?.getComponentsInChildren(Label).map(l => l.string) ?? [];
        const state = {
            frames, now: emitted, attempts, fractional, changes, count: ui?.count?.string, actors: actors?.size,
            rendered: actors ? [...actors.values()].filter(a => a.trainer.animation && a.pet.animation && a.present).length : 0,
            pose: flow?.world?.pose, slot: flow?.self?.slot, dialog,
            reconnect: ui?.reconnecting?.active ?? false, forest: !!forest?.ui?.minimap?.ready, points: {},
        };
        if (actors?.size === 20) {
            const cam = flow.world.camera;
            const pos = new Vec3(), projected = new Vec3();
            const inside = (body, origin) => {
                const atlas = flow.actors.atlases.get(body.key);
                if (!atlas || !body.animation) return false;
                for (const height of [0, atlas.sheet.anchor[1]*atlas.sheet.metresPerPixel]) {
                    cam.worldToScreen(pos.set(origin.x,origin.y+height,origin.z),projected);
                    if (projected.z<0 || projected.z>1 || projected.x<0 || projected.y<0 ||
                        projected.x>=cam.camera.width || projected.y>=cam.camera.height) return false;
                }
                return true;
            };
            const present=[...actors.values()].filter(a=>a.present && a.alpha>=.999);
            state.visibleTrainers=present.filter(a=>inside(a.trainer,a.leader)).length;
            state.visiblePets=present.filter(a=>inside(a.pet,a.follow)).length;
            state.cameraDistance=flow.world.rig.distance;
            state.cameraPitch=flow.world.rig.pitch;
        }
        if (ui) {
            for (const item of ui.node.getComponentsInChildren(UITransform)) {
                const n=item.node;
                if (n.activeInHierarchy && ['Touch-move','startForest','retry'].includes(n.name)) {
                    const p=ui.camera.worldToScreen(n.worldPosition);
                    state.points[n.name]=[Math.round(p.x),Math.round(screen.windowSize.height-p.y)];
                }
            }
        }
        console.info('PLAZA07_OBS '+JSON.stringify(state));
    });
});
