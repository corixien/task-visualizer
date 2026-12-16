'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC_DIR = path.join(__dirname, 'public');
// Standard: data/board.json. Mit TV_DATA_FILE lässt sich eine andere Datei verwenden (z. B. zum Testen).
const DEFAULT_DATA_FILE = process.env.TV_DATA_FILE || path.join(__dirname, 'data', 'board.json');
const MAX_BODY_BYTES = 5 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const EMPTY_BOARD = { cards: [], archive: [] };

function readBoard(dataFile) {
  try {
    const raw = fs.readFileSync(dataFile, 'utf8');
    const parsed = JSON.parse(raw);
    return isValidBoard(parsed) ? parsed : { ...EMPTY_BOARD };
  } catch (err) {
    if (err.code === 'ENOENT') return { ...EMPTY_BOARD };
    throw err;
  }
}

function writeBoard(dataFile, board) {
  fs.mkdirSync(path.dirname(dataFile), { recursive: true });
  // Vor jedem Überschreiben die bisherige Fassung sichern (board.json.bak).
  if (fs.existsSync(dataFile)) {
    fs.copyFileSync(dataFile, `${dataFile}.bak`);
  }
  const tmp = `${dataFile}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(board, null, 2), 'utf8');
  fs.renameSync(tmp, dataFile);
}

function isValidBoard(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    Array.isArray(value.cards) &&
    Array.isArray(value.archive) &&
    value.cards.every((c) => c && typeof c.id === 'string') &&
    value.archive.every((a) => a && typeof a.id === 'string')
  );
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': MIME['.json'],
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendError(res, status, message) {
  sendJson(res, status, { error: message });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Payload too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function serveStatic(req, res, urlPath) {
  const requested = urlPath === '/' ? '/index.html' : urlPath;
  const filePath = path.normalize(path.join(PUBLIC_DIR, requested));
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
    return sendError(res, 403, 'Forbidden');
  }
  fs.readFile(filePath, (err, data) => {
    if (err) return sendError(res, 404, 'Not found');
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'Content-Length': data.length,
    });
    if (req.method === 'HEAD') return res.end();
    res.end(data);
  });
}

function createServer({ dataFile = DEFAULT_DATA_FILE } = {}) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');

    if (url.pathname === '/api/board') {
      if (req.method === 'GET') {
        try {
          return sendJson(res, 200, readBoard(dataFile));
        } catch (err) {
          return sendError(res, 500, 'Board konnte nicht gelesen werden');
        }
      }
      if (req.method === 'PUT') {
        try {
          const text = await readBody(req);
          const board = JSON.parse(text);
          if (!isValidBoard(board)) return sendError(res, 400, 'Ungültiges Board-Format');
          writeBoard(dataFile, board);
          return sendJson(res, 200, { ok: true });
        } catch (err) {
          if (err.status === 413) return sendError(res, 413, 'Zu groß');
          if (err instanceof SyntaxError) return sendError(res, 400, 'Kein gültiges JSON');
          return sendError(res, 500, 'Board konnte nicht gespeichert werden');
        }
      }
      res.setHeader('Allow', 'GET, PUT');
      return sendError(res, 405, 'Method not allowed');
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendError(res, 405, 'Method not allowed');
    }
    return serveStatic(req, res, decodeURIComponent(url.pathname));
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;

  const server = createServer();
  server.on('error', (err) => {
    console.error(`Port ${port} kann nicht geöffnet werden: ${err.message}`);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`Task Visualizer läuft auf http://localhost:${port}`);
  });

  // "localhost" wird unter Windows oft zuerst als IPv6 (::1) aufgelöst.
  // Deshalb auch dort lauschen, nur auf dem eigenen Rechner (kein LAN-Zugriff).
  const serverV6 = createServer();
  serverV6.on('error', () => {
    // IPv6 ist evtl. deaktiviert, dann reicht 127.0.0.1.
  });
  serverV6.listen(port, '::1');
}

module.exports = { createServer, isValidBoard };
