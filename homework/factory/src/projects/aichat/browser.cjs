// Runs only in the independent checker. stdin carries actions and synthetic attachments, never references.
const { chromium } = require('./packages/web/node_modules/@playwright/test');
const { readFileSync } = require('node:fs');
const url = 'http://127.0.0.1:4317';

function snapshot(files) {
  const chatId = 'trial';
  const createdAt = '2026-12-20T10:00:00Z';
  const participants = [{ id: 'p1', chatId, name: 'Аліса', provider: 'fake', model: 'agree', order: 0,
    status: 'active', systemPrompt: '', resolved: false, lastSeenSeq: 0, sessionId: null, isFacilitator: false }];
  const events = [...files].reverse().map(({ name, size, author }, i) => ({
    chatId, seq: i + 1, ts: new Date(Date.parse(createdAt) + i * 1000).toISOString(), type: 'message.done',
    turnId: null, messageId: 'm' + i, markers: null, text: name,
    author: author === 'p1' ? { kind: 'agent', participantId: 'p1' } : { kind: 'moderator' },
    attachments: [{ id: 'f' + i, chatId, name, path: name, size, mime: 'text/plain' }],
  }));
  return { chat: { id: chatId, title: 'Перевірка файлів', task: 'Вкладення', successCriterion: '',
    workspace: '/tmp/data', strategy: 'round_robin', limits: { maxRounds: 10, maxMinutes: 30, turnTimeoutSec: 60 },
    state: 'paused', createdAt, finishedAt: null, agentTurns: 0, activeMs: 0, summary: null, terminatedBy: null },
    participants, events, attachments: events.flatMap(e => e.attachments) };
}

async function play(browser, input) {
  const page = await browser.newPage({ locale: 'uk-UA', viewport: { width: 1360, height: 850 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  try {
    await page.route('**/api/chats/trial', route => route.fulfill({ json: snapshot(input.files) }));
    await page.routeWebSocket('**/*', () => {});
    const errors = [], requests = [];
    page.on('pageerror', () => errors.push(1));
    page.on('request', r => { if (['fetch','xhr'].includes(r.resourceType())) requests.push(1); });
    await page.goto(url + '/chats/trial?tab=files');
    const files = page.getByRole('tab', { name: /^Файли/ });
    await files.waitFor();
    const panel = page.getByRole('tabpanel', { name: /^Файли/ });
    await panel.waitFor();
    const button = panel.getByRole('button', { name: /Спочатку/ });
    const query = panel.getByRole('searchbox'), author = panel.getByLabel('Автор', { exact: true });
    const frames = [];
    for (const action of ['open', ...input.actions]) {
      const before = requests.length;
      const sort = ['click','Enter','Space'].includes(action);
      if (sort && await button.count() === 1 && await button.isVisible() && await button.isEnabled()) {
        if (action === 'click') await button.click();
        else {
          await button.focus();
          await page.keyboard.press(action);
        }
      } else if (action === 'reopen') {
        await page.getByRole('tab', { name: /^Чат$/ }).click();
        await files.click();
      } else if (action.startsWith('query=')) await query.fill(action.slice(6));
      else if (action.startsWith('author=')) await author.selectOption(action.slice(7));
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))));
      const names = await panel.getByTestId('chat-file').locator('div[title]:visible').allInnerTexts();
      const frame = { names, query: await query.count() ? await query.inputValue() : '',
        author: await author.count() ? await author.inputValue() : '',
        label: await button.count() === 1 && await button.isVisible() ? (await button.innerText()).trim() : null,
        message: null };
      for (const text of ['У чаті поки немає файлів','Нічого не знайдено.']) {
        if (await panel.getByText(text).first().isVisible()) frame.message = text;
      }
      if (sort && requests.length !== before) frame.requests = requests.length - before;
      if (errors.length) frame.errors = errors.length;
      frames.push(frame);
    }
    return frames;
  } finally { await page.close(); }
}

async function main() {
  const inputs = JSON.parse(readFileSync(0, 'utf8'));
  const browser = await chromium.launch();
  try {
    const rows = [];
    for (const input of inputs) rows.push(await play(browser, input));
    console.log(JSON.stringify(rows));
  } finally { await browser.close(); }
}
main().catch(e => { console.error(e.name); process.exitCode = 1; });
