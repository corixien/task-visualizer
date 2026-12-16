'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer, isValidBoard } = require('../server');

let server;
let base;
let tmpDir;
let dataFile;

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-test-'));
  dataFile = path.join(tmpDir, 'board.json');
  server = createServer({ dataFile });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('GET /api/board liefert leeres Board, wenn noch keine Datei existiert', async () => {
  const res = await fetch(`${base}/api/board`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { cards: [], archive: [] });
});

test('PUT /api/board speichert und GET liefert dasselbe Board', async () => {
  const board = {
    cards: [{ id: 'c1', x: 10, y: 20, w: 260, h: 120, color: 'orange', done: false, html: 'Milch kaufen' }],
    archive: [{ id: 'a1', html: 'Brot', archivedAt: 1700000000000 }],
  };
  const put = await fetch(`${base}/api/board`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(board),
  });
  assert.equal(put.status, 200);

  const get = await fetch(`${base}/api/board`);
  assert.deepEqual(await get.json(), board);
  assert.ok(fs.existsSync(dataFile), 'Datei wurde geschrieben');
});

test('Vor jedem Speichern wird die bisherige Fassung als .bak gesichert', async () => {
  const first = fs.readFileSync(dataFile, 'utf8');
  const second = { cards: [], archive: [] };
  const res = await fetch(`${base}/api/board`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(second),
  });
  assert.equal(res.status, 200);
  assert.equal(fs.readFileSync(`${dataFile}.bak`, 'utf8'), first);
});

test('PUT mit ungültigem Format wird mit 400 abgelehnt', async () => {
  const res = await fetch(`${base}/api/board`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cards: 'kaputt', archive: [] }),
  });
  assert.equal(res.status, 400);
});

test('PUT mit kaputtem JSON wird mit 400 abgelehnt', async () => {
  const res = await fetch(`${base}/api/board`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: '{nicht json',
  });
  assert.equal(res.status, 400);
});

test('Nicht erlaubte Methode auf /api/board gibt 405', async () => {
  const res = await fetch(`${base}/api/board`, { method: 'DELETE' });
  assert.equal(res.status, 405);
});

test('Statische Startseite wird ausgeliefert', async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);
});

test('Pfad-Traversal außerhalb von public ist blockiert', async () => {
  const res = await fetch(`${base}/..%2Fserver.js`);
  assert.notEqual(res.status, 200);
});

test('isValidBoard prüft Struktur', () => {
  assert.equal(isValidBoard({ cards: [], archive: [] }), true);
  assert.equal(isValidBoard({ notes: [], archive: [] }), false);
  assert.equal(isValidBoard({ cards: [] }), false);
  assert.equal(isValidBoard(null), false);
  assert.equal(isValidBoard({ cards: [{}], archive: [] }), false);
});
