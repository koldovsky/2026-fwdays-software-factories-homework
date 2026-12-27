// Saves a screenshot of the running app, using the installed Edge or Chrome. No packages needed. From homework/:
//   node factory/scripts/screenshot.mjs US-001 <name> http://localhost:4200/<path> [--tab "<label>"] [--date "<text>"] [--size 1440x900]
// With --tab it clicks the tab with exactly that label and checks that the tab is selected before it takes the image.
// With --date it then types that text into the only input field of the page and leaves the field.
// It waits until the page has no open requests. If one stays open for 10 seconds, it takes the image anyway and says so.
// Saved as factory/reviews/screenshots/US-001_<name>_<change hash>.png, so the gate can match it to the change.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { FACTORY, change, short } from './gate-lib.mjs';

const stop = (text, code = 64) => {
  process.stderr.write(`${text}\n`);
  process.exit(code);
};
const usage = 'Usage: screenshot.mjs US-<number> <name: a-z, 0-9, -> http://localhost:<port>/<path> [--tab "<label>"] [--date "<text>"] [--size <width>x<height>]';
let args;
try {
  args = parseArgs({ allowPositionals: true, options: { tab: { type: 'string' }, date: { type: 'string' }, size: { type: 'string', default: '1440x900' } } });
} catch (error) {
  stop(`${error.message}\n${usage}`);
}
const { positionals: [us, name, address, ...extra], values: { tab, date, size } } = args;
if (!/^US-\d+$/.test(us ?? '') || !/^[a-z0-9-]+$/.test(name ?? '') || extra.length || tab?.trim() === '' || date?.trim() === '' || !/^\d{3,4}x\d{3,4}$/.test(size)) stop(usage);
const url = URL.canParse(address ?? '') ? new URL(address) : null;
if (url?.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname)) stop('Only the local app can be captured: use an http://localhost address.');

const status = await fetch(url, { headers: { accept: 'text/html' } }).then((r) => r.status, () => null);
if (status !== 200) stop(`${url} did not answer with a page (${status ?? 'no connection'}). Start the app first.`, 1);

const folders = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
const browsers = [
  ...folders.map((f) => join(f, 'Microsoft/Edge/Application/msedge.exe')),
  ...folders.map((f) => join(f, 'Google/Chrome/Application/chrome.exe')),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
];
const browser = browsers.find(existsSync);
if (!browser) stop('Neither Edge nor Chrome was found.', 1);

const folder = join(FACTORY, 'reviews', 'screenshots');
mkdirSync(folder, { recursive: true });
const file = join(folder, `${us}_${name}_${short(change().sha256)}.png`);
rmSync(file, { force: true });
const profile = mkdtempSync(join(tmpdir(), 'factory-screenshot-'));
const child = spawn(browser, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdio: 'ignore' });
const closed = new Promise((done) => child.once('exit', done).once('error', done));

// Talks to the browser over its DevTools connection.
async function connect() {
  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 150; i++) {
    const [port, path] = existsSync(portFile) ? readFileSync(portFile, 'utf8').split('\n') : [];
    if (path) {
      const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);
      await new Promise((ok, fail) => {
        socket.onopen = ok;
        socket.onerror = () => fail(new Error('no connection to the browser'));
      });
      return socket;
    }
    await sleep(100);
  }
  throw new Error('the browser did not start');
}

async function capture() {
  const socket = await connect();
  const waiting = new Map();
  const open = new Set();
  let session, loaded = false, changed = Date.now(), last = 0;
  socket.onmessage = ({ data }) => {
    const { id, result, error, method, params } = JSON.parse(data);
    if (id) {
      const { ok, fail } = waiting.get(id);
      waiting.delete(id);
      return error ? fail(new Error(error.message)) : ok(result);
    }
    if (method === 'Page.loadEventFired') loaded = true;
    if (method === 'Network.requestWillBeSent') open.add(params.requestId);
    else if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') open.delete(params.requestId);
    else return;
    changed = Date.now();
  };
  const send = (method, params = {}) =>
    new Promise((ok, fail) => {
      waiting.set(++last, { ok, fail });
      socket.send(JSON.stringify({ id: last, method, params, sessionId: session }));
    });
  const run = async (expression) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const settle = async () => {
    const end = Date.now() + 10_000;
    while (Date.now() < end && !(loaded && !open.size && Date.now() - changed > 500)) await sleep(50);
    if (!loaded) throw new Error('the page did not finish loading');
    await run('document.fonts.ready.then(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok(true)))))');
  };

  const { targetInfos } = await send('Target.getTargets');
  ({ sessionId: session } = await send('Target.attachToTarget', { targetId: targetInfos.find((t) => t.type === 'page').targetId, flatten: true }));
  const [width, height] = size.split('x').map(Number);
  await Promise.all([send('Page.enable'), send('Network.enable'), send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })]);
  const { errorText } = await send('Page.navigate', { url: url.href });
  if (errorText) throw new Error(`the page did not open: ${errorText}`);
  await settle();

  // Clicks the only element that the expression finds, then moves the mouse away, so that the image does not show the hover style.
  const click = async (elements, what) => {
    const spots = await run(`${elements}.map((e) => { e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })`);
    if (spots.length !== 1) throw new Error(`${spots.length} ${what}, not one`);
    const mouse = (type, more) => send('Input.dispatchMouseEvent', { type, ...spots[0], ...more });
    await mouse('mouseMoved');
    await mouse('mousePressed', { button: 'left', clickCount: 1 });
    await mouse('mouseReleased', { button: 'left', clickCount: 1 });
    await mouse('mouseMoved', { x: width - 1, y: height - 1 });
  };

  if (tab) {
    const tabs = `[...document.querySelectorAll('[role="option"], [role="tab"]')].filter((e) => e.textContent.trim() === ${JSON.stringify(tab.trim())})`;
    await click(tabs, `tabs have the label "${tab}"`);
    changed = Date.now();
    await settle();
    if (!(await run(`${tabs}[0]?.getAttribute('aria-selected') === 'true'`))) throw new Error(`the tab "${tab}" is not selected after the click`);
  }
  if (date) {
    const fields = `[...document.querySelectorAll('input')].filter((e) => e.checkVisibility() && !e.disabled && !e.readOnly)`;
    await click(fields, 'input fields can be typed in');
    await run(`${fields}[0].select()`);
    await send('Input.insertText', { text: date });
    if ((await run(`${fields}[0]?.value`)) !== date) throw new Error(`the field did not take the text "${date}"`);
    // Leaving the field tells the app that the entry is complete.
    for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    changed = Date.now();
    await settle();
  }

  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(file, Buffer.from(data, 'base64'));
  if (open.size) process.stderr.write(`Note: ${open.size} request(s) were still open when the image was taken.\n`);
  await Promise.race([send('Browser.close'), sleep(2000)]).catch(() => {});
}

let problem = null;
let timer;
try {
  await Promise.race([capture(), new Promise((_, fail) => (timer = setTimeout(() => fail(new Error('it took longer than 60 seconds')), 60_000)))]);
} catch (error) {
  problem = error;
}
clearTimeout(timer);
if ((await Promise.race([closed.then(() => 'closed'), sleep(3000)])) !== 'closed') {
  child.kill();
  await Promise.race([closed, sleep(3000)]);
}
try {
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
} catch (error) {
  // Windows can hold the folder a little longer. The image is not affected.
  process.stderr.write(`Note: the temporary browser profile was not deleted: ${profile} (${error.code})\n`);
}
if (problem) stop(`No screenshot was saved: ${problem.message}`, 1);
process.stdout.write(`${file}\n`);
process.exit(0);
