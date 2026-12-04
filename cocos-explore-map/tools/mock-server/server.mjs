import http from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../build/explore-server', import.meta.url));
const port = Number(process.env.PORT || 8790);
const localCookie = 'ps_session=explore-local';
const loadout = { version: 1, trainer: { id: 'purple', ownedSkins: ['classic', 'knight'], equippedSkin: 'knight' },
  companion: { no: 187 } };
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.ogg': 'audio/ogg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

function reply(req, res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(req.method === 'HEAD' ? undefined : JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405, { Allow: 'GET, HEAD' }).end();
  let url, pathname;
  try {
    url = new URL(req.url, 'http://127.0.0.1:' + port);
    pathname = decodeURIComponent(url.pathname);
  } catch { return res.writeHead(400).end(); }
  if (pathname === '/__mock/login') {
    res.writeHead(303, { 'Set-Cookie': localCookie + '; Path=/; HttpOnly; SameSite=Lax', Location: '/' + url.search });
    return res.end();
  }
  if (pathname === '/api/explore/loadout') {
    // A scenario belongs to the requesting tab. The actual client always uses the contract URL.
    let scenario = url.searchParams.get('scenario');
    if (scenario === null && req.headers.referer) {
      try {
        const page = new URL(req.headers.referer);
        if (page.host === req.headers.host) scenario = page.searchParams.get('scenario');
      } catch { /* A missing page URL selects the ordinary response. */ }
    }
    const loggedIn = (req.headers.cookie ?? '').split(';').some(cookie => cookie.trim() === localCookie);
    if (!loggedIn || scenario === '401') return reply(req, res, 401, { error: 'session_required' });
    if (scenario === '500') return reply(req, res, 500, { error: 'loadout_unavailable' });
    if (scenario === 'bad') return reply(req, res, 200, { version: 1, trainer: null });
    if (scenario === 'unknown') return reply(req, res, 200, { ...loadout, companion: { no: 9999 } });
    return reply(req, res, 200, loadout);
  }
  const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
  if (!file.startsWith(root + path.sep) || pathname.includes('\0')) return res.writeHead(404).end();
  try {
    const info = await stat(file);
    if (!info.isFile()) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream', 'Content-Length': info.size });
    if (req.method === 'HEAD') return res.end();
    const stream = createReadStream(file);
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  } catch { res.writeHead(404).end(); }
});
server.listen(port, '127.0.0.1', () => console.log(`森林实际版  http://localhost:${port}/__mock/login`));
