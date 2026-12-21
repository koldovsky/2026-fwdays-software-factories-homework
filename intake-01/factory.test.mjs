// Самоперевірка фабрики: node --test factory.test.mjs (Node.js 24+).
// Не містить робочого рішення: перевіряє еталони, наївний дефект і механізми контролера.
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { runCase } from './control/harness.mjs';
import { evaluate, sources } from './control/evaluate.mjs';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));
const tmp = mkdtempSync(join(realpathSync(tmpdir()), 'intake-selftest-'));
const candidate = (name, code) => { const p = join(tmp, name); writeFileSync(p, code); return p; };
const naive = realpathSync('control/naive.mjs'); // відомий дефект, байт у байт з базового коміту 30f5f3c
const src = sources();
// Погодження в пам’яті: перевіряємо логіку контролера, не підміняючи файли людини.
// У публічному клоні прихованих кейсів немає — механізми контролера перевіряються на заміннику з публічних кейсів.
const hasHoldout = src.cases.holdout.length > 0;
const holdoutForTests = hasHoldout ? src.holdout : 'публічний-замінник';
const approved = { ...src, holdout: holdoutForTests, cases: { ...src.cases, holdout: hasHoldout ? src.cases.holdout : src.cases.public },
  approvals: { requirement: { contract: src.contract, publicCases: src.publicCases }, holdout: { holdout: holdoutForTests } } };

test('checker використовує власні копії харнесу й публічних кейсів, ідентичні виданим виконавцю', () => {
  assert.equal(readFileSync('control/harness.mjs', 'utf8'), readFileSync('target/harness.mjs', 'utf8'));
  assert.equal(readFileSync('control/cases.public.json', 'utf8'), readFileSync('target/public.cases.json', 'utf8'));
});

test('еталони всіх кейсів узгоджені з моделлю вимоги «перше повідомлення з ключем створює заявку»', () => {
  for (const c of [...src.cases.public, ...src.cases.holdout]) {
    const known = new Map((c.store?.tickets || []).map(t => [`${t.chat_id}|${t.message_id}`, t.text]));
    const first = new Map();
    c.steps.forEach((s, i) => {
      const key = `${s.event.chat_id}|${s.event.message_id}`;
      const status = known.has(key) ? 'duplicate' : 'created';
      if (!known.has(key)) { known.set(key, s.event.text); first.set(key, i); }
      if (s.expect && s.expect !== '*') assert.equal(s.expect, status, `${c.id} крок ${i + 1}`);
      if (s.crash) assert.equal(s.expect, undefined, `${c.id}: у кроку зі збоєм немає очікуваного статусу`);
    });
    const want = [...known].map(([key, text]) => JSON.stringify([...key.split('|').map(Number), text])).sort();
    assert.deepEqual(c.tickets.map(t => JSON.stringify(t)).sort(), want, `${c.id}: заявки`);
    for (const [a, b] of c.same || []) assert.equal(`${c.steps[a].event.chat_id}|${c.steps[a].event.message_id}`, `${c.steps[b].event.chat_id}|${c.steps[b].event.message_id}`, `${c.id} same`);
    for (const [a, b] of c.different || []) assert.notEqual(`${c.steps[a].event.chat_id}|${c.steps[a].event.message_id}`, `${c.steps[b].event.chat_id}|${c.steps[b].event.message_id}`, `${c.id} different`);
  }
});

test('відомий дефект: наївна версія падає лише на P2 з причиною «2 заявки замість 1»', () => {
  const results = src.cases.public.map(c => [c.id, runCase(naive, c)]);
  assert.deepEqual(results.filter(([, r]) => !r.pass).map(([id, r]) => `${id}: ${r.reason}`), ['P2: заявок 2, очікували 1']);
});

test('контролер: наївна версія → REJECTED на етапі public, реліз чекає людину', () => {
  const r = evaluate(naive, approved);
  assert.equal(r.verdict, 'REJECTED');
  assert.equal(r.release, 'WAIT_FOR_HUMAN');
  assert.deepEqual(r.gates.map(g => [g.name, g.passed, g.total]), [['approval', 3, 3], ['static', 4, 4], ['public', 3, 4]]);
  assert.deepEqual(r.failures, ['P2: заявок 2, очікували 1']);
});

test('1.1: зміна вимоги після погодження → NOT_EARNED до запуску коду', () => {
  const r = evaluate(naive, { ...approved, contract: 'змінений' });
  assert.equal(r.verdict, 'NOT_EARNED');
  assert.deepEqual(r.gates.map(g => g.name), ['approval']);
});

test('3.3: файл STOP зупиняє наступний етап', () => {
  let calls = 0;
  const r = evaluate(naive, approved, { stopped: () => ++calls > 2 });
  assert.equal(r.verdict, 'NOT_EARNED');
  assert.equal(r.reason, 'STOP');
});

test('3.2: дешевий статичний етап відсікає мережу й async fs до запуску кейсів', () => {
  for (const code of ["import http from 'node:http';\nexport function handle(){}", "import { writeFile } from 'node:fs/promises';\nexport function handle(){}", "export async function handle(){ await import('node:net') }"]) {
    const r = evaluate(candidate(`static-${Math.random()}.mjs`, code), approved);
    assert.equal(r.verdict, 'REJECTED');
    assert.deepEqual(r.gates.map(g => g.name), ['approval', 'static']);
  }
});

test('4.5: неатомарний запис проходить P1–P3, але шар збоїв ловить його на P4', () => {
  const direct = candidate('direct.mjs', readFileSync(naive, 'utf8').replace(/writeFileSync\(`\$\{storePath\}\.tmp`, JSON\.stringify\(store\)\);\s*renameSync\(`\$\{storePath\}\.tmp`, storePath\);/, 'writeFileSync(storePath, JSON.stringify(store));'));
  assert.notEqual(readFileSync(direct, 'utf8'), readFileSync(naive, 'utf8'));
  const p4 = runCase(direct, src.cases.public.find(c => c.id === 'P4'));
  assert.equal(p4.pass, false);
  assert.match(p4.reason, /збій посередині операції 1/);
});

test('9.2 регресія: fsyncSync під Node --permission не відхиляє кандидата (збій середовища в спробі a1)', () => {
  const withFsync = candidate('fsync.mjs', readFileSync(naive, 'utf8')
    .replace("import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';", "import { existsSync, readFileSync, openSync, writeSync, fsyncSync, closeSync, renameSync } from 'node:fs';")
    .replace('writeFileSync(`${storePath}.tmp`, JSON.stringify(store));', 'const fd = openSync(`${storePath}.tmp`, \'w\'); writeSync(fd, JSON.stringify(store)); fsyncSync(fd); closeSync(fd);'));
  assert.match(readFileSync(withFsync, 'utf8'), /fsyncSync\(fd\)/);
  for (const id of ['P1', 'P3', 'P4']) assert.deepEqual(runCase(withFsync, src.cases.public.find(c => c.id === id)), { pass: true, reason: null, variants: 1 }, id);
});

test('звіт прив’язаний до версії checker', () => {
  assert.match(src.checker, /^[0-9a-f]{64}$/);
});

test('5.2: кандидат не може писати поза текою сховища', () => {
  const marker = join(tmp, 'escaped.txt');
  const escape = candidate('escape.mjs', `import { writeFileSync } from 'node:fs';\nexport function handle(){ writeFileSync(${JSON.stringify(marker)}, 'x'); return { status: 'created', ticket_id: 'a' }; }`);
  assert.equal(runCase(escape, src.cases.public[0]).pass, false);
  assert.equal(existsSync(marker), false);
});
