import http from 'node:http';
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { acquireStore, openBalanceStore, problem } from './store.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const publicDir = path.join(root, 'tools/balance/public');
const mockDir = path.join(root, 'build/explore-mock');
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.wasm': 'application/wasm', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ogg': 'audio/ogg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.bin': 'application/octet-stream',
};

async function body(req) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json')
    throw problem(415, '请用 application/json 提交');
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 512 * 1024) throw problem(413, '提交的配置超过 512 KiB');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* Report JSON and shape errors through the same field. */ }
  throw problem(400, '请提交有效的 JSON 对象');
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

async function sendFile(req, res, file) {
  const info = await stat(file);
  if (!info.isFile()) throw problem(404, '文件不存在');
  res.writeHead(200, { 'Content-Type': mime[path.extname(file)] ?? 'application/octet-stream',
    'Content-Length': info.size });
  if (req.method === 'HEAD') return res.end();
  const stream = createReadStream(file);
  res.once('close', () => stream.destroy());
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

async function staticFile(req, res, base, pathname) {
  const file = await realpath(path.join(base, pathname || 'index.html'));
  if (!file.startsWith(base + path.sep)) throw problem(404, '文件不存在');
  await sendFile(req, res, file);
}

export async function createBalanceServer(options = {}) {
  let { catalog, inspect, generate } = options;
  if (!catalog || !inspect) {
    const api = await import('./catalog.mjs');
    catalog ??= api.getCatalog();
    inspect ??= (snapshot, against) => {
      const result = api.validateSnapshot(snapshot);
      if (against) {
        const baseline = api.validateSnapshot(against);
        if (!baseline.ok) return { ...baseline, changes: [], metrics: [] };
      }
      return result.ok ? { ...result, ...api.describeChanges(snapshot, against), effective: api.resolveValues(snapshot) }
        : { ...result, changes: [], metrics: [] };
    };
  }
  if (!generate) ({ generateDraftMap: generate } = await import('./map.mjs'));
  const release = acquireStore(options.dataDir);
  let store;
  try { store = await openBalanceStore({ dataDir: options.dataDir, inspect, generate }); }
  catch (error) { release(); throw error; }
  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    try {
      const port = req.socket.localPort;
      const expected = ['127.0.0.1:' + port, 'localhost:' + port];
      if (!expected.includes(req.headers.host)) throw problem(403, '必须从本机工作台访问');
      const origin = 'http://' + req.headers.host;
      const sameOrigin = !req.headers.origin || req.headers.origin === origin;
      const url = new URL(req.url, origin);
      let pathname;
      try { pathname = decodeURIComponent(url.pathname); }
      catch { throw problem(400, '无效的地址'); }
      if (url.origin !== origin || pathname.includes('\0') || pathname.includes('\\')) throw problem(400, '无效的地址');
      if (pathname.startsWith('/api/balance/')) {
        if (!sameOrigin || req.headers['sec-fetch-site'] === 'cross-site') throw problem(403, '仅允许工作台同源访问');
        const action = pathname.slice('/api/balance/'.length);
        if (req.method === 'GET') {
          if (action === 'catalog') return json(res, 200, catalog);
          if (action === 'state') return json(res, 200, await store.state());
          const launch = /^launch\/(draft|default|published)$/.exec(action);
          if (launch) {
            const revision = url.searchParams.get('revision');
            return json(res, 200, await store.launch(launch[1], revision === null ? undefined : Number(revision)));
          }
          const map = /^map\/(default|base|[a-f0-9]{64})\/(preview\.png|forest\.json)$/.exec(action);
          if (map) return await sendFile(req, res, await store.mapFile(map[1], map[2]));
        }
        if (req.method === 'PUT' && action === 'draft') return json(res, 200, await store.save(await body(req)));
        if (req.method === 'POST') {
          if (action === 'inspect') {
            const input = await body(req);
            return json(res, 200, await store.inspect(input.snapshot, input.against));
          }
          if (action === 'map') return json(res, 200, await store.preview(await body(req)));
          if (action === 'publish') return json(res, 200, await store.publish(await body(req)));
          if (action === 'rollback') return json(res, 200, await store.rollback(await body(req)));
        }
        throw problem(404, '接口或请求方法不存在');
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw problem(405, '此地址只接受读取');
      if (pathname === '/favicon.ico') return res.writeHead(204).end();
      if (pathname === '/forest.png') return await sendFile(req, res, path.join(root, 'docs/screens/M03_ridge.png'));
      if (pathname === '/play') { res.writeHead(302, { Location: '/play/' + url.search }); return res.end(); }
      if (pathname.startsWith('/play/')) {
        try { return await staticFile(req, res, mockDir, pathname.slice(6)); }
        catch (error) {
          if (error.code === 'ENOENT' && (pathname === '/play/' || pathname === '/play/index.html'))
            throw problem(503, '请先运行 node tools/codex/build-web.mjs mock，再启动试玩');
          throw error;
        }
      }
      return await staticFile(req, res, publicDir, pathname.slice(1));
    } catch (error) {
      if (res.headersSent) return res.destroy();
      const status = error.status || (error.code === 'ENOENT' || error.code === 'ENOTDIR' ? 404 : 500);
      if (status >= 500) console.error('数值工作台', error.message);
      json(res, status, { error: status === 404 && !error.status ? '文件不存在' : error.message });
    }
  });
  server.once('close', release);
  server.once('error', () => { if (!server.listening) release(); });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.BALANCE_PORT ?? 8788);
  const server = await createBalanceServer({ dataDir: process.env.BALANCE_DATA_DIR });
  server.on('error', error => { console.error('工作台启动失败。' + error.message); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () =>
    console.log('森林数值工作台  http://127.0.0.1:' + server.address().port + '/'));
}
