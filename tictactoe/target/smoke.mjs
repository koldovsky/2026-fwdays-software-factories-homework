// Публічний smoke-тест для агента: node smoke.mjs
// Ядро перевіряється завжди. UI перевіряється, якщо доступний Playwright.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { newGame, move } from './game.mjs';

const result = move(newGame(), 4);
assert.equal(result.ok, true);
assert.equal(result.state.board[4], 'X');
assert.equal(result.state.turn, 'O');
console.log('ядро: ок');

let chromium;
try { ({ chromium } = await import('@playwright/test')); } catch { /* немає Playwright */ }
if (!chromium) {
  console.log('UI: пропущено (Playwright недоступний)');
} else {
  const root = resolve(import.meta.dirname);
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript' };
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    try {
      const file = resolve(root, '.' + (path === '/' ? '/index.html' : path));
      if (!file.startsWith(root)) throw new Error('outside');
      res.writeHead(200, { 'content-type': types[extname(file)] ?? 'text/plain' }).end(await readFile(file));
    } catch { res.writeHead(404).end(); }
  }).listen(0, '127.0.0.1');
  await new Promise(done => server.once('listening', done));
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.locator('[data-cell="4"]').click();
    assert.equal(await page.locator('[data-cell="4"]').textContent(), 'X');
    assert.equal(await page.locator('[data-status]').textContent(), 'Хід O');
    console.log('UI: ок');
  } finally {
    await browser.close();
    server.close();
  }
}
