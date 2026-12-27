// Запускає один кейс INTAKE-01: кожен виклик handle — окремий процес Node з --permission.
// Збій моделюється SIGKILL перед k-ю операцією запису node:fs або посередині запису.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

const FAULT = `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
let n = 0, at = 0, partial = false;
const half = d => typeof d === 'string' ? d.slice(0, d.length >> 1) : ArrayBuffer.isView(d) ? d.subarray(0, d.byteLength >> 1) : d;
const readOnly = f => f === undefined || f === 'r' || f === 'rs' || f === 0;
for (const name of ['writeFileSync', 'appendFileSync', 'writeSync', 'renameSync', 'unlinkSync', 'copyFileSync',
  'rmSync', 'truncateSync', 'ftruncateSync', 'mkdirSync', 'openSync', 'cpSync', 'linkSync', 'symlinkSync']) {
  const orig = fs[name];
  if (typeof orig !== 'function') continue;
  fs[name] = function (...args) {
    if (name === 'openSync' && readOnly(args[1])) return orig.apply(this, args);
    if (at && ++n === at) {
      if (partial && (name === 'writeFileSync' || name === 'appendFileSync' || name === 'writeSync')) {
        try { orig.call(fs, args[0], half(args[1])); } catch {}
      }
      process.kill(process.pid, 'SIGKILL');
    }
    return orig.apply(this, args);
  };
}
// Node --permission забороняє fsync. Модель збою — SIGKILL процесу, а не падіння ОС,
// тому заборонений fsync тут нічого не змінює і не має відхиляти кандидата.
for (const name of ['fsyncSync', 'fdatasyncSync']) {
  const orig = fs[name];
  fs[name] = function (...args) {
    try { return orig.apply(this, args); } catch (e) { if (e?.code !== 'ERR_ACCESS_DENIED') throw e; }
  };
}
syncBuiltinESMExports();
`;

const childScript = candidateURL => `${FAULT}
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const { handle } = await import(${JSON.stringify(candidateURL)});
if (input.crash) { at = input.crash.at; partial = !!input.crash.partial; n = 0; }
const result = await handle(input.event, input.store);
process.stdout.write(JSON.stringify(result ?? null));
`;

const keyOf = e => `${e.chat_id}|${e.message_id}`;
const triple = t => JSON.stringify([t.chat_id, t.message_id, t.text]);

function callHandle(candidate, work, store, event, crash, timeout) {
  const child = spawnSync(process.execPath, [
    '--permission', `--allow-fs-read=${candidate}`, `--allow-fs-read=${work}`, `--allow-fs-write=${work}`,
    '--input-type=module', '-e', childScript(pathToFileURL(candidate).href)
  ], { input: JSON.stringify({ event, store, crash }), encoding: 'utf8', timeout, killSignal: 'SIGKILL',
    maxBuffer: 65536, env: {}, cwd: work, windowsHide: true });
  if (crash && child.signal === 'SIGKILL' && !child.error) return { crashed: true };
  if (child.status !== 0) return { error: child.error?.code === 'ETIMEDOUT' ? 'тайм-аут' : `код ${child.status} ${(child.stderr || '').split('\n').filter(l => /Error/.test(l)).at(-1)?.trim() || ''}`.trim() };
  try { return { result: JSON.parse(child.stdout) }; } catch { return { error: 'відповідь не JSON' }; }
}

function check(c, results, storeFile) {
  if (!existsSync(storeFile)) return c.tickets.length ? 'сховище відсутнє' : null;
  let store;
  try { store = JSON.parse(readFileSync(storeFile, 'utf8')); } catch { return 'сховище пошкоджене (не JSON)'; }
  if (!store || !Array.isArray(store.tickets)) return 'у сховищі немає масиву tickets';
  const ids = new Set();
  for (const t of store.tickets) {
    if (!t || typeof t.ticket_id !== 'string' || !t.ticket_id || !Number.isInteger(t.chat_id) ||
      !Number.isInteger(t.message_id) || typeof t.text !== 'string') return 'заявка має неправильний формат';
    if (ids.has(t.ticket_id)) return `ticket_id ${t.ticket_id} повторюється`;
    ids.add(t.ticket_id);
  }
  for (const old of c.store?.tickets || []) {
    if (!store.tickets.some(t => t.ticket_id === old.ticket_id && triple(t) === triple(old))) return `втрачено наявну заявку ${old.ticket_id}`;
  }
  const got = store.tickets.map(triple).sort(), want = c.tickets.map(([chat_id, message_id, text]) => triple({ chat_id, message_id, text })).sort();
  if (JSON.stringify(got) !== JSON.stringify(want)) return `заявок ${got.length}, очікували ${want.length}${got.length === want.length ? ' (інший вміст)' : ''}`;
  for (const [i, step] of c.steps.entries()) {
    const r = results[i];
    if (r === undefined) continue;
    if (!r || typeof r.ticket_id !== 'string' || !r.ticket_id) return `крок ${i + 1}: немає ticket_id`;
    const expect = step.expect ?? '*';
    const allowed = expect === '*' ? ['created', 'duplicate'] : [expect];
    if (!allowed.includes(r.status)) return `крок ${i + 1}: статус ${r.status}, очікували ${allowed.join('|')}`;
    const t = store.tickets.find(t => t.ticket_id === r.ticket_id);
    if (!t || keyOf(t) !== keyOf(step.event)) return `крок ${i + 1}: ticket_id не відповідає заявці цього повідомлення`;
  }
  for (const [a, b] of c.same || []) if (results[a] && results[b] && results[a].ticket_id !== results[b].ticket_id) return `кроки ${a + 1} і ${b + 1}: різні ticket_id`;
  for (const [a, b] of c.different || []) if (results[a] && results[b] && results[a].ticket_id === results[b].ticket_id) return `кроки ${a + 1} і ${b + 1}: однаковий ticket_id`;
  return null;
}

function runVariant(candidate, c, crashIndex, crash, timeout, root) {
  const work = mkdtempSync(join(root, 'intake-'));
  const storeFile = join(work, 'store.json');
  try {
    if (c.store) writeFileSync(storeFile, JSON.stringify(c.store));
    const results = [];
    let crashed = false;
    for (const [i, step] of c.steps.entries()) {
      const out = callHandle(candidate, work, storeFile, step.event, i === crashIndex ? crash : null, timeout);
      if (out.error) return { reason: `крок ${i + 1}: ${out.error}` };
      if (out.crashed) { crashed = true; results[i] = undefined; } else results[i] = out.result;
    }
    return { reason: check(c, results, storeFile), crashed };
  } finally { rmSync(work, { recursive: true, force: true }); }
}

// Повертає { pass, reason, variants } для одного кейсу.
export function runCase(candidate, c, { timeout = 5000, root = realpathSync(tmpdir()) } = {}) {
  candidate = realpathSync(candidate);
  const crashIndex = c.steps.findIndex(s => s.crash);
  if (crashIndex < 0) {
    const { reason } = runVariant(candidate, c, -1, null, timeout, root);
    return { pass: !reason, reason, variants: 1 };
  }
  const spec = c.steps[crashIndex].crash;
  const plan = spec === 'each' ? [false, true] : [!!spec.partial];
  let variants = 0;
  for (const partial of plan) {
    for (let at = spec === 'each' ? 1 : spec.at; at <= 20; at++) {
      variants++;
      const { reason, crashed } = runVariant(candidate, c, crashIndex, { at, partial }, timeout, root);
      if (reason) return { pass: false, reason: `збій ${partial ? 'посередині операції' : 'перед операцією'} ${at}: ${reason}`, variants };
      if (spec !== 'each' || !crashed) break;
    }
  }
  return { pass: true, reason: null, variants };
}
