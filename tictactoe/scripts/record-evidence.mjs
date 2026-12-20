// Скриншоти й (за бажанням) відео гри в Playwright для пакета доказів.
//   node scripts/record-evidence.mjs [--dir=evidence/agent] [--name=agent] [--video]
// Скриншоти: evidence/screenshots/<name>-NN-*.png (комітяться).
// Відео: evidence/video/<name>.webm (теку ігнорує git, у репозиторій не потрапляє).
// Скрипт не виносить вердикту: вердикт дає лише `node factory.mjs check`.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { resolve, extname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { chromium } from '@playwright/test';

const root = resolve(import.meta.dirname, '..');
const flags = Object.fromEntries(process.argv.slice(2).filter(a => a.startsWith('--')).map(a => {
  const [key, value = 'true'] = a.slice(2).split('=');
  return [key, value];
}));
const dir = resolve(root, flags.dir ?? 'evidence/agent');
const name = flags.name ?? 'agent';
const withVideo = flags.video === 'true';
const shots = resolve(root, 'evidence/screenshots');
const videos = resolve(root, 'evidence/video');
if (!/^[\w.-]+$/.test(name)) { console.error('--name: лише літери, цифри, _ . -'); process.exit(2); }
if (!existsSync(resolve(dir, 'index.html'))) { console.error('У теці немає index.html:', dir); process.exit(2); }
mkdirSync(shots, { recursive: true });
if (withVideo) mkdirSync(videos, { recursive: true });

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript' };
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  const file = resolve(dir, '.' + (path === '/' ? '/index.html' : path));
  if (!file.startsWith(dir + '/')) { res.writeHead(403).end(); return; }
  try { res.writeHead(200, { 'content-type': types[extname(file)] ?? 'text/plain' }).end(await readFile(file)); }
  catch { res.writeHead(404).end(); }
}).listen(0, '127.0.0.1');
await new Promise(done => server.once('listening', done));

const pause = withVideo ? 700 : 0;
const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 640, height: 640 },
  ...(withVideo ? { recordVideo: { dir: videos, size: { width: 640, height: 640 } } } : {}),
});
const page = await context.newPage();
const cell = i => page.locator(`[data-cell="${i}"]`);
const status = async () => (await page.locator('[data-status]').textContent())?.trim();
const shot = async (n, label) => {
  const file = resolve(shots, `${name}-${n}-${label}.png`);
  await page.screenshot({ path: file });
  console.log(`${n} ${label.padEnd(10)} статус: «${await status()}»  ${file.replace(root + '/', '')}`);
};
const play = async cells => { for (const i of cells) { await cell(i).click(); await page.waitForTimeout(pause); } };

try {
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForTimeout(pause);
  await shot('01', 'start');
  await play([0, 3, 1, 4]);
  await shot('02', 'midgame');
  await play([2]);
  await shot('03', 'x-wins');
  await page.locator('[data-new-game]').click();
  await page.waitForTimeout(pause);
  await play([0, 1, 2, 4, 3, 5, 7, 6, 8]);
  await shot('04', 'draw');
  await page.locator('[data-new-game]').click();
  await page.waitForTimeout(pause);
  await shot('05', 'new-game');
} finally {
  const video = withVideo ? page.video() : null;
  await context.close();
  if (video) {
    const target = resolve(videos, `${name}.webm`);
    rmSync(target, { force: true });
    renameSync(await video.path(), target);
    console.log('відео (не комітити):', target.replace(root + '/', ''));
    const ffmpeg = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', target, resolve(videos, `${name}.mp4`)]);
    console.log(ffmpeg.status === 0 ? `mp4: evidence/video/${name}.mp4` : 'ffmpeg не знайдено: для GitHub конвертуйте .webm в MP4 вручну або дайте HTTPS-посилання');
  }
  await browser.close();
  server.close();
}
