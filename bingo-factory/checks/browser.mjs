// Gate 2: the real page in a browser. The page is served from the candidate's folder only.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { fullBoard } from './rules.mjs';

const { chromium } = createRequire('/opt/checker/')('playwright');
const types = { 'index.html': 'text/html', 'app.js': 'text/javascript', 'bingo.mjs': 'text/javascript', 'style.css': 'text/css' };

export async function checkBrowser() {
  const server = createServer(async (req, res) => {
    const name = new URL(req.url, 'http://x').pathname.slice(1) || 'index.html';
    if (!types[name]) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': types[name] + '; charset=utf-8' }).end(await readFile('/candidate/' + name));
  });
  await new Promise(ready => server.listen(0, '127.0.0.1', ready));
  const url = `http://127.0.0.1:${server.address().port}/`;
  // The container is the sandbox: Chromium's own needs rights that the container does not have.
  const browser = await chromium.launch({ chromiumSandbox: false, args: ['--disable-dev-shm-usage'] });
  const outside = [];
  const pass = {}, errors = {};

  async function player(options = {}) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...options });
    context.setDefaultTimeout(4000);
    const page = await context.newPage();
    page.on('request', r => { if (!r.url().startsWith(url) && !/^(data|blob|about):/.test(r.url())) outside.push(r.url().slice(0, 200)); });
    page.on('websocket', w => outside.push(w.url().slice(0, 200)));
    await page.goto(url);
    await page.locator('[data-cell="24"]').waitFor();
    const cell = i => page.locator(`button[data-cell="${i}"]`);
    const me = {
      context, page, cell, splash: page.locator('[data-bingo]'),
      board: async () => (await page.locator('button[data-cell]').evaluateAll(all => all
        .sort((a, b) => a.dataset.cell - b.dataset.cell).map(c => c.textContent.replace(/\s+/g, ' ').trim()))),
      marks: () => page.locator('button[data-cell]').evaluateAll(all => all
        .filter(c => c.getAttribute('aria-pressed') === 'true').map(c => Number(c.dataset.cell)).sort((a, b) => a - b)),
      click: async (...cells) => { for (const i of cells) await cell(i).click(); },
      hidden: async () => { await page.waitForTimeout(150); assert.equal(await me.splash.isVisible(), false, 'the splash is visible'); },
      shown: async () => { await me.splash.waitFor({ state: 'visible' }); assert.match(await me.splash.textContent(), /BINGO/i); },
      close: async () => { await page.locator('[data-bingo] [data-close]').click(); await me.splash.waitFor({ state: 'hidden' }); },
    };
    return me;
  }
  async function test(id, body, options) {
    let p;
    try { p = await player(options); await body(p); pass[id] = true; }
    catch (error) { pass[id] = false; errors[id] = String(error.message).split('\n')[0].slice(0, 200); }
    finally { await p?.context.close(); }
  }

  await Promise.all([
    test('R1-page-board', async p => {
      assert.ok(fullBoard(await p.board()));
      assert.deepEqual(await p.marks(), [12]);
      assert.equal(await p.page.title(), 'AI Bullsh*t Bingo');
      await p.hidden();
    }),
    test('R3-mark-unmark', async p => {
      await p.click(0, 7);
      assert.deepEqual(await p.marks(), [0, 7, 12]);
      await p.click(0);
      assert.deepEqual(await p.marks(), [7, 12]);
    }),
    test('R3-free-stays', async p => {
      await p.cell(12).click({ force: true });
      assert.deepEqual(await p.marks(), [12]);
      await p.hidden();
    }),
    test('R4-no-splash-diagonal', async p => {
      await p.click(0, 6, 18, 24, 4, 8, 16, 20);
      assert.equal((await p.marks()).length, 9);
      await p.hidden();
    }),
    test('R5-splash-row', async p => {
      await p.click(5, 6, 7, 8);
      await p.hidden();
      await p.click(9);
      await p.shown();
    }),
    test('R5-splash-column', async p => {
      await p.click(3, 8, 13, 18);
      await p.hidden();
      await p.click(23);
      await p.shown();
    }),
    test('R5-close-and-again', async p => {
      await p.click(10, 11, 13, 14);
      await p.shown();
      await p.close();
      assert.deepEqual(await p.marks(), [10, 11, 12, 13, 14]);
      await p.click(0);
      await p.hidden();
      await p.click(1, 2, 3, 4);
      await p.shown();
    }),
    test('R6-reload', async p => {
      const board = await p.board();
      await p.click(0, 1, 2, 3, 4);
      await p.shown();
      await p.page.reload();
      await p.cell(24).waitFor();
      assert.deepEqual(await p.board(), board);
      assert.deepEqual(await p.marks(), [0, 1, 2, 3, 4, 12]);
      await p.hidden();
    }),
    test('R6-damaged-data', async p => {
      await p.click(0);
      for (const junk of ['{broken', 'null', '{}', '[]']) {
        await p.page.evaluate(value => { for (const key of Object.keys(localStorage)) localStorage.setItem(key, value); }, junk);
        await p.page.reload();
        await p.cell(24).waitFor();
        assert.ok(fullBoard(await p.board()), `no full board after ${junk}`);
        assert.deepEqual(await p.marks(), [12]);
      }
    }),
    test('R7-new-board', async p => {
      const board = await p.board();
      await p.click(1, 2);
      await p.page.locator('[data-new-board]').click();
      assert.deepEqual(await p.marks(), [12]);
      const next = await p.board();
      assert.ok(fullBoard(next));
      assert.notDeepEqual(next, board);
    }),
    test('R8-separate-players', async p => {
      const other = await player();
      try {
        assert.notDeepEqual(await other.board(), await p.board());
        await p.click(0, 1);
        await other.page.reload();
        await other.cell(24).waitFor();
        assert.deepEqual(await other.marks(), [12]);
      } finally { await other.context.close(); }
    }),
    test('R9-phone-width', async p => {
      const width = await p.page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(width <= 390, `the page is ${width} pixels wide`);
      for (const i of [0, 4, 20, 24]) {
        const box = await p.cell(i).boundingBox();
        assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.width >= 44 && box.height >= 44, `cell ${i} is cut off or too small to tap`);
      }
    }, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }),
  ]);
  // Last, because it looks at the requests of every test above.
  pass['R8-no-other-sites'] = outside.length === 0;
  if (outside.length) errors['R8-no-other-sites'] = [...new Set(outside)].slice(0, 5).join(' ');
  await browser.close();
  server.close();
  return { pass, errors };
}
