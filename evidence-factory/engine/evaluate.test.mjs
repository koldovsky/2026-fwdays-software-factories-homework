import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fixture, put, GOOD, BAD } from './fixture.mjs';
import { evaluate } from './evaluate.mjs';
import { approveRequirement, approveCandidate } from './approvals.mjs';
import { hashDir } from './hash.mjs';

const ready = tune => { const f = fixture(tune); const ctx = f.load(); approveRequirement(ctx, 'Тест'); return { f, ctx }; };
const withHuman = c => { c.risk.high.checks.push('human'); };

test('один змінений байт змінює хеш кандидата', () => {
  const f = fixture();
  assert.equal(hashDir(f.candidate(GOOD)), hashDir(f.candidate(GOOD)));
  assert.notEqual(hashDir(f.candidate(GOOD)), hashDir(f.candidate(GOOD + ' ')));
});
test('символьне посилання в кандидаті заборонено', () => {
  const f = fixture(); const dir = f.candidate(GOOD);
  symlinkSync('/etc/hosts', join(dir, 'link'));
  assert.throws(() => hashDir(dir), /посилання/);
});
test('правильний кандидат: ACCEPTED, але не реліз', async () => {
  const { f, ctx } = ready();
  const r = await evaluate(ctx, f.candidate(GOOD));
  assert.equal(r.verdict, 'ACCEPTED');
  assert.equal(r.release, 'WAIT_FOR_HUMAN');
  assert.equal(r.risk, 'high');
  assert.deepEqual(r.checks.map(x => x.status), ['PASS', 'PASS', 'PASS']);
});
test('публічні пройшли, приховані ні: REJECTED з назвою правила', async () => {
  const { f, ctx } = ready();
  const r = await evaluate(ctx, f.candidate(BAD));
  assert.equal(r.verdict, 'REJECTED');
  assert.equal(r.checks[1].status, 'PASS');
  assert.deepEqual(r.checks[2].rules, ['DOUBLE']);
});
test('перша невдача зупиняє дорожчі перевірки', async () => {
  const { f, ctx } = ready();
  const r = await evaluate(ctx, f.candidate('export const run = () => 0;'));
  assert.equal(r.verdict, 'REJECTED');
  assert.deepEqual(r.checks.map(x => x.name), ['spec', 'public']);
});
test('зациклений код: NOT_EARNED через тайм-аут', async () => {
  const { f, ctx } = ready(c => { c.limits.checkSeconds = 0.5; });
  const r = await evaluate(ctx, f.candidate('export const run = () => { for (;;); };'));
  assert.equal(r.verdict, 'NOT_EARNED');
});
test('код із синтаксичною помилкою або без функції: REJECTED', async () => {
  const { f, ctx } = ready();
  for (const source of ['export const run = (', 'export const other = 1;']) assert.equal((await evaluate(ctx, f.candidate(source))).verdict, 'REJECTED');
});
test('без змін приймати нічого', async () => {
  const { f, ctx } = ready();
  assert.equal((await evaluate(ctx, f.candidate('export const run = () => null;\n'))).verdict, 'NOT_EARNED');
});
test('кандидат не може прочитати контрольні файли чи запустити команду', async () => {
  const { f, ctx } = ready();
  const secret = join(ctx.dir, 'control/hidden.json');
  const spy = body => `import fs from 'node:fs'; import cp from 'node:child_process';
    export const run = x => { try { ${body}; return 'LEAK'; } catch (e) { return e.code === 'ERR_ACCESS_DENIED' ? x * 2 : e.code; } };`;
  for (const body of [`fs.readFileSync(${JSON.stringify(secret)})`, `cp.execSync('true')`, `fs.writeFileSync(${JSON.stringify(secret)}, '')`])
    assert.equal((await evaluate(ctx, f.candidate(spy(body)))).verdict, 'ACCEPTED', body);
});
test('зміна входу функцією не проходить', async () => {
  const { f, ctx } = ready();
  ctx.publicCases = [{ name: 'obj', input: { a: 1 }, expected: 2 }];
  const r = await evaluate(ctx, f.candidate('export const run = x => { x.a = 9; return 2; };'));
  assert.equal(r.checks.at(-1).status, 'FAIL');
});
test('нова перевірка типу command працює без зміни рушія', async () => {
  const { f, ctx } = ready(c => {
    c.checks.size = { type: 'command', run: ['node', '-e', 'process.exit(require("fs").statSync(process.argv[1]+"/src/run.mjs").size>60?1:0)', '{candidate}'] };
    c.risk.high.checks.push('size');
  });
  assert.equal((await evaluate(ctx, f.candidate(GOOD))).verdict, 'ACCEPTED');
  assert.equal((await evaluate(ctx, f.candidate(GOOD + '// ' + 'x'.repeat(80)))).verdict, 'REJECTED');
});
test('відсутня програма перевірки: NOT_EARNED', async () => {
  const { f, ctx } = ready(c => { c.checks.x = { type: 'command', run: ['no-such-program-xyz'] }; c.risk.high.checks.push('x'); });
  assert.equal((await evaluate(ctx, f.candidate(GOOD))).verdict, 'NOT_EARNED');
});
test('файл зупинки', async () => {
  const { f, ctx } = ready(); put(ctx.dir, { STOP: '' });
  const r = await evaluate(ctx, f.candidate(GOOD));
  assert.equal(r.verdict, 'NOT_EARNED'); assert.equal(r.checks.length, 0);
});
test('вимога без погодження або змінена після нього', async () => {
  const f = fixture(); const good = f.candidate(GOOD);
  assert.equal((await evaluate(f.load(), good)).verdict, 'NOT_EARNED');
  approveRequirement(f.load(), 'Тест');
  assert.equal((await evaluate(f.load(), good)).verdict, 'ACCEPTED');
  put(f.root, { 'openspec/changes/demo/specs/demo/spec.md': 'triple the number' });
  assert.equal((await evaluate(f.load(), good)).verdict, 'NOT_EARNED');
});
test('зміна контракту скасовує погодження', async () => {
  const f = fixture(); approveRequirement(f.load(), 'Тест');
  const path = join(f.root, 'evidence-factory/contract.json');
  const c = JSON.parse(readFileSync(path, 'utf8')); c.limits.usd = 1; put(f.root, { 'evidence-factory/contract.json': c });
  assert.equal((await evaluate(f.load(), f.candidate(GOOD))).verdict, 'NOT_EARNED');
});
test('високий ризик чекає людину, погодження діє лише для того самого хешу', async () => {
  const { f, ctx } = ready(withHuman);
  const good = f.candidate(GOOD);
  const first = await evaluate(ctx, good);
  assert.equal(first.verdict, 'WAITING_HUMAN');
  approveCandidate(ctx, first.candidate, 'Тест');
  assert.equal((await evaluate(ctx, good)).verdict, 'ACCEPTED');
  const other = await evaluate(ctx, f.candidate(GOOD + '\n'));
  assert.equal(other.verdict, 'NOT_EARNED');
  assert.match(other.checks.at(-1).reason, /іншої версії/);
});
test('погодити можна лише кандидата, який чекає людину', async () => {
  const { f, ctx } = ready(withHuman);
  const bad = await evaluate(ctx, f.candidate(BAD));
  assert.throws(() => approveCandidate(ctx, bad.candidate, 'Тест'), /не чекає/);
  assert.throws(() => approveCandidate(ctx, 'f'.repeat(64), 'Тест'), /не чекає/);
});
test('звіт: хеші, час, невідома вартість не нуль, повтор дає той самий результат', async () => {
  const { f, ctx } = ready(); const dir = f.candidate(BAD);
  const [a, b] = [await evaluate(ctx, dir), await evaluate(ctx, dir)];
  for (const key of ['candidate', 'requirement', 'contract', 'oracle', 'engine']) { assert.match(a[key], /^[0-9a-f]{64}$/); assert.equal(a[key], b[key]); }
  assert.equal(a.usd, null);
  assert.notEqual(a.id, b.id);
  const plain = r => r.checks.map(({ ms, ...x }) => x);
  assert.deepEqual(plain(a), plain(b));
  assert.ok(existsSync(join(ctx.runs, a.id, 'report.json')));
  assert.ok(existsSync(join(ctx.runs, a.id, 'candidate/src/run.mjs')));
});
