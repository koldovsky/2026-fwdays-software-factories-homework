// Probe для агента-критика: виконує послідовність дій у грі й друкує стан після кожної.
//   node probe.mjs [--viewport=390x700] [--dir=.] [--tag=run1] <крок> <крок> ...
// Кроки:
//   c<N>        клік по клітинці N (0..8)        dc<N>   подвійний клік
//   new         клік «Нова гра»
//   key:<Key>   натиснути клавішу (Tab, Shift+Tab, Enter, Space, ArrowRight ...)
//   focus<N>    сфокусувати клітинку N без кліку
//   shot:<ім'я> скриншот у shots/<tag>-<ім'я>.png
//   inspect     розмітка й стилі: тег, роль, ім'я, розмір, контраст, видимий фокус
//   reload      перезавантажити сторінку
// Скрипт лише читає код кандидата. Вердикту не виносить: вердикт дає factory.mjs.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { resolve, extname } from 'node:path';
import { chromium } from '@playwright/test';

const argv = process.argv.slice(2);
const flags = Object.fromEntries(argv.filter(a => a.startsWith('--')).map(a => { const [k, v = 'true'] = a.slice(2).split('='); return [k, v]; }));
const steps = argv.filter(a => !a.startsWith('--'));
const dir = resolve(flags.dir ?? '.');
const tag = (flags.tag ?? 'probe').replace(/[^\w.-]/g, '_');
const [width, height] = (flags.viewport ?? '640x700').split('x').map(Number);
if (!steps.length) { console.error('Вкажіть кроки, напр.: node probe.mjs c0 c3 c1 shot:mid'); process.exit(2); }
mkdirSync(resolve(dir, 'shots'), { recursive: true });

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript' };
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  const file = resolve(dir, '.' + (path === '/' ? '/index.html' : path));
  if (!file.startsWith(dir + '/') || /\/(node_modules|shots)\//.test(file)) { res.writeHead(403).end(); return; }
  try { res.writeHead(200, { 'content-type': types[extname(file)] ?? 'text/plain' }).end(await readFile(file)); }
  catch { res.writeHead(404).end(); }
}).listen(0, '127.0.0.1');
await new Promise(done => server.once('listening', done));
const url = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width, height } })).newPage();
const problems = [];
page.on('pageerror', e => problems.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') problems.push('console.error: ' + m.text()); });
page.on('request', r => { if (!r.url().startsWith(url)) problems.push('зовнішній запит: ' + r.url()); });

const cell = i => page.locator(`[data-cell="${i}"]`);
const snapshot = () => page.evaluate(() => ({
  board: [...document.querySelectorAll('[data-cell]')].map(c => c.textContent.trim() || '·').join(''),
  status: document.querySelector('[data-status]')?.textContent.trim() ?? '(немає [data-status])',
  focus: (() => { const a = document.activeElement; return a && a !== document.body ? `${a.tagName.toLowerCase()}${a.dataset.cell !== undefined ? '[cell ' + a.dataset.cell + ']' : a.hasAttribute('data-new-game') ? '[new-game]' : ''}` : 'body'; })(),
}));

const inspect = () => page.evaluate(() => {
  const lum = ([r, g, b]) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const rgb = s => (s.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
  const bgOf = el => { for (let n = el; n; n = n.parentElement) { const c = getComputedStyle(n).backgroundColor; const a = (c.match(/[\d.]+/g) ?? [])[3]; if (c !== 'rgba(0, 0, 0, 0)' && a !== '0') return rgb(c); } return [255, 255, 255]; };
  const contrast = el => { const l1 = lum(rgb(getComputedStyle(el).color)), l2 = lum(bgOf(el)); return +((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2); };
  const describe = el => {
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    return { tag: el.tagName.toLowerCase(), role: el.getAttribute('role'), ariaLabel: el.getAttribute('aria-label'), tabindex: el.getAttribute('tabindex'),
      text: el.textContent.trim(), size: `${Math.round(r.width)}x${Math.round(r.height)}`, fontSize: cs.fontSize, color: cs.color, contrastText: contrast(el), cursor: cs.cursor };
  };
  const cells = [...document.querySelectorAll('[data-cell]')];
  const status = document.querySelector('[data-status]');
  const newGame = document.querySelector('[data-new-game]');
  return {
    lang: document.documentElement.lang, viewportMeta: document.querySelector('meta[name=viewport]')?.content ?? null,
    cell0: cells[0] && describe(cells[0]), allCellsSameTag: new Set(cells.map(c => c.tagName)).size === 1,
    status: status && { ...describe(status), ariaLive: status.getAttribute('aria-live') },
    newGame: newGame && describe(newGame),
    horizontalScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth,
  };
});

try {
  await page.goto(url);
  console.log(`# viewport ${width}x${height}`);
  let n = 0;
  console.log(`${String(n).padStart(2)} старт            `, JSON.stringify(await snapshot()));
  for (const step of steps) {
    n++;
    let m;
    if ((m = step.match(/^c(\d)$/))) await cell(+m[1]).click();
    else if ((m = step.match(/^dc(\d)$/))) await cell(+m[1]).dblclick();
    else if ((m = step.match(/^focus(\d)$/))) await cell(+m[1]).focus();
    else if (step === 'new') await page.locator('[data-new-game]').click();
    else if (step === 'reload') await page.reload();
    else if ((m = step.match(/^key:(.+)$/))) await page.keyboard.press(m[1]);
    else if ((m = step.match(/^shot:([\w.-]+)$/))) {
      const file = resolve(dir, 'shots', `${tag}-${m[1]}.png`);
      await page.screenshot({ path: file });
      console.log(`${String(n).padStart(2)} ${step.padEnd(16)} ${file.replace(dir + '/', '')}`);
      continue;
    } else if (step === 'inspect') { console.log(`${String(n).padStart(2)} inspect          `, JSON.stringify(await inspect(), null, 1)); continue; }
    else { console.log(`${String(n).padStart(2)} невідомий крок: ${step}`); continue; }
    console.log(`${String(n).padStart(2)} ${step.padEnd(16)}`, JSON.stringify(await snapshot()));
  }
  if (problems.length) console.log('# проблеми:', JSON.stringify([...new Set(problems)]));
} finally {
  await browser.close();
  server.close();
}
