// Read the actual menu preview in an isolated Chromium session served by serve.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = fileURLToPath(new URL('../../', import.meta.url));
const inputs = JSON.parse(fs.readFileSync(path.join(root, 'tools/codex/inputs.json'), 'utf8'));
const { chromium } = createRequire(import.meta.url)(path.resolve(root, inputs.playwright.path));
const { values } = parseArgs({ options: { chromium: { type: 'string' } } });
const atlas = JSON.parse(fs.readFileSync(path.join(root, 'assets/resources/textures/forest/atlas.json'), 'utf8'));
const origin = 'http://127.0.0.1:8771';

function readTerrain(atlas) {
  const menu = globalThis.pokebonkApp.menuScene;
  const t = menu.terrain;
  if (menu.biome !== 'forest' || t.biome.id !== 'forest' || t.seed !== 1234) {
    throw new Error(`Expected forest/1234, found ${menu.biome}/${t.seed}`);
  }
  const pack = (array) => {
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    let binary = '';
    for (let at = 0; at < bytes.length; at += 8192) {
      binary += String.fromCharCode(...bytes.subarray(at, at + 8192));
    }
    return { type: array.constructor.name, length: array.length, base64: btoa(binary) };
  };
  const { iPos, iSize, iUV } = t.env.mesh.geometry.attributes;
  const rects = new Map(Object.entries(atlas.sprites).map(([kind, { x, y, w, h }]) =>
    [[x, y, w, h].join(','), kind]));
  const props = [];
  const unknownUvs = {};
  const count = t.env.mesh.count;
  if (![iPos, iSize, iUV].every(a => a.count === count && a.itemSize === 4)) {
    throw new Error('The preview is missing prop instance attributes');
  }
  for (let i = 0; i < count; i++) {
    const uv = [iUV.getX(i), iUV.getY(i), iUV.getZ(i), iUV.getW(i)];
    const rect = [Math.round(Math.min(uv[0], uv[2]) * atlas.w), Math.round((1 - uv[3]) * atlas.h),
      Math.round(Math.abs(uv[2] - uv[0]) * atlas.w), Math.round((uv[3] - uv[1]) * atlas.h)];
    const kind = rects.get(rect.join(',')) ?? null;
    if (kind === null) unknownUvs[rect] = (unknownUvs[rect] ?? 0) + 1;
    props.push({ kind, x: iPos.getX(i), y: iPos.getY(i), z: iPos.getZ(i), sway: iPos.getW(i),
      w: iSize.getX(i), h: iSize.getY(i), pixelScale: iSize.getZ(i), dip: iSize.getW(i), uv });
  }
  if (t.heights.length !== (t.res + 1) ** 2 || t.pathMask.length !== t.heights.length) {
    throw new Error('The preview has incomplete terrain arrays');
  }
  // Sample the native generator at the source vertices for the crop's border.
  const wallNoise = new Float32Array(t.heights.length);
  for (let z = 0; z <= t.res; z++) {
    for (let x = 0; x <= t.res; x++) {
      wallNoise[t.idx(x, z)] = t.noise.get((x * t.cell - t.world / 2) * 0.05,
        (z * t.cell - t.world / 2) * 0.05);
    }
  }
  const routes = t.educationAdventureRoutes;
  return {
    exportedAt: new Date().toISOString(), url: location.href, biome: menu.biome, seed: t.seed,
    world: t.world, res: t.res, cell: t.cell, play: t.play, walkLim: t.play - 2,
    spawn: [t.spawn.x, t.spawn.y, t.spawn.z],
    heights: pack(t.heights), pathMask: pack(t.pathMask), wallNoise: pack(wallNoise),
    ponds: t.ponds, colliders: t.colliders, landmarks: t.landmarks, massifs: t.massifs,
    educationAdventureRoutes: routes ? { nodes: routes.nodes.map(({ key, label, x, z }) =>
      ({ id: key, name: label, x, z })), paths: routes.paths.map(line => line.map(p => [p.x, p.z])) } : null,
    lighting: { sunDir: [0.45, 0.8, 0.35], sunColor: '#' + t.biome.sun.toString(16).padStart(6, '0').toUpperCase(),
      fog: [t.biome.fogNear, t.biome.fogFar] },
    props, unknownUvs, lengths: { heights: t.heights.length, pathMask: t.pathMask.length,
      paintedPathCells: t.pathMask.reduce((n, v) => n + Number(v > 0), 0),
      iPos: iPos.array.length, iSize: iSize.array.length, iUV: iUV.array.length, props: count,
      ponds: t.ponds.length, colliders: t.colliders.length, landmarks: t.landmarks.length, massifs: t.massifs.length }
  };
}

const browser = await chromium.launch({
  executablePath: values.chromium, headless: true,
  args: ['--enable-unsafe-swiftshader', '--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']
});
try {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 800, height: 520 } });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  await context.routeWebSocket('**/*', socket => socket.close());
  const page = await context.newPage();
  await page.goto(origin + '/game.html?lang=zh', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => globalThis.pokebonkApp?.menuScene, undefined, { timeout: 45_000 });
  await page.evaluate(() => {
    const menu = globalThis.pokebonkApp.menuScene;
    menu.setBiome('forest');
    menu.setView('maps');
  });
  await page.waitForFunction(() => globalThis.pokebonkApp?.menuScene?.terrain?.env?.mesh?.count > 0,
    undefined, { timeout: 60_000 });
  const raw = await page.evaluate(readTerrain, atlas);
  const response = await context.request.post(origin + '/__export?name=forest_1234_raw', { data: raw });
  if (!response.ok()) throw new Error(`Local export failed: HTTP ${response.status()}`);
  console.log(JSON.stringify({ file: (await response.json()).file, biome: raw.biome, seed: raw.seed,
    ...raw.lengths, unknownUvs: raw.unknownUvs }, null, 2));
} finally {
  await browser.close();
}
