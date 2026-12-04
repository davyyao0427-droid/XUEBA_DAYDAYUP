import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBalanceServer } from './server.mjs';

export async function startReplayStudy() {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'forest-replay-'));
  let server;
  async function close() {
    try {
      if (server?.listening) await new Promise((resolve, reject) =>
        server.close(error => error ? reject(error) : resolve()));
    } finally { await rm(dataDir, { recursive: true, force: true }); }
  }
  try {
    const projectDir = path.join(dataDir, 'project');
    await mkdir(projectDir);
    const baseline = { version: 1, values: { 'SITES.seedXor': 30634 } };
    await writeFile(path.join(projectDir, 'balance.json'), JSON.stringify(baseline));
    server = await createBalanceServer({ dataDir });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    async function request(route, options) {
      const response = await fetch(origin + route, options);
      if (!response.ok) throw new Error(route + ' ' + response.status + ' ' + await response.text());
      return response;
    }
    await request('/play/', { method: 'HEAD' });
    const { draft } = await (await request('/api/balance/state')).json();
    const prepared = await (await request('/api/balance/draft', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedRevision: draft.revision,
        snapshot: { version: 1, values: { 'SITES.seedXor': 30700 } } }),
    })).json();
    const play = (channel, revision) => origin + '/play/?sprite=174&balance=' + channel + '&revision=' + revision;
    return { a: play('default', prepared.published.revision), b: play('draft', prepared.draft.revision), close };
  } catch (error) { await close(); throw error; }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const study = await startReplayStudy();
  console.log('森林 1234 · 搭档 174\n布局 A  ' + study.a + '\n布局 B  ' + study.b + '\n按 Ctrl+C 结束试玩。');
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, study.close);
}
