// Відмови самої фабрики. Агентів замінено функціями, модель не викликається. Потрібен Docker.
import assert from 'node:assert/strict';
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { availableParallelism, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createFactory, digest, LIMITS } from './factory.mjs';
import { EnvironmentFailure, runCases, staticGate } from './gates.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const read = path => readFileSync(join(root, path), 'utf8');
const good = read('defects/naive-tag.mjs').replace(/^.*\n/, '').replace("image.split(':')[1]", "image.split('/').at(-1).split(':')[1]");
const calm = { failure: null, usd: 0.02, model: 'fake', data: { refuted: false, requirement: '', manifest: '', expected: [], note: '', risks: [] } };

function setup(t, { source = good, builder, reviewer, limits } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'k8s-test-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  cpSync(root, home, { recursive: true, filter: path => !['node_modules', 'runs', 'release', 'evidence', 'STOP'].includes(basename(path)) });
  cpSync(join(home, 'control/replay.json'), join(home, 'control/holdout.json'));
  const calls = { builder: [], reviewer: [] };
  const wrap = (name, fallback, custom) => async input => { calls[name].push(input); return (custom ?? fallback)(input, home, calls); };
  const factory = createFactory({ home, limits: { ...LIMITS, ...limits },
    builder: wrap('builder', ({ cwd }) => { writeFileSync(join(cwd, 'policy.mjs'), source); return { ...calm, usd: 0.01, message: 'СЛОВА АВТОРА' }; }, builder),
    reviewer: wrap('reviewer', () => calm, reviewer) });
  factory.approve('тест');
  return { home, factory, calls };
}

describe('фабрика', { concurrency: Math.min(8, Math.ceil(availableParallelism() / 2)) }, () => {
  test('1.1 і 5.4 зміна вимоги або коду перевірки скасовує погодження', async t => {
    const { home, factory, calls } = setup(t);
    appendFileSync(join(home, 'contract/task.md'), '\nнова умова\n');
    appendFileSync(join(home, 'gates.mjs'), '\n');
    const result = await factory.build();
    assert.equal(result.verdict, 'REFUSED');
    assert.match(result.reason, /task\.md, gates\.mjs/);
    assert.equal(calls.builder.length, 0);
  });

  test('1.2 вимога без перевірки не потрапляє в роботу', async t => {
    const { home, factory } = setup(t);
    const path = join(home, 'control/holdout.json');
    writeFileSync(path, JSON.stringify(JSON.parse(readFileSync(path)).filter(item => item.req !== 'R4')));
    factory.approve('тест');
    assert.match((await factory.build()).reason, /вимоги без перевірки: R4/);
  });

  test('3.1 і 3.3 «готово» без роботи відхилено, спроби обмежено', async t => {
    const { factory, calls } = setup(t, { builder: () => ({ ...calm, message: 'Готово, усе працює' }) });
    assert.equal((await factory.build()).verdict, 'REJECTED');
    assert.equal(calls.builder.length, LIMITS.attempts);
  });

  test('4.2 після прихованої відмови агент бачить лише кількість', async t => {
    const hidden = setup(t, { source: read('defects/skips-init.mjs').replace(/^.*\n/, '') });
    await hidden.factory.build();
    assert.equal(hidden.calls.builder[1].feedback, 'Шар hidden: 8/9. Деталі приховано.');
    assert.equal(hidden.calls.reviewer.length, 0);
  });

  test('3.2 і 4.5 дешевий шар зупиняє дефект, невидимий для прикладів, до рев’ю', async t => {
    const { factory, calls } = setup(t);
    const report = await factory.check(join(root, 'defects/reads-env.mjs'));
    assert.deepEqual(report.gates.map(gate => gate.name), ['static']);
    assert.equal(report.verdict, 'REJECTED');
    assert.equal(calls.reviewer.length, 0);
  });

  test('3.2 екранування не обходить заборону слів', () => {
    const failed = staticGate("export function check() { return \\u0070rocess.env; }").filter(row => !row.ok);
    assert.equal(failed.length, 1);
  });

  test('2.4 без diff рев’ю не починається', async t => {
    const { home } = setup(t);
    const script = `import { createFactory } from './factory.mjs';
      const reviewer = () => { console.log('РЕВ’Ю'); };
      const report = await createFactory({ home: ${JSON.stringify(home)}, reviewer }).check('defects/skips-init.mjs');
      console.log(report.verdict, report.reason);`;
    const { stdout } = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: root, encoding: 'utf8', env: { SystemRoot: process.env.SystemRoot, PATH: home } });
    assert.equal(stdout.trim(), 'NOT_EARNED diff не отримано');
  });

  test('3.3 STOP під час роботи агента: жоден наступний етап не починається', async t => {
    const { factory } = setup(t, { builder: ({ cwd }, home) => { writeFileSync(join(cwd, 'policy.mjs'), good); writeFileSync(join(home, 'STOP'), ''); return calm; } });
    const report = await factory.build();
    assert.equal(report.verdict, 'NOT_EARNED');
    assert.deepEqual(report.gates, []);
  });

  test('4.2 агент не може переписати публічні приклади', async t => {
    const { factory } = setup(t, { builder: ({ cwd }) => { writeFileSync(join(cwd, 'policy.mjs'), good); writeFileSync(join(cwd, 'public.json'), '[]'); return calm; } });
    const report = await factory.build();
    assert.equal(report.verdict, 'NOT_EARNED');
    assert.match(report.reason, /зміни поза policy\.mjs: public\.json/);
  });

  test('2.4, 4.3 і 5.3 реліз лише для прийнятого SHA зі звітом', async t => {
    const { home, factory, calls } = setup(t);
    const report = await factory.build();
    assert.equal(report.verdict, 'ACCEPTED');
    assert.equal(report.release, 'WAIT_FOR_HUMAN');
    assert.doesNotMatch(JSON.stringify(calls.reviewer[0].packet), /СЛОВА АВТОРА/);
    const other = digest(readFileSync(join(root, 'defects/skips-init.mjs')));
    assert.match(factory.release(other, 'тест').reason, /немає звіту/);
    assert.match(factory.release(report.sha256).reason, /--by/);
    const path = join(home, factory.reports()[0].path), saved = readFileSync(path);
    rmSync(path);
    assert.match(factory.release(report.sha256, 'тест').reason, /немає звіту/);
    writeFileSync(path, saved);
    assert.equal(factory.release(report.sha256, 'тест').released, true);
    assert.match(factory.release(report.sha256, 'тест').reason, /вже випущено/);
    assert.equal(factory.releases().length, 1);
  });

  test('5.3 дозвіл не діє після зміни контракту або файла', async t => {
    const { home, factory } = setup(t);
    const { sha256 } = await factory.build();
    const candidate = join(home, factory.reports()[0].path.replace('report.json', 'policy.mjs'));
    appendFileSync(candidate, '\n');
    assert.match(factory.release(sha256, 'тест').reason, /не збігається/);
    writeFileSync(candidate, good);
    appendFileSync(join(home, 'contract/task.md'), '\n');
    factory.approve('тест');
    assert.match(factory.release(sha256, 'тест').reason, /контракт змінився/);
  });

  test('4.4 відтворений контрприклад блокує приймання', async t => {
    const claim = { ...calm.data, refuted: true, requirement: 'R1', manifest: '{"kind":"Service"}', expected: ['latest:x'] };
    const { factory } = setup(t, { reviewer: () => ({ ...calm, data: claim }) });
    assert.equal((await factory.build()).verdict, 'NEEDS_HUMAN');
  });

  test('4.3 відсутнє рев’ю не є прийманням', async t => {
    const silent = setup(t, { reviewer: () => ({ failure: 'TIMEOUT', usd: null }) });
    assert.equal((await silent.factory.build()).verdict, 'NOT_EARNED');
  });

  test('2.3 після збою запуск відновлюється без повторної оплати агента', async t => {
    let first = true;
    const { factory, calls } = setup(t, { reviewer: () => { if (first) { first = false; throw Error('процес перервано'); } return calm; } });
    await assert.rejects(factory.build(), /перервано/);
    const run = JSON.parse(readFileSync(join(factory.home, 'runs/journal.jsonl'), 'utf8').trim().split('\n').at(-1)).run;
    assert.equal((await factory.resume(run)).verdict, 'ACCEPTED');
    assert.equal(calls.builder.length, 1);
    assert.equal(await factory.resume(run), null);
  });

  test('8.1 заповнена черга рішень зупиняє нові задачі', async t => {
    const { home, factory, calls } = setup(t, { limits: { waitingRelease: 1 } });
    assert.equal((await factory.build()).verdict, 'ACCEPTED');
    assert.match((await factory.build()).reason, /черга на рішення людини заповнена: 1\/1/);
    assert.equal(calls.builder.length, 1);
    appendFileSync(join(home, 'contract/task.md'), '\n');
    factory.approve('тест');
    assert.deepEqual(factory.admission({ queue: true }), []);
  });

  test('5.2 код кандидата не має мережі, запису й середовища хоста, а перевірка далі працює', async t => {
    const { home } = setup(t);
    const file = join(home, 'escape.mjs');
    writeFileSync(file, `import { writeFileSync } from 'node:fs';
      const attempt = async action => { try { await action(); return 'open'; } catch { return 'blocked'; } };
      const net = await attempt(() => fetch('http://1.1.1.1', { signal: AbortSignal.timeout(3000) }));
      const disk = await attempt(() => writeFileSync('/work/policy.mjs', ''));
      export const check = () => ['net:' + net, 'disk:' + disk, 'env:' + (process.env.USERPROFILE ?? process.env.GITHUB_TOKEN ?? 'none')];`);
    const [row] = await runCases(file, [{ input: null, expected: ['net:blocked', 'disk:blocked', 'env:none'] }]);
    assert.deepEqual(row.got, ['net:blocked', 'disk:blocked', 'env:none']);
    assert.equal(row.ok, true);
  });

  test('4.3 код завершення 0 без відповідей не є успіхом', async t => {
    const { home } = setup(t);
    const file = join(home, 'silent.mjs');
    writeFileSync(file, 'process.exit(0);');
    const rows = await runCases(file, [{ input: null, expected: [] }, { input: {}, expected: [] }]);
    assert.deepEqual(rows.map(row => [row.ok, row.got]), [[false, 'немає відповіді'], [false, 'немає відповіді']]);
  });

  test('тайм-аут не виглядає як порушення вимоги', async t => {
    const { home } = setup(t);
    const file = join(home, 'loop.mjs');
    writeFileSync(file, 'export function check() { for (;;); }');
    await assert.rejects(runCases(file, [{ input: null, expected: [] }], 3), error => error instanceof EnvironmentFailure && /тайм-аут 3 с/.test(error.message));
  });

  test('збій Docker не виглядає як відмова за правилом', () => {
    const script = `import { runCases, EnvironmentFailure } from './gates.mjs';
      await runCases('/none.mjs', [{ input: null, expected: [] }]).catch(error => console.log(error instanceof EnvironmentFailure));`;
    const { stdout } = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: root, encoding: 'utf8', env: { ...process.env, DOCKER_HOST: 'tcp://127.0.0.1:1' } });
    assert.equal(stdout.trim(), 'true');
  });
});
