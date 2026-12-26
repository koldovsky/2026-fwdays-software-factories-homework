// Відкриває сторінку в Chrome без вікна й перевіряє, що всі події справді на місці.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const run = promisify(execFile);
const NO_CHROME = 'не знайдено Google Chrome. Встановіть його або задайте шлях у змінній CHROME';

// Щоб дізнатися про це до викликів моделі. Коротку назву команди з PATH тут не перевірити.
export const chromeProblem = () => (CHROME.includes('/') && !existsSync(CHROME) ? NO_CHROME : null);

// Повертає список проблем сторінки. Якщо не спрацював сам Chrome, кидає помилку: це не відмова кандидату.
export async function renderProblems(html, expected) {
  const dir = await mkdtemp(join(tmpdir(), 'audit-render-'));
  try {
    const page = join(dir, 'index.html');
    await writeFile(page, html);
    let output;
    try {
      output = await run(CHROME, [
        '--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
        '--disable-background-networking', '--use-mock-keychain', '--password-store=basic',
        '--host-resolver-rules=MAP * ~NOTFOUND', // сторінці мережа не потрібна
        `--user-data-dir=${join(dir, 'profile')}`,
        '--enable-logging=stderr', '--v=0', '--virtual-time-budget=3000', '--dump-dom',
        pathToFileURL(page).href,
      ], { timeout: 60_000, maxBuffer: 20_000_000 });
    } catch (error) {
      throw new Error(error.code === 'ENOENT' ? NO_CHROME : `Chrome не відпрацював (${error.code ?? error.signal})`);
    }
    if (!output.stdout.includes('id="list"')) throw new Error('Chrome не віддав сторінку');
    return pageProblems(output.stdout, output.stderr, expected);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

function pageProblems(dom, log, expected) {
  const messages = [...dom.matchAll(/<p class="message">([\s\S]*?)<\/p>/g)]
    .map(([, inner]) => inner.replace(/<[^>]*>/g, ''));
  const problems = [];
  if (messages.length !== expected) problems.push(`подій ${messages.length} замість ${expected}`);
  const broken = messages.filter((message) => /[[\]]|undefined|NaN/.test(message)).length;
  if (broken) problems.push(`подій із дужками, undefined чи NaN: ${broken}`);
  if (dom.includes('<span class="value"></span>')) problems.push('є порожнє значення');
  if (/CONSOLE.*Uncaught/.test(log)) problems.push('помилка скрипта на сторінці');
  return problems;
}
