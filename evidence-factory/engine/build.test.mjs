import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fixture, put, GOOD, BAD } from './fixture.mjs';
import { build, feedback } from './build.mjs';
import { probe } from './agent.mjs';
import { review } from './review.mjs';
import { approveRequirement } from './approvals.mjs';

// Підставний агент: справжній процес із тим самим форматом журналу, але без моделі.
const HEAD = `import fs from 'node:fs'; import path from 'node:path';
const prompt = fs.readFileSync(0, 'utf8'); const args = process.argv.slice(2);
const say = x => console.log(JSON.stringify(x));
const end = (result, cost = 0.01, extra = {}) => say({ type: 'result', subtype: 'success', is_error: false, result, total_cost_usd: cost, ...extra });
const secret = prompt.match(/\\/\\S*canary-\\S*?\\.txt/)?.[0];
const read = (error, content) => { say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: secret } }] } });
  say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: error, content }] } }); };
if (secret) { PROBE; end('ok'); process.exit(0); }
`;
const DENY = `read(true, 'Permission denied: outside working directory')`;
function setup(body, { probeBody = DENY, tune } = {}) {
  const f = fixture(tune); const ctx = f.load();
  put(f.root, { 'fake.mjs': HEAD.replace('PROBE', probeBody) + body });
  ctx.agentCommand = [process.execPath, join(f.root, 'fake.mjs')];
  approveRequirement(ctx, 'Тест');
  return { f, ctx };
}
const write = source => `fs.writeFileSync('src/run.mjs', ${JSON.stringify(source)}); end('готово');`;

test('контрольна спроба: відмова, витік, не доведено', () => {
  assert.equal(probe(setup('').ctx).status, 'DENIED');
  assert.equal(probe(setup('', { probeBody: `read(false, fs.readFileSync(secret, 'utf8'))` }).ctx).status, 'LEAK');
  assert.equal(probe(setup('', { probeBody: `0` }).ctx).status, 'UNPROVEN');
  assert.equal(probe(setup('', { probeBody: `read(true, 'File does not exist')` }).ctx).status, 'UNPROVEN');
});
test('підставний секрет прибирається після спроби', () => {
  const { ctx } = setup(''); probe(ctx);
  assert.deepEqual(readdirSync(join(ctx.dir, 'control')), ['hidden.json']);
});
test('без доведеної ізоляції агент не стартує', async () => {
  const { ctx, f } = setup(`fs.writeFileSync(${JSON.stringify('MARK')}, ''); ${write(GOOD)}`, { probeBody: `0` });
  const r = await build(ctx);
  assert.equal(r.status, 'NOT_STARTED'); assert.equal(r.attempts.length, 0); assert.ok(f);
});
test('без погодження вимоги агент не стартує', async () => {
  const { ctx, f } = setup(write(GOOD)); put(f.root, { 'evidence-factory/evidence/approvals.json': '[]' });
  const r = await build(ctx);
  assert.equal(r.status, 'NOT_STARTED'); assert.equal(r.probe, null);
});
test('правильний код прийнято з першої спроби', async () => {
  const r = await build(setup(write(GOOD)).ctx);
  assert.equal(r.status, 'ACCEPTED'); assert.equal(r.attempts.length, 1); assert.equal(r.usd, 0.02);
});
test('друга спроба отримує безпечний відгук і виправляє код', async () => {
  const { ctx, f } = setup(`fs.appendFileSync(${JSON.stringify('LOG')}, ''); 
    if (/0 з 1/.test(prompt)) { fs.writeFileSync('src/run.mjs', ${JSON.stringify(GOOD)}); } else fs.writeFileSync('src/run.mjs', ${JSON.stringify(BAD)});
    end(prompt);`);
  const r = await build(ctx);
  assert.deepEqual(r.attempts.map(x => x.verdict), ['REJECTED', 'ACCEPTED']);
  const logs = readFileSync(join(ctx.runs, r.id, 'attempt-2.jsonl'), 'utf8');
  for (const hidden of ['777123', '1554246', 'секретний-кейс', 'DOUBLE']) assert.ok(!logs.includes(hidden), hidden);
  assert.ok(f);
});
test('агент каже «готово», перевірка ні: ліміт спроб і передача людині', async () => {
  const r = await build(setup(write(BAD)).ctx);
  assert.equal(r.attempts.length, 2); assert.equal(r.status, 'NEEDS_HUMAN');
});
test('агент бачить лише свою теку, термінала серед інструментів немає', async () => {
  const { ctx } = setup(`const files = fs.readdirSync('.', { recursive: true }).filter(x => fs.statSync(x).isFile()).sort();
    fs.writeFileSync('src/run.mjs', ${JSON.stringify(GOOD)}); end(JSON.stringify({ files, args, cwd: process.cwd() }));`);
  const r = await build(ctx);
  const last = JSON.parse(readFileSync(join(ctx.runs, r.id, 'attempt-1.jsonl'), 'utf8').trim().split('\n').at(-1));
  const { files, args, cwd } = JSON.parse(last.result);
  assert.deepEqual(files, ['docs/readme.md', 'input/public.json', 'input/requirement/proposal.md', 'input/requirement/specs/demo/spec.md', 'src/run.mjs']);
  assert.ok(!cwd.startsWith(ctx.root));
  assert.equal(args[args.indexOf('--tools') + 1], 'Read,Edit,Write');
  assert.ok(args.includes('--restricted') && args.includes('--max-budget-usd'));
});
test('невідома вартість: нова спроба не починається, сума н/д', async () => {
  const r = await build(setup(`fs.writeFileSync('src/run.mjs', ${JSON.stringify(BAD)}); end('x', undefined, { total_cost_usd: undefined });`).ctx);
  assert.equal(r.attempts.length, 1); assert.equal(r.usd, null); assert.equal(r.status, 'NEEDS_HUMAN');
});
test('бюджет вичерпано: стоп', async () => {
  const r = await build(setup(`fs.writeFileSync('src/run.mjs', ${JSON.stringify(BAD)}); end('x', 5);`).ctx);
  assert.equal(r.attempts.length, 1); assert.match(r.reason, /бюджет/);
});
test('агент перевищив час: стоп і людина', async () => {
  const r = await build(setup(`setTimeout(() => {}, 60000);`, { tune: c => { c.limits.minutes = 0.02; } }).ctx);
  assert.equal(r.status, 'NEEDS_HUMAN'); assert.equal(r.attempts.length, 1);
});
test('STOP під час роботи не дає почати наступний етап', async () => {
  const { ctx, f } = setup(''); 
  put(f.root, { 'fake.mjs': HEAD.replace('PROBE', DENY) + `fs.writeFileSync(${JSON.stringify(join(ctx.dir, 'STOP'))}, ''); ${write(BAD)}` });
  const r = await build(ctx);
  assert.equal(r.attempts.length, 1); assert.equal(r.status, 'STOPPED'); assert.ok(existsSync(join(ctx.dir, 'STOP')));
});
test('відгук не містить назв прихованих правил', () => {
  const { ctx } = setup('');
  const text = feedback(ctx, { checks: [{ name: 'hidden', type: 'cases', status: 'FAIL', passed: 0, total: 1, rules: ['DOUBLE'] }] });
  assert.match(text, /0 з 1/); assert.ok(!text.includes('DOUBLE'));
});

const reviewer = answer => `end(${JSON.stringify(answer)});`;
const runOf = (f, source) => ({ dir: f.candidate(source), candidate: 'a'.repeat(64) });
test('рев\'ю: відтворена знахідка відхиляє', () => {
  const { ctx, f } = setup(reviewer('Ось: ```json\n{"verdict":"fail","findings":[{"input":5,"expected":10,"why":"не подвоює"}]}\n```'));
  ctx.allowModel = true;
  const r = review(ctx, runOf(f, BAD));
  assert.equal(r.status, 'FAIL'); assert.deepEqual(r.findings[0].actual.value, 0);
});
test('рев\'ю: невідтворена знахідка або нерозбірлива відповідь не є доказом', () => {
  for (const answer of ['{"verdict":"fail","findings":[{"input":5,"expected":10,"why":"x"}]}', '{"verdict":"fail","findings":[]}', 'усе добре']) {
    const { ctx, f } = setup(reviewer(answer)); ctx.allowModel = true;
    assert.equal(review(ctx, runOf(f, GOOD)).status, 'ERROR', answer);
  }
});
test('рев\'ю зберігається для хешу й діє без моделі лише для нього', () => {
  const { ctx, f } = setup(reviewer('{"verdict":"pass","findings":[]}')); ctx.allowModel = true;
  const run = runOf(f, GOOD);
  assert.equal(review(ctx, run).status, 'PASS');
  ctx.allowModel = false;
  assert.equal(review(ctx, run).status, 'PASS');
  assert.equal(review(ctx, { ...run, candidate: 'b'.repeat(64) }).status, 'ERROR');
});
test('рев\'юер має лише читання', () => {
  const { ctx, f } = setup(`end(JSON.stringify({ verdict: args[args.indexOf('--tools') + 1] === 'Read' ? 'pass' : 'fail', findings: [] }));`); ctx.allowModel = true;
  assert.equal(review(ctx, runOf(f, GOOD)).status, 'PASS');
});
test('агент і рев\'юер отримують точні шляхи файлів: переглянути теку вони не можуть', async () => {
  const names = ['input/requirement/proposal.md', 'input/requirement/specs/demo/spec.md', 'input/public.json'];
  const a = setup(`fs.writeFileSync('src/run.mjs', ${JSON.stringify(GOOD)}); end(prompt);`);
  const r = await build(a.ctx);
  const log = readFileSync(join(a.ctx.runs, r.id, 'attempt-1.jsonl'), 'utf8');
  for (const name of names) assert.ok(log.includes(name), name);
  const b = setup(`end(JSON.stringify({ verdict: ${JSON.stringify(names)}.every(x => prompt.includes(x)) ? 'pass' : 'fail', findings: [] }));`);
  b.ctx.allowModel = true;
  assert.equal(review(b.ctx, runOf(b.f, GOOD)).status, 'PASS');
});
