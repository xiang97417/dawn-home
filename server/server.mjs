// 《曙光家園》 standalone server: serves the game + co-op room API.
// Zero dependencies (Node >= 18). Independent from 星月 — own service.
//   GET  /                              game (index.html)
//   GET  /api/room/:code/events         SSE stream (join/leave/state/build)
//   POST /api/room/:code/state          player messages
//   POST /api/auth/register|login|logout  account (scrypt + token)
//   GET|PUT /api/save                   cloud save (Bearer, newest-wins)
//   GET  /health
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, resolve, sep, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRooms } from './rooms.mjs';
import { createAccounts } from './accounts.mjs';

const GAME_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
};
// Only game assets are public; server code / docs / dotfiles are not.
const PUBLIC_FILES = new Set(['index.html', 'game.js', 'style.css', 'config.js', 'manifest.webmanifest', 'sw.js']);
const isPublic = (rel) => PUBLIC_FILES.has(rel)
  || (rel.startsWith('vendor/') && !rel.includes('..'))
  || (rel.startsWith('assets/') && !rel.includes('..'));

export function createApp(options = {}) {
  const rooms = createRooms();
  const accounts = createAccounts(options.accounts);

  async function serveStatic(req, res, pathname) {
    let rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1));
    if (rel.endsWith('/')) rel += 'index.html';
    if (!isPublic(rel)) return false;
    const file = resolve(GAME_DIR, rel);
    if (!file.startsWith(GAME_DIR + sep)) return false;
    try {
      const data = await readFile(file);
      const noCache = !rel.startsWith('vendor/');
      res.writeHead(200, {
        'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
        'Cache-Control': noCache ? 'no-cache' : 'public, max-age=86400',
      });
      res.end(req.method === 'HEAD' ? undefined : data);
      return true;
    } catch { return false; }
  }

  async function handler(req, res) {
    const url = new URL(req.url, 'http://localhost');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    // Game may be hosted separately from this API (config.js serverUrl).
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,OPTIONS');
    res.setHeader('Access-Control-Max-Age', '86400');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    try {
      if (url.pathname.startsWith('/api/')) {
        if (await accounts.handle(req, res, url)) return;
        if (await rooms.handle(req, res, url)) return;
        res.writeHead(404, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'route not found' }));
      }
      if (url.pathname === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify({ ok: true, game: 'dawn-home', rooms: rooms.rooms.size, saveStorage: await accounts.mode() }));
      }
      if ((req.method === 'GET' || req.method === 'HEAD') && await serveStatic(req, res, url.pathname)) return;
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('not found');
    } catch (err) {
      console.error(err);
      if (!res.writableEnded) { res.writeHead(500); res.end('internal error'); }
    }
  }

  const server = createServer(handler);
  async function shutdown() {
    rooms.close();
    await accounts.close().catch(() => {});
    await new Promise((r) => { if (!server.listening) return r(); server.close(() => r()); server.closeIdleConnections?.(); });
  }
  return { server, rooms, accounts, shutdown };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 8790);
  const host = process.env.HOST ?? (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
  const { server, shutdown } = createApp();
  server.listen(port, host, () => console.log(`曙光家園 server listening on http://${host}:${port}`));
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, () => shutdown().then(() => process.exit(0)));
  }
}
