// Тести контролера на тимчасовій копії проєкту з підробним docker:
// справжні target/, store/, holdout, Docker і модель не чіпаються.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFile, chmod, copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readRecords } from './checks.mjs';

const control = fileURLToPath(new URL('.', import.meta.url));
const TOKEN = 'test-token-not-real';
const OLD = 'Користувач [email] отримав дозвіл';
const NEW = 'Користувачу [email] надано дозвіл';
const keys = Array.from('abcdefghij', (letter) => `u.${letter}`);
const records = [...keys.map((key) => ({ key, text: OLD })), { key: 'a.done', text: 'Оплату на суму [amount] проведено' }];
const holdout = Object.fromEntries(keys.map((key) => [key, ['дозв']]));
const page = `<!doctype html><meta charset="utf-8"><div id="list"></div>
<script type="application/json" id="templates">
${JSON.stringify(records)}
</script>
<script>
for (const { text } of JSON.parse(document.getElementById('templates').textContent)) {
  const message = document.createElement('p');
  message.className = 'message';
  message.textContent = text.replace(/\\[[a-z_]+\\]/g, 'значення');
  document.getElementById('list').append(message);
}
</script>
`;

// Відповідає замість docker: записує виклик, а «агент» повертає те, що задав тест.
const FAKE_DOCKER = `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require('node:fs');
const args = process.argv.slice(2);
const script = JSON.parse(readFileSync(process.env.FAKE_SCRIPT, 'utf8'));
const input = args.includes('-i') ? readFileSync(0, 'utf8') : '';
appendFileSync(process.env.FAKE_LOG, JSON.stringify({ args, input }) + '\\n');
if (args[0] === 'version' && script.dockerOff) process.exit(1);
if (args[0] === 'image') console.log(script.label);
if (args[0] === 'run' && args.includes('claude')) {
  if (script.claudeError) {
    console.log(JSON.stringify({ type: 'result', is_error: true, result: script.claudeError }));
    process.exit(1);
  }
  const reply = args.at(-1).includes('"texts"') ? script.write : script.plan;
  console.log(JSON.stringify({ type: 'result', is_error: false, result: JSON.stringify(reply), total_cost_usd: 0.01 }));
} else if (args[0] === 'run' && args.includes('-i')) {
  console.log(JSON.stringify(script.probe));
}
`;

const defaults = {
  label: createHash('sha256').update(await readFile(join(control, 'Dockerfile'), 'utf8')).digest('hex'),
  probe: { api: true, otherHost: false, direct: false, files: { holdout: false, 'історія сесій': false } },
  plan: { keys: ['u.a'], related: ['u.b'], question: '' },
  write: { texts: { 'u.a': NEW } },
};

async function project(t, { approved = true } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'factory-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const copy = join(root, 'audit-factory', 'control');
  const bin = join(root, 'bin');
  await mkdir(copy, { recursive: true });
  await mkdir(join(root, 'audit-templates'));
  await mkdir(bin);
  for (const name of await readdir(control)) {
    if (name === 'rules.md' || name === 'Dockerfile' || (name.endsWith('.mjs') && !name.endsWith('.test.mjs'))) {
      await copyFile(join(control, name), join(copy, name));
    }
  }
  await writeFile(join(bin, 'docker'), FAKE_DOCKER);
  await chmod(join(bin, 'docker'), 0o755);
  await writeFile(join(root, 'audit-templates', 'index.html'), page);
  await writeFile(join(root, 'holdout.json'), JSON.stringify(holdout));

  const env = {
    ...process.env,
    PATH: `${bin}${delimiter}${process.env.PATH}`,
    CLAUDE_CODE_OAUTH_TOKEN: TOKEN,
    FAKE_SCRIPT: join(root, 'script.json'),
    FAKE_LOG: join(root, 'docker.log'),
  };
  const cli = (args, options) => spawnSync(process.execPath, [join(copy, 'factory.mjs'), ...args],
    { cwd: root, encoding: 'utf8', env, ...options });
  const file = (...parts) => readFile(join(root, ...parts), 'utf8');
  const target = () => file('audit-factory', 'target', 'index.html');

  // Один ран: відповіді product owner (які записи, чи прийняти тексти) і те, що зробить «агент».
  const run = async ({ answers = 'так\nтак\n', script = {}, extraEnv = {}, taskFile = true } = {}) => {
    await writeFile(join(root, 'task.txt'), 'У записі про дозвіл прибрати рід\n');
    await writeFile(join(root, 'script.json'), JSON.stringify({ ...defaults, ...script }));
    await writeFile(join(root, 'docker.log'), '');
    const { status, stdout, stderr } = cli(['run', 'holdout.json', ...(taskFile ? ['task.txt'] : [])],
      { input: answers, env: { ...env, ...extraEnv } });
    const id = stdout.match(/ран (\S+)/)?.[1];
    assert.ok(id, stdout + stderr);
    const calls = (await file('docker.log')).split('\n').filter(Boolean).map((line) => JSON.parse(line));
    const modelCalls = calls.filter(({ args }) => args.includes('claude'));
    return { status, stdout, calls, modelCalls, ...JSON.parse(await file('audit-factory', 'store', id, 'run.json')) };
  };
  if (approved) assert.equal(cli(['approve']).status, 0);
  return { root, cli, file, run, target };
}

test('агент зачепив зайвий запис – відмова; лише підтверджений – прийнято тими самими правилами', async (t) => {
  const { run, target, file } = await project(t);
  const rejected = await run({ script: { write: { texts: { 'u.a': NEW, 'u.b': NEW } } } });
  assert.equal(rejected.verdict, 'REJECTED', rejected.reason);
  assert.equal(rejected.status, 1);
  assert.deepEqual(rejected.errors, { scope: ['u.b'] });
  assert.equal(await target(), page);

  const accepted = await run();
  assert.equal(accepted.verdict, 'ACCEPTED', accepted.reason);
  assert.equal(accepted.status, 0);
  assert.deepEqual(accepted.changes, [{ key: 'u.a', before: OLD, after: NEW }]);
  assert.equal(accepted.rules, rejected.rules);
  assert.equal(accepted.holdout, rejected.holdout);
  assert.equal(accepted.costUsd, 0.02);
  assert.deepEqual(readRecords(await target()).filter(({ text }) => text === NEW).map(({ key }) => key), ['u.a']);
  assert.equal(await file('audit-templates', 'index.html'), page);
  // У target/ змінився тільки текст цього запису, а не формат файла.
  assert.equal(await target(), page.replace(JSON.stringify(OLD), () => JSON.stringify(NEW)));
  assert.match(await file('audit-factory', 'store', 'RUNS.md'), /REJECTED[\s\S]*ACCEPTED/);
});

test('product owner обирає записи, а агент отримує лише їх', async (t) => {
  const { run } = await project(t);
  const result = await run({ answers: 'всі\nтак\n', script: { write: { texts: { 'u.a': NEW, 'u.b': NEW } } } });
  assert.equal(result.verdict, 'ACCEPTED', result.reason);
  assert.equal(result.changed, 2);
  const [, write] = result.modelCalls;
  assert.deepEqual(write.input.match(/"u\.[a-j]"/g), ['"u.a"', '"u.b"']);
});

test('задачу можна ввести в терміналі', async (t) => {
  const { run } = await project(t);
  const result = await run({ taskFile: false, answers: 'Прибрати рід у дозволі\nтак\nтак\n' });
  assert.equal(result.verdict, 'ACCEPTED', result.reason);
  assert.ok(result.modelCalls[0].input.includes('Прибрати рід у дозволі'));
});

test('без підтвердження чи без відповіді на запитання агента тексти не пишуться', async (t) => {
  const { run, target } = await project(t);
  const declined = await run({ answers: 'н\n' });
  assert.equal(declined.verdict, 'CANCELLED');
  assert.equal(declined.modelCalls.length, 1);
  const unclear = await run({ script: { plan: { keys: [], related: [], question: 'Який саме запис?' } } });
  assert.equal(unclear.verdict, 'QUESTION');
  assert.equal(unclear.reason, 'Який саме запис?');
  assert.equal(unclear.modelCalls.length, 1);
  assert.equal(await target(), page);
});

test('тексти, що пройшли перевірки, потрапляють у target/ лише після «так» від product owner', async (t) => {
  const { run, target, file } = await project(t);
  // Перше «так» обирає записи. Далі «н», кінець вводу або три незрозумілі відповіді.
  for (const answers of ['так\nн\n', 'так\n', 'так\nа\nб\nв\n']) {
    const result = await run({ answers });
    assert.equal(result.verdict, 'CANCELLED', result.reason);
    assert.equal(result.status, 2);
    assert.equal(result.modelCalls.length, 2);
    assert.match(result.stdout, /було: {2}Користувач \[email\] отримав дозвіл\n {2}стало: Користувачу \[email\] надано дозвіл[\s\S]*Прийняти ці тексти/);
    assert.equal(await target(), page);
    assert.match(await file('audit-factory', 'store', result.id, 'events.jsonl'), /"actor":"po","stage":"texts","status":"declined"/);
  }
  const accepted = await run({ answers: 'так\nможе\nтак\n' });
  assert.equal(accepted.verdict, 'ACCEPTED', accepted.reason);
  assert.notEqual(await target(), page);
});

test('holdout необовʼязковий: з файлом він перевіряється, без файла в записі рану стоїть «немає»', async (t) => {
  const { run, root } = await project(t);
  const otherMeaning = { write: { texts: { 'u.a': 'Користувачу [email] надано доступ' } } };
  assert.deepEqual((await run({ script: otherMeaning })).errors, { holdout: ['u.a'] });

  await rm(join(root, 'holdout.json'));
  const result = await run({ script: otherMeaning });
  assert.equal(result.verdict, 'ACCEPTED', result.reason);
  assert.equal(result.holdout, 'немає');
  assert.match(result.stdout, /Holdout-файла немає/);
  // Пробам нема чого шукати: неіснуючий файл «невидимий» і без пісочниці.
  const probed = result.calls.flatMap(({ args }) => args).find((arg) => arg.startsWith('PROBE_PATHS='));
  assert.deepEqual(Object.keys(JSON.parse(probed.slice('PROBE_PATHS='.length))), ['код перевірок', 'історія сесій']);
  // Ран, зупинений ще до перевірки, теж каже, що holdout не було.
  assert.equal((await run({ answers: 'н\n' })).holdout, 'немає');
});

test('агент не змінив підтверджене або лишив рід – відмова', async (t) => {
  const { run } = await project(t);
  assert.deepEqual((await run({ script: { write: { texts: {} } } })).errors, { missed: ['u.a'] });
  const gendered = await run({ script: { write: { texts: { 'u.a': 'Користувач [email] отримала дозвіл' } } } });
  assert.deepEqual(Object.keys(gendered.errors), ['gender', 'impersonal']);
});

test('витік у пісочниці, чужий образ чи без токена – агент не запускається', async (t) => {
  const { run } = await project(t);
  const leaky = await run({ script: { probe: { ...defaults.probe, direct: true } } });
  assert.equal(leaky.verdict, 'BLOCKED');
  assert.equal(leaky.modelCalls.length, 0);
  const stale = await run({ script: { label: 'інший' } });
  assert.equal(stale.verdict, 'BLOCKED');
  assert.match(stale.reason, /образ/);
  const anonymous = await run({ extraEnv: { CLAUDE_CODE_OAUTH_TOKEN: '' } });
  assert.equal(anonymous.verdict, 'BLOCKED');
  assert.equal(anonymous.modelCalls.length, 0);
});

test('контейнер агента: без монтувань, лише внутрішня мережа, токена немає в команді', async (t) => {
  const { run } = await project(t);
  const { calls, modelCalls } = await run();
  const network = calls.find(({ args }) => args[0] === 'network' && args[1] === 'create').args;
  assert.ok(network.includes('--internal'));
  assert.equal(modelCalls.length, 2);
  for (const { args } of modelCalls) {
    assert.equal(args[args.indexOf('--network') + 1], network.at(-1));
    assert.equal(args[args.indexOf('--tools') + 1], '');
    assert.equal(args[args.indexOf('--cap-drop') + 1], 'ALL');
  }
  const forbidden = (arg) => arg === '-v' || /^--(mount|volume)/.test(arg) || arg.includes(TOKEN);
  assert.ok(calls.every(({ args }) => !args.some(forbidden)));
});

test('відкат повертає саме ту сторінку, з якою стартував ран', async (t) => {
  const { run, cli, target } = await project(t);
  const { id } = await run();
  assert.notEqual(await target(), page);
  const result = cli(['rollback', id]);
  assert.equal(result.status, 0, result.stdout);
  assert.equal(await target(), page);
  assert.equal(cli(['rollback', 'нема-такого']).status, 2);
});

test('без погодження або після зміни правил ран не стартує', async (t) => {
  const { run, cli, root } = await project(t, { approved: false });
  assert.equal((await run()).verdict, 'BLOCKED');
  cli(['approve']);
  await appendFile(join(root, 'audit-factory', 'control', 'rules.md'), '\nЩе одна умова.\n');
  const blocked = await run();
  assert.equal(blocked.verdict, 'BLOCKED');
  assert.match(blocked.reason, /rules\.md/);
  assert.equal(blocked.modelCalls.length, 0);
});

test('усе потрібне перевіряється до запитання про задачу, а причину названо простими словами', async (t) => {
  const { run, root } = await project(t);
  const stops = async (options, message) => {
    const result = await run({ taskFile: false, ...options });
    assert.match(result.stdout, message);
    assert.doesNotMatch(result.stdout, /Опишіть задачу|ENOENT/);
    assert.equal(result.modelCalls.length, 0);
  };
  await stops({ extraEnv: { CLAUDE_CODE_OAUTH_TOKEN: '' } }, /Фабрика не запустилась[\s\S]*claude setup-token/);
  await stops({ script: { dockerOff: true } }, /Docker не запущений/);
  await stops({ extraEnv: { CHROME: join(root, 'no-chrome') } }, /Не знайдено Google Chrome/);
  await writeFile(join(root, 'holdout.json'), '{');
  await stops({}, /Файл holdout\.json зіпсований/);
});

test('помилку Claude і відмову перевірок названо простими словами', async (t) => {
  const { run } = await project(t);
  const rejected = await run({ script: { write: { texts: { 'u.a': NEW, 'u.b': NEW } } } });
  assert.match(rejected.stdout, /Відхилено, нічого не змінено\.\n {2}змінено запис, який ви не підтверджували: u\.b/);
  const denied = await run({ script: { claudeError: 'API Error: 401 OAuth access token is invalid.' } });
  assert.equal(denied.verdict, 'ERROR');
  assert.match(denied.reason, /не прийняв токен/);
  const limited = await run({ script: { claudeError: 'Claude AI usage limit reached' } });
  assert.match(limited.reason, /вичерпано ліміт Claude/);
});

test('готові тексти без агента: відома помилка – відмова, виправлена – прийнято; target/ не чіпається', async (t) => {
  const { cli, file, root } = await project(t);
  const check = async (texts) => {
    await writeFile(join(root, 'texts.json'), JSON.stringify({ scope: ['u.a'], texts }));
    const { status, stdout, stderr } = cli(['check', 'holdout.json', 'texts.json']);
    const id = stdout.match(/ран (\S+)/)?.[1];
    assert.ok(id, stdout + stderr);
    return { status, stdout, ...JSON.parse(await file('audit-factory', 'store', id, 'run.json')) };
  };
  const broken = await check({ 'u.a': NEW, 'u.b': NEW });
  assert.equal(broken.verdict, 'REJECTED', broken.reason);
  assert.equal(broken.status, 1);
  assert.deepEqual(broken.errors, { scope: ['u.b'] });

  const fixed = await check({ 'u.a': NEW });
  assert.equal(fixed.verdict, 'ACCEPTED', fixed.reason);
  assert.equal(fixed.status, 0);
  assert.match(fixed.stdout, /target\/ не змінювався/);
  assert.equal(fixed.rules, broken.rules);
  assert.equal(fixed.holdout, broken.holdout);
  assert.equal(fixed.changed, 0);
  await assert.rejects(file('audit-factory', 'target', 'index.html'));

  await rm(join(root, 'holdout.json'));
  const blind = await check({ 'u.a': NEW });
  assert.equal(blind.verdict, 'ACCEPTED', blind.reason);
  assert.equal(blind.holdout, 'немає');

  await appendFile(join(root, 'audit-factory', 'control', 'rules.md'), '\nЩе одна умова.\n');
  assert.equal((await check({ 'u.a': NEW })).verdict, 'BLOCKED');
});

test('файл STOP і зіпсований holdout зупиняють ще до агента', async (t) => {
  const { run, root } = await project(t);
  await writeFile(join(root, 'STOP'), '');
  assert.equal((await run()).verdict, 'STOPPED');
  await rm(join(root, 'STOP'));
  await writeFile(join(root, 'holdout.json'), '{');
  const blind = await run();
  assert.equal(blind.verdict, 'ERROR');
  assert.equal(blind.status, 2);
  assert.equal(blind.calls.length, 0);
});
