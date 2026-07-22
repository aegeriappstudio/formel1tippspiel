'use strict';
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const { ready } = require('./src/db');
const { handleApi } = require('./src/api');
const { startSyncLoop, SEASON } = require('./src/openf1');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function serveStatic(res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    // SPA-Fallback
    const index = path.join(PUBLIC_DIR, 'index.html');
    res.writeHead(200, { 'content-type': MIME['.html'] });
    return fs.createReadStream(index).pipe(res);
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (pathname.startsWith('/api/')) return handleApi(req, res, pathname);
  serveStatic(res, pathname);
});

ready.then(() => {
  server.listen(PORT, () => {
    console.log(`🏎️  Formel-1-Tippspiel (Saison ${SEASON}) läuft auf http://localhost:${PORT}`);
    startSyncLoop();
  });
}).catch((err) => {
  console.error('Datenbank-Initialisierung fehlgeschlagen:', err);
  process.exit(1);
});
