import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { createBalanceServer } from '../tools/balance/server.mjs';
import { balanceMapKey, balanceMapName } from '../assets/scripts/core/BalanceMap';

const baseline = { version: 1, values: {} };
const changed = { version: 1, values: { 'MOTOR.walk': 7 } };
const mapChange = { version: 1, values: { 'TERRAIN.minWallLift': 19 } };
const quietly = { catalog: { version: 1, fields: [] },
  inspect: (snapshot: typeof baseline) => ({ ok: snapshot?.version === 1,
    errors: snapshot?.version === 1 ? [] : ['未知版本'], warnings: [], changes: [], metrics: [] }),
  async generate({ outputDir }: {outputDir: string}) {
    const file = path.join(outputDir, 'forest.json'), preview = path.join(outputDir, 'preview.png');
    await writeFile(file, '{"seed":1234}');
    await writeFile(preview, 'map-placeholder');
    return { file, preview, summary: { width: 192 } };
  } };

async function open(dataDir: string) {
  const folder = path.join(dataDir, 'project');
  await mkdir(folder, { recursive: true });
  try { await writeFile(path.join(folder, 'balance.json'), JSON.stringify(baseline), { flag: 'wx' }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const server = await createBalanceServer({ ...quietly, dataDir });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as {port: number};
  const url = 'http://127.0.0.1:' + address.port;
  return {
    url, close: () => new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve())),
    async request(method: string, route: string, data?: unknown, headers?: Record<string, string>) {
      const response = await fetch(url + '/api/balance/' + route, { method,
        body: data === undefined ? undefined : JSON.stringify(data),
        headers: { 'Content-Type': 'application/json', ...headers } });
      return { status: response.status, data: await response.json() };
    }
  };
}

test('only changed terrain controls determine a baked map identity, independent of order', () => {
  const key = balanceMapKey({ 'TERRAIN.maxWallLift': 25, 'TERRAIN.minWallLift': 16 });
  assert.equal(key, balanceMapKey({ 'MOTOR.walk': 7, 'TERRAIN.minWallLift': 16, 'TERRAIN.maxWallLift': 25 }));
  assert.equal(balanceMapName(balanceMapKey({ 'TERRAIN.walkLimit': 96 })), 'forest_1234_third');
  assert.match(balanceMapName(key), /^forest_balance_[0-9a-f]{8}$/);
});

test('draft, project default and historical restore survive a restart; simultaneous edits conflict', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'forest-balance-api-'));
  let app = await open(dir);
  try {
    assert.equal((await app.request('GET', 'state')).data.published.revision, 0);
    const attempts = await Promise.all([0, 1].map(() => app.request('PUT', 'draft', { expectedRevision: 0, snapshot: changed })));
    assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409]);
    assert.deepEqual((await app.request('GET', 'launch/draft?revision=1')).data.snapshot, changed);
    assert.deepEqual((await app.request('GET', 'launch/default')).data.snapshot, baseline);
    assert.equal((await app.request('GET', 'launch/draft?revision=0')).status, 409);
    assert.equal((await app.request('PUT', 'draft', {expectedRevision: 1, snapshot: {version: 2, values: {}}})).status, 422);
    assert.equal((await app.request('POST', 'publish', {expectedRevision: 1, expectedPublishedRevision: 0})).status, 200);
    assert.deepEqual(JSON.parse(await readFile(path.join(dir, 'project/balance.json'), 'utf8')), changed);
    await app.close();
    app = await open(dir);
    assert.deepEqual((await app.request('GET', 'launch/default')).data.snapshot, changed);
    const restored = await app.request('POST', 'rollback', {revision: 0, expectedPublishedRevision: 1});
    assert.deepEqual(restored.data.history.map(h => h.revision), [2, 1, 0]);
    assert.deepEqual(restored.data.published.snapshot, baseline);
    assert.deepEqual(restored.data.draft.snapshot, baseline);
    assert.equal(restored.data.published.restoredFrom, 0);
    assert.equal((await app.request('POST', 'rollback', {revision: 0, expectedPublishedRevision: 0})).status, 409);
  } finally { await app.close(); await rm(dir, {recursive: true, force: true}); }
});

test('local write endpoints require a local Host, same origin and JSON; filesystem is restricted', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'forest-balance-origin-'));
  const app = await open(dir);
  try {
    const input = { expectedRevision: 0, snapshot: changed };
    assert.equal((await app.request('PUT', 'draft', input, { Origin: 'https://other.invalid' })).status, 403);
    assert.equal((await app.request('PUT', 'draft', input, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    assert.equal((await app.request('PUT', 'draft', input, { 'Content-Type': 'text/plain' })).status, 415);
    const blockedHost = await new Promise<number | undefined>((resolve, reject) => {
      http.get(app.url + '/api/balance/state', { headers: { Host: 'remote.invalid' } }, res => {
        res.resume(); resolve(res.statusCode);
      }).on('error', reject);
    });
    assert.equal(blockedHost, 403);
    const inaccessible = await fetch(app.url + '/package.json');
    assert.equal(inaccessible.status, 404);
    await assert.rejects(createBalanceServer({ ...quietly, dataDir: dir }), /另一实例/);
  } finally { await app.close(); await rm(dir, {recursive: true, force: true}); }
});

test('terrain edits require matching generated map, reusable by draft, both launches and later rollback', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'forest-balance-map-'));
  const app = await open(dir);
  try {
    const base = await app.request('POST', 'map', { expectedRevision: 0 });
    assert.equal(base.data.summary.width, 192);
    assert.ok(base.data.summary.reachable > 0);
    await app.request('PUT', 'draft', { snapshot: mapChange, expectedRevision: 0 });
    assert.equal((await app.request('GET', 'launch/draft')).status, 422);
    assert.equal((await app.request('POST', 'publish', { expectedRevision: 1, expectedPublishedRevision: 0 })).status, 422);
    const preview = await app.request('POST', 'map', { expectedRevision: 1 });
    assert.equal(preview.data.summary.width, 192);
    assert.equal(await (await fetch(app.url + preview.data.previewUrl)).text(), 'map-placeholder');
    const draft = (await app.request('GET', 'launch/draft')).data;
    const forest = await (await fetch(app.url + draft.mapUrl)).json();
    assert.equal(forest.balanceMapKey, balanceMapKey(mapChange.values));
    assert.equal((await app.request('POST', 'publish', { expectedRevision: 1, expectedPublishedRevision: 0 })).status, 200);
    assert.equal((await app.request('GET', 'launch/default')).data.mapUrl, draft.mapUrl);
    await app.request('POST', 'rollback', { revision: 0, expectedPublishedRevision: 1 });
    await app.request('POST', 'rollback', { revision: 1, expectedPublishedRevision: 2 });
    assert.equal((await app.request('GET', 'launch/default')).data.mapUrl, draft.mapUrl);
    assert.deepEqual(JSON.parse(await readFile(path.join(dir, 'project/balance.json'), 'utf8')), mapChange);
  } finally { await app.close(); await rm(dir, {recursive: true, force: true}); }
});

test('external project edits while running preserve a dirty draft and reject stale publish and rollback', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'forest-balance-external-'));
  const app = await open(dir);
  try {
    const file = path.join(dir, 'project/balance.json');
    const external = { version: 1, values: { 'MOTOR.walk': 8 } };
    await app.request('PUT', 'draft', { expectedRevision: 0, snapshot: changed });
    await writeFile(file, JSON.stringify(external));
    const attempt = await app.request('POST', 'publish', { expectedRevision: 1, expectedPublishedRevision: 0 });
    assert.equal(attempt.status, 409);
    const observed = (await app.request('GET', 'state')).data;
    assert.deepEqual(observed.draft.snapshot, changed);
    assert.deepEqual(observed.published.snapshot, external);
    assert.equal(observed.history[0].reason, 'project');
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), external);
    assert.equal((await app.request('POST', 'rollback', { revision: 0, expectedRevision: 1, expectedPublishedRevision: 0 })).status, 409);
    assert.equal((await app.request('POST', 'publish', { expectedRevision: 1, expectedPublishedRevision: 1 })).status, 200);
    await writeFile(file, JSON.stringify(baseline));
    const clean = (await app.request('GET', 'state')).data;
    assert.deepEqual(clean.draft.snapshot, baseline);
    assert.equal(clean.draft.revision, 2);
    assert.deepEqual(clean.history.map(v => v.reason), ['project','publish','project','initial']);
  } finally { await app.close(); await rm(dir, {recursive: true, force: true}); }
});

test('recovery of an interrupted publication keeps a newer external configuration', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'forest-balance-recovery-'));
  let app = await open(dir);
  try {
    await app.request('PUT', 'draft', { expectedRevision: 0, snapshot: changed });
    await app.close();
    const stored = JSON.parse(await readFile(path.join(dir, 'state.json'), 'utf8'));
    stored.history.push({ revision: 1, time: new Date().toISOString(), reason: 'publish', snapshot: changed });
    await writeFile(path.join(dir, 'pending.json'), JSON.stringify(stored));
    const file = path.join(dir, 'project/balance.json');
    const external = {version:1, values:{'MOTOR.walk':9}};
    await writeFile(file, JSON.stringify(external));
    app = await open(dir);
    const recovered = (await app.request('GET', 'state')).data;
    assert.equal(recovered.published.reason, 'project');
    assert.deepEqual(recovered.published.snapshot, external);
    assert.deepEqual(recovered.draft.snapshot, changed);
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), external);
    await assert.rejects(readFile(path.join(dir, 'pending.json')), {code:'ENOENT'});
  } finally { await app.close(); await rm(dir, {recursive: true, force: true}); }
});
