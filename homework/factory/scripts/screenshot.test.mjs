// Tests screenshot.mjs on a small page in a temporary workspace. Needs Edge or Chrome.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { FACTORY, WORKSPACE } from '../hooks/test-workspace.mjs';
import { git } from './gate-fixture.mjs';

// The result area turns green when the second tab is selected, so the image shows which tab it is.
const page = (script) => `<!doctype html><body style="margin:0"><div role="listbox">
<div role="option" aria-selected="true">First</div><div role="option" aria-selected="false">Second tab</div>
<div role="option" aria-selected="false">Twice</div><div role="option" aria-selected="false">Twice</div><div role="option" aria-selected="false">Dead</div></div>
<script>document.querySelectorAll('[role=option]').forEach((e) => e.onclick = () => { if (e.textContent === 'Dead') return;
document.querySelectorAll('[role=option]').forEach((o) => o.setAttribute('aria-selected', o === e)); document.body.style.background = 'rgb(0,128,0)'; });${script}</script>`;
// Reports the text to the server only when the field is left, as a form reacts to a complete entry.
const form = `<!doctype html><body><input value="old"><input hidden><script>const i = document.querySelector('input');
i.addEventListener('change', () => fetch('/entered?' + encodeURIComponent(i.value)));</script>`;
const entered = [];
const server = createServer((request, response) => {
  if (request.url === '/never') return;
  if (request.url.startsWith('/entered?')) entered.push(decodeURIComponent(request.url.slice(9)));
  response.setHeader('content-type', 'text/html');
  response.end(request.url === '/form' ? form : page(request.url === '/hanging' ? "fetch('/never')" : ''));
});
let base;
before(async () => {
  git('init', '-q');
  mkdirSync(join(WORKSPACE, 'alerts-statistic'), { recursive: true });
  writeFileSync(join(WORKSPACE, 'alerts-statistic', 'a.txt'), 'a');
  git('add', '-A');
  git('commit', '-q', '-m', 'start');
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

const shoot = (...args) =>
  new Promise((done) => {
    const child = spawn(process.execPath, [join(FACTORY, 'scripts', 'screenshot.mjs'), ...args], { cwd: WORKSPACE });
    let out = '', err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('close', (status) => done({ status, file: out.trim(), err }));
  });
const width = (file) => readFileSync(file).readUInt32BE(16);

// They run at the same time: each starts its own browser with its own profile and image name.
describe('screenshot.mjs', { concurrency: true }, () => {
  test('takes the page as it opens, and another image after clicking a tab', async () => {
    const [plain, clicked] = await Promise.all([shoot('US-001', 'plain', `${base}/`, '--size', '800x600'), shoot('US-001', 'clicked', `${base}/`, '--tab', 'Second tab', '--size', '800x600')]);
    assert.equal(plain.status, 0, plain.err);
    assert.equal(clicked.status, 0, clicked.err);
    assert.match(clicked.file, /US-001_clicked_[0-9a-f]{12}\.png$/);
    assert.equal(width(plain.file), 800);
    assert.notDeepEqual(readFileSync(plain.file), readFileSync(clicked.file));
  });

  test('fails without an image when the tab is missing, not unique or does not react', async () => {
    const labels = ['Second', 'Twice', 'Dead'];
    const results = await Promise.all(labels.map((label, i) => shoot('US-001', `bad-${i}`, `${base}/`, '--tab', label)));
    assert.deepEqual(results.map((r) => r.status), [1, 1, 1]);
    assert.match(results[0].err, /0 tabs have the label "Second"/);
    assert.match(results[1].err, /2 tabs have the label "Twice"/);
    assert.match(results[2].err, /"Dead" is not selected after the click/);
    results.forEach((r) => assert.ok(!existsSync(r.file)));
  });

  test('takes the image while a request stays open, and says so', async () => {
    const r = await shoot('US-001', 'hanging', `${base}/hanging`);
    assert.equal(r.status, 0, r.err);
    assert.match(r.err, /1 request\(s\) were still open/);
  });

  test('types a date into the only field and leaves it', async () => {
    const [empty, typed, none] = await Promise.all([
      shoot('US-001', 'empty', `${base}/form`),
      shoot('US-001', 'typed', `${base}/form`, '--date', '3 May 2024'),
      shoot('US-001', 'no-field', `${base}/`, '--date', '3 May 2024'),
    ]);
    assert.deepEqual([empty.status, typed.status, none.status], [0, 0, 1], typed.err);
    assert.deepEqual(entered, ['3 May 2024']);
    assert.notDeepEqual(readFileSync(empty.file), readFileSync(typed.file));
    assert.match(none.err, /0 input fields can be typed in/);
  });

  test('refuses other addresses and unknown options', async () => {
    const results = await Promise.all([shoot('US-001', 'x', 'https://example.test/'), shoot('US-001', 'x', `${base}/`, '--click', 'a'), shoot('US-001', 'x', `${base}/`, '--tab', ' '), shoot('US-001', 'x', `${base}/`, '--date', '')]);
    assert.deepEqual(results.map((r) => r.status), [64, 64, 64, 64]);
  });
});
