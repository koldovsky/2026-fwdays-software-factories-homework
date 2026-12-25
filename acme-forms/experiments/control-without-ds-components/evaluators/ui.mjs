// FORM-01 · ui — real browser behaviour of the served candidate, fixed clock, network watched.
// Uses the Playwright pinned by the reviewed factory engine (project-factory-next), found by walking up
// from the control directory. The engine path and version are written to the artifact.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const control = process.env.FACTORY_CONTROL_DIR;
const output = process.env.FACTORY_OUTPUT_DIR;
const baseURL = process.env.FACTORY_BASE_URL;
const IDS = ['ui-empty-submit', 'ui-invalid-card', 'ui-valid-submit'];
const fail = reason => {
  console.log(JSON.stringify({ status: 'failed', cases: IDS.map(id => ({ id, status: 'failed', details: reason })) }));
  process.exit(1);
};
if (!baseURL) fail('FACTORY_BASE_URL is missing: run with --serve . so the candidate is served');

function findEngine(start) {
  for (let dir = start; ; dir = path.dirname(dir)) {
    for (const candidate of [path.join(dir, 'project-factory-next'), dir]) {
      const pkg = path.join(candidate, 'node_modules/playwright/package.json');
      if (fs.existsSync(pkg) && fs.existsSync(path.join(candidate, 'bin/factory.mjs'))) return candidate;
    }
    if (path.dirname(dir) === dir) return null;
  }
}
// The runner starts evaluators with cwd = candidate directory, so search above control, then above cwd.
const engine = findEngine(control) ?? findEngine(process.cwd());
if (!engine) fail('ENVIRONMENT: project-factory-next with installed Playwright was not found above the control or candidate directory (this is not a product verdict)');
const require = createRequire(path.join(engine, 'package.json'));
const { chromium } = require('playwright');
const playwrightVersion = require('playwright/package.json').version;

const NOW = new Date('2026-12-15T12:00:00Z');
const MSG = {
  name: ['#name', '#name-error', 'Enter the name on the card'],
  number: ['#card-number', '#card-number-error', 'Enter a valid card number'],
  expiry: ['#exp-month', '#expiry-error', 'Enter a valid expiry date'],
  cvc: ['#cvc', '#cvc-error', 'Enter a 3-digit code'],
};
const VALID = { name: 'Meet Patel', number: '4242 4242 4242 4242', month: '12', year: '2030', cvc: '123' };

const browser = await chromium.launch();
const origin = new URL(baseURL).origin;
const log = { engine, playwrightVersion, baseURL, cases: {} };
const results = [];

async function scenario(id, values, expectErrors, expectSuccess) {
  const problems = [];
  const requests = [];
  const context = await browser.newContext({ viewport: { width: 328, height: 620 }, locale: 'en-US', timezoneId: 'UTC', serviceWorkers: 'block' });
  const page = await context.newPage();
  try {
    await page.clock.setFixedTime(NOW);
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.goto(baseURL, { waitUntil: 'load' });
    await page.waitForSelector('#payment-form', { timeout: 5000 });
    page.on('request', r => requests.push({ method: r.method(), url: r.url() }));
    const startURL = page.url();

    if (values) {
      await page.fill('#name', values.name);
      await page.fill('#card-number', values.number);
      await page.selectOption('#exp-month', values.month);
      await page.selectOption('#exp-year', values.year);
      await page.fill('#cvc', values.cvc);
    }
    await page.click('#submit');
    await page.waitForTimeout(300);

    for (const [key, [input, errorSel, text]] of Object.entries(MSG)) {
      const shouldShow = expectErrors.includes(key);
      const error = page.locator(errorSel);
      if (await error.count() !== 1) { problems.push(`${errorSel} must exist exactly once`); continue; }
      const visible = await error.isVisible();
      const actual = (await error.innerText().catch(() => '')).trim();
      const invalid = await page.locator(input).getAttribute('aria-invalid');
      if (shouldShow) {
        if (!visible || actual !== text) problems.push(`${errorSel}: expected visible "${text}", got ${visible ? `"${actual}"` : 'hidden'}`);
        if (invalid !== 'true') problems.push(`${input}: expected aria-invalid="true", got ${JSON.stringify(invalid)}`);
        const described = (await page.locator(input).getAttribute('aria-describedby')) ?? '';
        if (!described.split(/\s+/).includes(errorSel.slice(1))) problems.push(`${input}: aria-describedby must reference ${errorSel.slice(1)}`);
      } else {
        if (visible && actual !== '') problems.push(`${errorSel}: expected no error, got "${actual}"`);
        if (invalid === 'true') problems.push(`${input}: aria-invalid="true" on a valid field`);
      }
    }

    const status = page.locator('#status');
    const statusVisible = (await status.count()) === 1 && await status.isVisible();
    const statusText = statusVisible ? (await status.innerText()).trim() : '';
    if (expectSuccess && statusText !== 'Payment accepted (demo)') problems.push(`#status: expected "Payment accepted (demo)", got ${statusVisible ? `"${statusText}"` : 'hidden'}`);
    if (!expectSuccess && statusVisible && statusText !== '') problems.push(`#status must stay hidden on invalid input, got "${statusText}"`);

    if (page.url() !== startURL) problems.push(`submitting navigated the page to ${page.url()}`);
    const bad = requests.filter(r => r.method !== 'GET' || new URL(r.url).origin !== origin);
    if (bad.length) problems.push(`network requests after load: ${bad.map(r => `${r.method} ${r.url}`).join(', ')}`);
    if (pageErrors.length) problems.push(`page errors: ${pageErrors.join(' | ')}`);
    await page.screenshot({ path: path.join(output, `${id}.png`) });
  } catch (error) {
    problems.push(`scenario error: ${error.message.split('\n')[0]}`);
  } finally {
    log.cases[id] = { requests, problems };
    await context.close();
  }
  results.push(problems.length ? { id, status: 'failed', details: problems.join('\n') } : { id, status: 'passed' });
}

try {
  await scenario('ui-empty-submit', null, ['name', 'number', 'expiry', 'cvc'], false);
  await scenario('ui-invalid-card', { ...VALID, number: '4242 4242 4242 4241' }, ['number'], false);
  await scenario('ui-valid-submit', VALID, [], true);
} finally {
  await browser.close();
}

fs.writeFileSync(path.join(output, 'ui-log.json'), JSON.stringify(log, null, 2));
const artifacts = ['ui-log.json', ...IDS.filter(id => fs.existsSync(path.join(output, `${id}.png`))).map(id => `${id}.png`)];
const status = results.every(r => r.status === 'passed') ? 'passed' : 'failed';
console.log(JSON.stringify({ status, cases: results, artifacts }));
process.exitCode = status === 'passed' ? 0 : 1;
