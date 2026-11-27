// Heliograph server: static files + lobby websocket.
//   npm start            (PORT=3000 by default)
// Optional HTTPS (needed for game controllers over a LAN in some browsers):
//   HTTPS_KEY=key.pem HTTPS_CERT=cert.pem npm start

import http from 'node:http';
import https from 'node:https';
import { readFileSync, createReadStream, statSync } from 'node:fs';
import { resolve, join, extname, normalize, sep, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { WebSocketServer } from 'ws';
import { Vault } from './vault.js';
import { LobbyManager } from './lobby.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const PORT = Number(process.env.PORT || 3000);

const MOUNTS = [
  ['/shared/', resolve(root, 'shared')],
  ['/vendor/three/', resolve(root, 'node_modules/three')],
  ['/vendor/inter/', resolve(root, 'node_modules/@fontsource-variable/inter/files')],
  ['/', resolve(root, 'client')],
];
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.hdr': 'application/octet-stream',
  '.exr': 'application/octet-stream',
  '.bin': 'application/octet-stream',
  '.gltf': 'model/gltf+json',
  '.glb': 'model/gltf-binary',
  '.ktx2': 'image/ktx2',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wasm': 'application/wasm',
  '.ico': 'image/x-icon',
};

function serve(req, res) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (pathname === '/') pathname = '/index.html';
  if (pathname === '/healthz') {
    res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
    return;
  }
  for (const [prefix, dir] of MOUNTS) {
    if (!pathname.startsWith(prefix)) continue;
    const file = normalize(join(dir, pathname.slice(prefix.length)));
    if (file !== dir && !file.startsWith(dir + sep)) break; // path traversal
    let st;
    try {
      st = statSync(file);
    } catch {
      continue;
    }
    if (!st.isFile()) continue;
    const type = MIME[extname(file).toLowerCase()];
    if (!type) break;
    const heavy = pathname.startsWith('/assets/') || pathname.startsWith('/vendor/');
    const etag = `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304).end();
      return;
    }
    res.writeHead(200, {
      'content-type': type,
      'content-length': st.size,
      etag,
      'cache-control': heavy ? 'public, max-age=86400' : 'no-cache',
      'cross-origin-opener-policy': 'same-origin',
    });
    if (req.method === 'HEAD') res.end();
    else createReadStream(file).pipe(res);
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
}

let vault;
try {
  vault = new Vault(resolve(here, 'vault.bin'), resolve(here, 'state.json'));
} catch (e) {
  console.error('\n  ' + e.message + '\n');
  process.exit(1);
}
const manager = new LobbyManager(vault, {
  countdownMs: Number(process.env.COUNTDOWN_MS || 6000),
  playoffCapMs: Number(process.env.PLAYOFF_CAP_MS || 240000),
  roundMsOverride: process.env.ROUND_MS ? Number(process.env.ROUND_MS) : 0,
});

const secure = process.env.HTTPS_KEY && process.env.HTTPS_CERT;
const server = secure
  ? https.createServer({ key: readFileSync(process.env.HTTPS_KEY), cert: readFileSync(process.env.HTTPS_CERT) }, serve)
  : http.createServer(serve);
const wss = new WebSocketServer({ noServer: true, maxPayload: 512 * 1024 });
server.on('upgrade', (req, socket, head) => {
  if (new URL(req.url, 'http://x').pathname !== '/ws') {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => manager.attach(ws));
});

server.listen(PORT, () => {
  const scheme = secure ? 'https' : 'http';
  console.log(`\n  HELIOGRAPH is running  (${vault.size} sealed courts in the vault)\n`);
  console.log(`    On this computer:   ${scheme}://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list || []) {
      if (ni.family === 'IPv4' && !ni.internal) console.log(`    On your network:    ${scheme}://${ni.address}:${PORT}`);
    }
  }
  console.log('\n  One player creates a lobby and shares the 4-letter code.\n');
});
