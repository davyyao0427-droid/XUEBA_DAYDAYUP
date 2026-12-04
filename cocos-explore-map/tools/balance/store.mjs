import { createHash, randomUUID } from 'node:crypto';
import { linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { balanceMapKey, balanceMapName } from '../../assets/scripts/core/BalanceMap.ts';

const project = fileURLToPath(new URL('../../', import.meta.url));
const originalConfig = path.join(project, 'assets/resources/config/balance.json');
const originalPreview = path.join(project, 'docs/map-preview.png');
const projectMaps = path.join(project, 'assets/resources/maps');
const blank = { version: 1, values: {} };
const timestamp = () => new Date().toISOString();
const readJson = async file => JSON.parse(await readFile(file, 'utf8'));

export function problem(status, message) {
  return Object.assign(new Error(message), { status });
}

async function readOptional(file) {
  try { return await readJson(file); }
  catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
}

async function writeJson(file, data) {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', flush: true });
    await rename(temp, file);
  } finally { await rm(temp, { force: true }); }
}

function checkRevision(expected, current, subject) {
  if (!Number.isSafeInteger(expected)) throw problem(400, '缺少有效的' + subject + '版本号');
  if (expected !== current) throw problem(409, subject + '已更新，请刷新后再操作');
}

function mapToken(key) {
  return createHash('sha256').update(key).digest('hex');
}

// The loopback port can be changed. Keep two processes from owning the same history.
export function acquireStore(dataDir) {
  const dir = dataDir || path.join(project, 'local/balance');
  mkdirSync(dir, { recursive: true });
  const owner = { pid: process.pid, id: randomUUID() };
  const lock = path.join(dir, 'owner.lock'), candidate = path.join(dir, owner.id + '.lock');
  writeFileSync(candidate, JSON.stringify(owner), { flag: 'wx' });
  try {
    for (;;) {
      try { linkSync(candidate, lock); break; }
      catch (error) {
        if (error.code !== 'EEXIST') throw error;
        const previous = JSON.parse(readFileSync(lock, 'utf8'));
        try { process.kill(previous.pid, 0); }
        catch (probe) {
          if (probe.code !== 'ESRCH') throw probe;
          if (JSON.parse(readFileSync(lock, 'utf8')).id === previous.id) rmSync(lock);
          continue;
        }
        throw problem(409, '这套工作台数据正由另一实例使用，进程号 ' + previous.pid);
      }
    }
  } finally { rmSync(candidate, { force: true }); }
  return () => {
    try { if (JSON.parse(readFileSync(lock, 'utf8')).id === owner.id) rmSync(lock); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  };
}

/** A single workbench owns this directory. API requests are serialized through the store. */
export async function openBalanceStore(options) {
  const { dataDir, inspect, generate } = options;
  const dir = dataDir || path.join(project, 'local/balance');
  const configFile = dataDir ? path.join(dir, 'project/balance.json') : originalConfig;
  const mapsDir = dataDir ? path.join(dir, 'project/maps') : projectMaps;
  const stateFile = path.join(dir, 'state.json');
  const pendingFile = path.join(dir, 'pending.json');
  const folder = token => path.join(dir, 'maps', token);
  const baseMap = path.join(projectMaps, 'forest_1234_third.json');
  let state;

  function normalize(snapshot) {
    const result = inspect(snapshot);
    if (!result.ok) throw problem(422, result.errors.join('；'));
    return { version: 1, values: Object.fromEntries(Object.entries(snapshot.values)
      .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) };
  }

  async function readProjectSnapshot(known) {
    const raw = await readOptional(configFile) ?? await readJson(originalConfig);
    return known && JSON.stringify(raw) === JSON.stringify(known) ? known : normalize(raw);
  }

  async function reconcileProject(snapshot) {
    const current = state.history.at(-1);
    const incoming = snapshot ?? await readProjectSnapshot(current.snapshot);
    if (JSON.stringify(current.snapshot) === JSON.stringify(incoming)) return;
    // A clean draft follows a source checkout. An unfinished draft keeps its own numbers for review.
    const time = timestamp();
    const draft = JSON.stringify(state.draft.snapshot) === JSON.stringify(current.snapshot)
      ? { revision: state.draft.revision + 1, time, snapshot: incoming } : state.draft;
    const version = { revision: current.revision + 1, time, reason: 'project', snapshot: incoming };
    const next = { draft, history: [...state.history, version] };
    await writeJson(stateFile, next);
    state = next;
  }

  async function putPublished(next, recovering = false) {
    const version = next.history.at(-1);
    const snapshot = version.snapshot;
    const key = balanceMapKey(snapshot.values);
    if (key !== '[]') {
      const fileName = balanceMapName(key) + '.json';
      const destination = path.join(mapsDir, fileName);
      let existing = await readOptional(destination);
      if (existing?.balanceMapKey !== undefined && existing.balanceMapKey !== key)
        throw problem(409, '地图文件标识冲突，请保留现有资源');
      if (!existing) {
        existing = await readOptional(path.join(folder(mapToken(key)), 'forest.json'))
          ?? (dataDir ? await readOptional(path.join(projectMaps, fileName)) : undefined);
        if (existing?.balanceMapKey !== key) throw problem(422, '请先为这套参数生成地图，核对预览后再采用');
        await writeJson(destination, existing);
      }
      if (existing.balanceMapKey !== key) throw problem(409, '地图参数签名与已生成文件不同');
    }
    // Publish the configuration only after every referenced immutable map exists.
    const previous = next.history.at(-2)?.snapshot ?? blank;
    const disk = await readProjectSnapshot(previous);
    if (JSON.stringify(disk) !== JSON.stringify(previous) && JSON.stringify(disk) !== JSON.stringify(snapshot)) {
      // Another tool changed the tracked file after this request (or while this process was stopped).
      await rm(pendingFile, { force: true });
      await reconcileProject(disk);
      if (recovering) return;
      throw problem(409, '项目配置已在工作台外更改，请核对最新默认值后再操作');
    }
    if (JSON.stringify(disk) !== JSON.stringify(snapshot)) await writeJson(configFile, snapshot);
    await writeJson(stateFile, next);
    await rm(pendingFile, { force: true });
    state = next;
  }

  state = await readOptional(stateFile);
  const projectSnapshot = await readProjectSnapshot(state?.history.at(-1)?.snapshot);
  if (!state) {
    const time = timestamp();
    const history = [{ revision: 0, time, reason: 'initial', snapshot: blank }];
    if (Object.keys(projectSnapshot.values).length) history.push({ revision: 1, time, reason: 'project', snapshot: projectSnapshot });
    state = { draft: { revision: 0, time, snapshot: projectSnapshot }, history };
    await writeJson(stateFile, state);
  }
  const pending = await readOptional(pendingFile);
  if (pending) await putPublished(pending, true);
  await reconcileProject();

  function visible() {
    return { published: state.history.at(-1), draft: state.draft, history: [...state.history].reverse() };
  }

  async function mapInfo(snapshot) {
    const key = balanceMapKey(snapshot.values);
    if (key === '[]') return { key, token: 'base', map: baseMap, preview: originalPreview };
    const token = mapToken(key), root = folder(token);
    const info = await readOptional(path.join(root, 'info.json'));
    return { key, token, map: path.join(root, 'forest.json'), preview: path.join(root, 'preview.png'), info };
  }

  async function ensureMap(snapshot) {
    const found = await mapInfo(snapshot);
    if (!found.info && found.token !== 'base') {
      const root = folder(found.token), temp = root + '.' + randomUUID();
      await mkdir(temp, { recursive: true });
      try {
        const result = await generate({ values: snapshot.values, outputDir: temp });
        const map = await readJson(result.file);
        await writeJson(path.join(temp, 'forest.json'), { ...map, balanceMapKey: found.key });
        if (path.resolve(result.preview) !== path.resolve(temp, 'preview.png'))
          await rename(result.preview, path.join(temp, 'preview.png'));
        await stat(path.join(temp, 'preview.png'));
        await writeJson(path.join(temp, 'info.json'), { summary: result.summary });
        await rename(temp, root);
      } finally { await rm(temp, { recursive: true, force: true }); }
    }
    return mapInfo(snapshot);
  }

  async function checkPrepared(snapshot) {
    const found = await mapInfo(snapshot);
    if (!found.info && found.token !== 'base') {
      const publishedPath = path.join(mapsDir, balanceMapName(found.key) + '.json');
      const map = await readOptional(publishedPath) ??
        (dataDir ? await readOptional(path.join(projectMaps, path.basename(publishedPath))) : undefined);
      if (map?.balanceMapKey !== found.key) throw problem(422, '请先生成地图，并查看连通性和俯视预览');
    }
  }

  async function publishVersion(snapshot, reason, restoredFrom) {
    await checkPrepared(snapshot);
    const current = state.history.at(-1);
    const record = { revision: current.revision + 1, time: timestamp(), reason, snapshot };
    if (restoredFrom !== undefined) record.restoredFrom = restoredFrom;
    const draft = reason === 'rollback' && JSON.stringify(state.draft.snapshot) === JSON.stringify(current.snapshot)
      ? { revision: state.draft.revision + 1, time: record.time, snapshot } : state.draft;
    const next = { draft, history: [...state.history, record] };
    // Write-ahead record makes configuration + history reproducible if interrupted between renames.
    await writeJson(pendingFile, next);
    await putPublished(next);
    return visible();
  }

  let queue = Promise.resolve();
  async function serial(action) {
    const result = queue.then(async () => {
      const pending = await readOptional(pendingFile);
      if (pending) await putPublished(pending, true);
      await reconcileProject();
      return action();
    });
    queue = result.catch(() => {});
    return result;
  }

  return {
    state: () => serial(visible),
    inspect: (snapshot, against) => serial(() => inspect(snapshot, against ?? state.history.at(-1).snapshot)),
    save: ({ snapshot, expectedRevision }) => serial(async () => {
      checkRevision(expectedRevision, state.draft.revision, '草稿');
      const draft = { revision: state.draft.revision + 1, time: timestamp(), snapshot: normalize(snapshot) };
      const next = { ...state, draft };
      await writeJson(stateFile, next);
      state = next;
      return visible();
    }),
    publish: ({ expectedRevision, expectedPublishedRevision }) => serial(() => {
      checkRevision(expectedRevision, state.draft.revision, '草稿');
      checkRevision(expectedPublishedRevision, state.history.at(-1).revision, '默认配置');
      return publishVersion(normalize(state.draft.snapshot), 'publish');
    }),
    rollback: ({ revision, expectedPublishedRevision, expectedRevision }) => serial(() => {
      if (expectedRevision !== undefined) checkRevision(expectedRevision, state.draft.revision, '草稿');
      checkRevision(expectedPublishedRevision, state.history.at(-1).revision, '默认配置');
      const selected = state.history.find(x => x.revision === revision);
      if (!selected) throw problem(404, '历史版本不存在');
      return publishVersion(normalize(selected.snapshot), 'rollback', revision);
    }),
    preview: ({ expectedRevision }) => serial(async () => {
      checkRevision(expectedRevision, state.draft.revision, '草稿');
      const found = await ensureMap(state.draft.snapshot);
      const map = !found.info ? await readJson(baseMap) : undefined;
      const baseline = map && { width: map.crop.walkLim * 2, ponds: map.ponds.length,
        seed: map.seed, routeInside: true, completePonds: map.ponds.filter(p => p.coverage === 'complete').length,
        reachable: map.connectivity.reachableAfter, walkable: map.connectivity.total,
        reachablePercent: 100 * map.connectivity.reachableAfter / map.connectivity.total,
        ramps: map.connectivity.ramps.length, largestRemaining: map.connectivity.largestRemaining };
      return { revision: state.draft.revision, summary: found.info?.summary ?? baseline,
        previewUrl: '/api/balance/map/' + found.token + '/preview.png' };
    }),
    launch: (channel, expected) => serial(async () => {
      const selection = channel === 'draft' ? state.draft : state.history.at(-1);
      if (expected !== undefined) checkRevision(expected, selection.revision, '试玩配置');
      await checkPrepared(selection.snapshot);
      const found = await mapInfo(selection.snapshot);
      return { revision: selection.revision, snapshot: selection.snapshot, ...(found.token !== 'base' ?
        { mapUrl: '/api/balance/map/' + found.token + '/forest.json' } : {}) };
    }),
    mapFile: (token, type) => serial(async () => {
      if (token === 'default') token = (await mapInfo(state.history.at(-1).snapshot)).token;
      if (token === 'base') return type === 'preview.png' ? originalPreview : baseMap;
      if (!/^[a-f0-9]{64}$/.test(token)) throw problem(404, '地图不存在');
      const localFile = path.join(folder(token), type);
      try { await stat(localFile); return localFile; }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      for (const version of [state.draft, ...state.history].reverse()) {
        const key = balanceMapKey(version.snapshot.values);
        if (mapToken(key) !== token) continue;
        // A checkout may already contain an adopted map without the local preview cache.
        if (type === 'preview.png') return (await ensureMap(version.snapshot)).preview;
        const name = balanceMapName(key) + '.json';
        const candidate = path.join(mapsDir, name);
        try { await stat(candidate); return candidate; }
        catch (error) { if (error.code !== 'ENOENT' || !dataDir) throw error; }
        return path.join(projectMaps, name);
      }
      throw problem(404, '地图不存在');
    }),
  };
}
