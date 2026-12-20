const { chromium } = require('./packages/web/node_modules/@playwright/test');
const { setTimeout: wait } = require('node:timers/promises');
const assert = require('node:assert/strict');
const url = 'http://127.0.0.1:4317';

async function smoke() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(url + '/api/templates')).ok) break; } catch {}
    await wait(500);
  }
  const providers = await (await fetch(url + '/api/providers')).json();
  assert.deepEqual(providers.filter(p => p.available).map(p => p.provider), ['fake']);
  assert.deepEqual(await (await fetch(url + '/api/chats')).json(), []);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'uk-UA' });
    const errors = [];
    page.on('pageerror', () => errors.push('pageerror'));
    await page.goto(url + '/chats/new');
    await page.getByLabel('Назва').fill('Перевірка фабрики');
    await page.getByLabel('Задача').fill('Перевірити запуск AiChat у тестовому середовищі');
    await page.getByLabel('Критерій успіху').fill('Доступна форма створення чату');
    await page.getByRole('button', { name: 'Далі' }).waitFor();
    await page.evaluate(() => document.fonts.ready.then(() => true));
    assert.equal(errors.length, 0);
    const screenshot = (await page.screenshot()).toString('base64');
    console.log(JSON.stringify({ browser: browser.version(), providers: ['fake'], chats: 0, errors: 0,
      path: '/chats/new', screenshot }));
  } finally { await browser.close(); }
}
smoke().catch(() => { console.error('AiChat UI or fake provider check failed'); process.exitCode = 1; });
