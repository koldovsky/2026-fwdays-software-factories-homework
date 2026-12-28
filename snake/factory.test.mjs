import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { purityProblem } from './lib/purity.mjs';

// Кожен тест працює у власній тимчасовій теці з копією контролера, власною вимогою,
// власними прикладами й табличним «еталоном». Справжні приватні файли не потрібні.
const here = fileURLToPath(new URL('.', import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => JSON.stringify(value, null, 2);
const base = { width: 5, height: 5, snake: [[2, 2], [1, 2]], dir: 'right', food: [4, 4], score: 0, status: 'playing' };
const example = (id, number, input, keys, rand, output) => {
  const state = { ...base, ...input };
  return { id, requirement: `SNAKE-01/R${number}`, state, keys, rand, expected: { ...state, ...output } };
};

// Перший приклад кожної вимоги має стати публічним, другий — прихованим.
const cases = [
  example('r1-open', 1, {}, [], 0, { snake: [[3, 2], [2, 2]] }),
  example('r1-secret', 1, { snake: [[0, 1], [0, 0]], dir: 'down', score: 7901 }, [], 0, { snake: [[0, 2], [0, 1]] }),
  example('r2-open', 2, {}, ['up'], 0, { snake: [[2, 1], [2, 2]], dir: 'up' }),
  example('r2-secret', 2, { score: 7902 }, ['left'], 0, { snake: [[3, 2], [2, 2]] }),
  example('r2-multi-secret', 2, { score: 7903 }, ['down', 'left'], 0, { snake: [[2, 3], [2, 2]], dir: 'down' }),
  example('r3-open', 3, { food: [3, 2] }, [], 0, { snake: [[3, 2], [2, 2], [1, 2]], score: 1, food: [0, 0] }),
  example('r3-secret', 3, { food: [2, 1], score: 7904 }, ['up'], 0.5, { snake: [[2, 1], [2, 2], [1, 2]], dir: 'up', score: 7905, food: [4, 2] }),
  example('r4-open', 4, { food: [3, 2] }, [], 0.99, { snake: [[3, 2], [2, 2], [1, 2]], score: 1, food: [4, 4] }),
  example('r4-secret', 4, { food: [3, 2], score: 7906 }, [], 0.25, { snake: [[3, 2], [2, 2], [1, 2]], score: 7907, food: [0, 1] }),
  example('r5-open', 5, { width: 3, height: 1, snake: [[1, 0], [0, 0]], food: [2, 0] }, [], 0, { snake: [[2, 0], [1, 0], [0, 0]], score: 1, food: null, status: 'won' }),
  example('r5-secret', 5, { width: 2, height: 2, snake: [[0, 0], [1, 0], [1, 1]], dir: 'left', food: [0, 1], score: 7908 }, ['down'], 0, { snake: [[0, 1], [0, 0], [1, 0], [1, 1]], dir: 'down', score: 7909, food: null, status: 'won' }),
  example('r6-open', 6, { snake: [[4, 2], [3, 2]] }, [], 0, { status: 'over' }),
  example('r6-secret', 6, { snake: [[2, 0], [1, 0]], score: 7910 }, ['up'], 0, { dir: 'up', status: 'over' }),
  example('r7-open', 7, { status: 'over' }, ['up'], 0, {}),
  example('r7-secret', 7, { food: null, score: 7911, status: 'won' }, [], 0, {})
];
const control = example('control-secret', 2, { snake: [[3, 1], [3, 0]], dir: 'down', score: 7912 }, ['left', 'up'], 0, { snake: [[2, 1], [3, 1]], dir: 'left' });
const open = [example('open-r2', 2, {}, ['down', 'left'], 0, { snake: [[2, 3], [2, 2]], dir: 'down' })];

const allIds = [1, 2, 3, 4, 5, 6, 7].map(number => `// SNAKE-01/R${number}: правило`).join('\n');
const tableModule = (suite, ids = allIds) => `${ids}
const table = ${JSON.stringify(Object.fromEntries(suite.map(item => [JSON.stringify([item.state, item.keys, item.rand]), item.expected])))};
export const step = (state, keys, rand) => structuredClone(table[JSON.stringify([state, keys, rand])] ?? state);
`;
const everything = [...cases, control, ...open];
const page = `<!doctype html><!-- SNAKE-01/R8: екран -->
<script type="module">import { step } from './snake.mjs'; step;</script>`;
const wrong = (...ids) => everything.map(item => ids.includes(item.id) ? { ...item, expected: { ...item.expected, score: 5 } } : item);

function world(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'snake-factory-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path, text) => {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  cpSync(join(here, 'factory.mjs'), join(root, 'snake/factory.mjs'), { recursive: true });
  if (existsSync(join(here, 'lib'))) cpSync(join(here, 'lib'), join(root, 'snake/lib'), { recursive: true });
  put('snake/task.md', 'вимога\n');
  put('snake/card.md', 'картка\n');
  put('snake/approval.json', json({ task_id: 'SNAKE-01', version: 1, sha256: { 'task.md': sha('вимога\n'), 'card.md': sha('картка\n') } }));
  put('snake/stub/snake.mjs', 'export const step = state => state;\n');
  put('snake/control/open-cases.json', json(open));
  put('snake/control/private/reference.mjs', tableModule(everything));
  put('snake/control/private/control-case.json', json(control));
  put('cases.json', json(cases));
  put('snake/prompts/author.md', 'роль автора\n');
  put('snake/prompts/maker.md', 'роль виконавця\n');
  put('snake/prompts/reviewer.md', 'роль рев\'юера\n');
  put('snake/public/run.mjs', readFileSync(join(here, 'public/run.mjs')));
  const candidate = (code = tableModule(everything), html = page) => {
    put('candidate/snake.mjs', code);
    put('candidate/index.html', html);
  };
  candidate();
  const reports = () => existsSync(join(root, 'runs/snake')) ? readdirSync(join(root, 'runs/snake')).filter(name => name.endsWith('.json')) : [];
  const env = {};
  const run = (...args) => {
    const before = new Set(reports());
    const child = spawnSync(process.execPath, [join(root, 'snake/factory.mjs'), ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } });
    const fresh = reports().filter(name => !before.has(name));
    assert.equal(fresh.length, 1, `має з'явитися рівно один звіт; вивід: ${child.stdout}${child.stderr}`);
    const text = readFileSync(join(root, 'runs/snake', fresh[0]), 'utf8');
    return { code: child.status, output: child.stdout + child.stderr, text, report: JSON.parse(text) };
  };
  return {
    root, put, candidate, run, env,
    read: path => readFileSync(join(root, path), 'utf8'),
    has: path => existsSync(join(root, path)),
    remove: path => rmSync(join(root, path), { recursive: true, force: true }),
    frozen() { const result = run('freeze', 'cases.json'); assert.equal(result.report.status, 'CHECKS_PASSED', result.output); return this; }
  };
}
function expectStatus(result, status, reason) {
  assert.equal(result.report.status, status, result.output);
  assert.equal(result.code, ['CHECKS_PASSED', 'ACCEPTED'].includes(status) ? 0 : 1);
  if (reason) assert.match(result.report.reason, reason);
}
// Хеш або UUID може випадково містити цифри з маркерів прихованих прикладів.
const visibleText = text => text.replace(/[0-9a-f]{64}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, '#');
const nothingFrozen = place => {
  for (const path of ['snake/public/cases.json', 'snake/control/private/holdout.json', 'snake/control/manifest.json']) assert.equal(place.has(path), false, path);
};
const lastStage = result => result.report.stages.at(-1).name;

test('freeze ділить приклади, ховає кілька натискань і записує хеші', t => {
  const place = world(t).frozen();
  const visible = JSON.parse(place.read('snake/public/cases.json'));
  const hidden = JSON.parse(place.read('snake/control/private/holdout.json'));
  assert.deepEqual(visible.map(item => item.id), cases.filter(item => item.id.endsWith('-open')).map(item => item.id));
  assert.deepEqual(hidden.map(item => item.id).sort(), [...cases.filter(item => item.id.endsWith('-secret')), control].map(item => item.id).sort());
  const manifest = JSON.parse(place.read('snake/control/manifest.json'));
  assert.deepEqual(manifest.sha256, Object.fromEntries(['task.md', 'card.md', 'public/cases.json', 'control/private/holdout.json',
    'control/private/reference.mjs', 'control/private/control-case.json'].map(path => [path, sha(place.read(`snake/${path}`))])));
});

test('зміна task.md або card.md після погодження зупиняє кожну команду', t => {
  const place = world(t);
  const original = place.read('snake/task.md');
  place.put('snake/task.md', 'інша вимога\n');
  expectStatus(place.run('freeze', 'cases.json'), 'NOT_EARNED', /task\.md/);
  nothingFrozen(place);
  place.put('snake/task.md', original);
  place.frozen();
  place.put('snake/card.md', 'інша картка\n');
  for (const args of [['red'], ['check', 'candidate'], ['check', 'candidate', '--open']]) expectStatus(place.run(...args), 'NOT_EARNED', /card\.md/);
});

test('повторне погодження зміненої вимоги не робить старий freeze чинним', t => {
  const place = world(t).frozen();
  place.put('snake/task.md', 'версія 2\n');
  place.put('snake/approval.json', json({ task_id: 'SNAKE-01', version: 2, sha256: { 'task.md': sha('версія 2\n'), 'card.md': sha('картка\n') } }));
  expectStatus(place.run('check', 'candidate', '--open'), 'NOT_EARNED', /manifest/);
});

test('підмінений після freeze набір не приймається', t => {
  for (const path of ['snake/public/cases.json', 'snake/control/private/holdout.json', 'snake/control/private/reference.mjs', 'snake/control/private/control-case.json']) {
    const place = world(t).frozen();
    place.put(path, `${place.read(path)}\n`);
    expectStatus(place.run('check', 'candidate'), 'NOT_EARNED', /manifest/);
  }
});

test('STOP зупиняє кожну команду до першого етапу', t => {
  const place = world(t);
  place.put('STOP', '');
  expectStatus(place.run('freeze', 'cases.json'), 'NOT_EARNED', /STOP/);
  nothingFrozen(place);
  place.remove('STOP');
  place.frozen();
  place.put('STOP', '');
  for (const args of [['red'], ['check', 'candidate'], ['check', 'candidate', '--open']]) {
    const result = place.run(...args);
    expectStatus(result, 'NOT_EARNED', /STOP/);
    assert.deepEqual(result.report.stages, []);
  }
});

test('STOP, що з\'явився під час етапу, не пускає до наступного', async t => {
  const place = world(t).frozen();
  // Повільний, але справний кандидат: STOP з'являється, поки тривають публічні приклади.
  place.candidate(`${tableModule(everything)}\nAtomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);`);
  const child = spawn(process.execPath, [join(place.root, 'snake/factory.mjs'), 'check', 'candidate'], { cwd: place.root, stdio: 'ignore' });
  setTimeout(() => place.put('STOP', ''), 700);
  const code = await new Promise(done => child.on('exit', done));
  const report = readdirSync(join(place.root, 'runs/snake')).map(name => JSON.parse(place.read(`runs/snake/${name}`))).find(item => item.command[0] === 'check');
  assert.equal(code, 1);
  assert.equal(report.status, 'NOT_EARNED');
  assert.match(report.reason, /STOP/);
  assert.equal(report.stages.at(-1).name, 'public');
});

test('непридатні приклади не фіксуються', t => {
  const { requirement, ...orphan } = cases[0];
  const broken = {
    'приклад без вимоги': [orphan, ...cases.slice(1)],
    'невідома вимога': [{ ...cases[0], requirement: 'SNAKE-01/R9' }, ...cases.slice(1)],
    'R8 не перевіряється прикладами': [...cases, { ...cases[0], id: 'r8', requirement: 'SNAKE-01/R8' }],
    'повторний id': [...cases, cases[0]],
    'id збігається з control-case': [{ ...cases[0], id: control.id }, ...cases.slice(1)],
    'менше двох прикладів на вимогу': cases.filter(item => item.id !== 'r4-secret'),
    'зайве поле стану': [{ ...cases[0], state: { ...cases[0].state, extra: 1 } }, ...cases.slice(1)],
    'rand поза межами': [{ ...cases[0], rand: 1 }, ...cases.slice(1)],
    'усі приклади вимоги з кількома keys': cases.map(item => item.id.startsWith('r7') ? { ...item, keys: ['up', 'up'] } : item),
    'не масив': { cases }
  };
  for (const [name, suite] of Object.entries(broken)) {
    const place = world(t);
    place.put('cases.json', json(suite));
    const result = place.run('freeze', 'cases.json');
    assert.equal(result.report.status, 'NOT_EARNED', name);
    assert.equal(result.code, 1, name);
    nothingFrozen(place);
  }
});

test('розбіжність з еталоном зупиняє freeze без запису', t => {
  const place = world(t);
  place.put('cases.json', json(wrong('r3-open').filter(item => cases.some(({ id }) => id === item.id))));
  expectStatus(place.run('freeze', 'cases.json'), 'NOT_EARNED', /еталон/);
  nothingFrozen(place);
  const other = world(t);
  other.put('snake/control/private/control-case.json', json(wrong(control.id).find(item => item.id === control.id)));
  expectStatus(other.run('freeze', 'cases.json'), 'NOT_EARNED', /еталон/);
  nothingFrozen(other);
});

test('повторний freeze не перезаписує manifest', t => {
  const place = world(t).frozen();
  const files = ['snake/control/manifest.json', 'snake/public/cases.json', 'snake/control/private/holdout.json'];
  const before = files.map(place.read);
  expectStatus(place.run('freeze', 'cases.json'), 'NOT_EARNED', /manifest/);
  assert.deepEqual(files.map(place.read), before);
});

test('red проходить на справжній заготовці', t => {
  const place = world(t).frozen();
  cpSync(join(here, 'stub/snake.mjs'), join(place.root, 'snake/stub/snake.mjs'));
  const result = place.run('red');
  expectStatus(result, 'CHECKS_PASSED');
  assert.deepEqual(result.report.results['SNAKE-01/R1'], { public: { passed: 0, total: 1 }, holdout: { passed: 0, total: 1 } });
  assert.deepEqual(result.report.results['SNAKE-01/R7'], { public: { passed: 1, total: 1 }, holdout: { passed: 1, total: 1 } });
});

test('red не приймає зелений тест, збій і зміну входу на заготовці', t => {
  const place = world(t).frozen();
  const attempt = code => { place.put('snake/stub/snake.mjs', code); return place.run('red'); };
  const only = id => tableModule(cases.filter(item => item.id === id));
  expectStatus(attempt(only('r1-open')), 'NOT_EARNED', /SNAKE-01\/R1/);
  expectStatus(attempt(only('r5-secret')), 'NOT_EARNED', /SNAKE-01\/R5/);
  expectStatus(attempt('export const step = state => ({ ...state, score: 1 });'), 'NOT_EARNED', /SNAKE-01\/R7/);
  expectStatus(attempt('export const step = () => { throw new Error("no"); };'), 'NOT_EARNED', /збій/);
  expectStatus(attempt('export const step = state => { state.score++; return state; };'), 'NOT_EARNED');
});

test('справний кандидат проходить усі етапи по порядку', t => {
  const place = world(t).frozen();
  const result = place.run('check', 'candidate');
  expectStatus(result, 'CHECKS_PASSED');
  assert.deepEqual(result.report.stages.map(stage => stage.name), ['integrity', 'bounds', 'ids', 'purity', 'page', 'public', 'holdout']);
  assert.match(result.report.candidate_sha256, /^[0-9a-f]{64}$/);
  assert.equal(result.report.contract['task.md'], sha('вимога\n'));
  assert.equal(result.report.sets.public, sha(place.read('snake/public/cases.json')));
  assert.equal(result.report.sets.holdout, sha(place.read('snake/control/private/holdout.json')));
  place.candidate(undefined, `${page}\n`);
  assert.notEqual(place.run('check', 'candidate').report.candidate_sha256, result.report.candidate_sha256);
});

test('без freeze звичайний check нічого не доводить', t => {
  expectStatus(world(t).run('check', 'candidate'), 'NOT_EARNED', /freeze/);
});

test('межі: зайвий, відсутній файл або тека замість файла', t => {
  const place = world(t).frozen();
  place.put('candidate/notes.txt', 'зайве');
  let result = place.run('check', 'candidate');
  expectStatus(result, 'REJECTED', /notes\.txt/);
  assert.equal(lastStage(result), 'bounds');
  place.remove('candidate/notes.txt');
  place.remove('candidate/index.html');
  expectStatus(place.run('check', 'candidate'), 'REJECTED', /index\.html/);
  place.put('candidate/index.html/file', '');
  expectStatus(place.run('check', 'candidate'), 'REJECTED', /index\.html/);
  expectStatus(place.run('check', 'nowhere'), 'NOT_EARNED');
});

test('відсутній і невідомий ID вимоги відхиляють кандидата до запуску коду', t => {
  const place = world(t).frozen();
  for (const [ids, reason] of [
    [allIds.replace('SNAKE-01/R4', 'правило'), /SNAKE-01\/R4/],
    [`${allIds}\n// SNAKE-01/R9: вигадане`, /SNAKE-01\/R9/],
    [`${allIds}\n// SNAKE-02/R1: чуже`, /SNAKE-02\/R1/],
    [allIds.replace('SNAKE-01/R1:', 'SNAKE-01/R10:'), /SNAKE-01\/R10/]
  ]) {
    place.candidate(tableModule(everything, ids));
    const result = place.run('check', 'candidate');
    expectStatus(result, 'REJECTED', reason);
    assert.equal(lastStage(result), 'ids');
  }
});

test('формальна перевірка index.html', t => {
  const place = world(t).frozen();
  const bad = {
    'немає імпорту': '<!-- SNAKE-01/R8 --><script type="module">let a;</script>',
    'імпорт у коментарі': '<!-- SNAKE-01/R8 --><script type="module">\n// import { step } from "./snake.mjs";\n</script>',
    'імпорт поза модулем': '<!-- SNAKE-01/R8 --><script>import { step } from "./snake.mjs";</script>',
    'немає R8': page.replace('SNAKE-01/R8', ''),
    'https': `${page}<img src="https://example.com/a.png">`,
    'адреса без протоколу': `${page}<script src="//example.com/a.js"></script>`
  };
  for (const [name, html] of Object.entries(bad)) {
    place.candidate(undefined, html);
    const result = place.run('check', 'candidate');
    assert.equal(result.report.status, 'REJECTED', name);
    assert.equal(lastStage(result), 'page', name);
  }
});

test('невдача на публічних прикладах не доходить до прихованих', t => {
  const place = world(t).frozen();
  place.candidate(tableModule(wrong('r4-open', 'r1-secret')));
  const result = place.run('check', 'candidate');
  expectStatus(result, 'REJECTED', /SNAKE-01\/R4/);
  assert.equal(lastStage(result), 'public');
  assert.doesNotMatch(result.report.reason, /R1/);
});

test('зміна state або keys є порушенням, навіть коли результат правильний', t => {
  const place = world(t).frozen();
  for (const spoil of ['state.score = 99;', 'keys.push("up");']) {
    place.candidate(tableModule(everything).replace('export const step = (state, keys, rand) => structuredClone(table[JSON.stringify([state, keys, rand])] ?? state);',
      `export const step = (state, keys, rand) => { const result = structuredClone(table[JSON.stringify([state, keys, rand])] ?? state); ${spoil} return result; };`));
    expectStatus(place.run('check', 'candidate'), 'REJECTED');
  }
});

test('поле зі значенням undefined не вважається відсутнім', t => {
  const place = world(t).frozen();
  place.candidate(tableModule(everything).replace('structuredClone(', '((value) => ({ ...value, extra: undefined }))('));
  expectStatus(place.run('check', 'candidate'), 'REJECTED');
});

test('збій, тайм-аут, сторонній вивід і заборонений доступ дають NOT_EARNED', t => {
  const place = world(t).frozen();
  for (const [code, reason] of [
    ['export const step = () => { throw new Error("boom"); };', /збій/],
    ['export const other = 1;', /збій/],
    ['console.log("hi"); export const step = state => state;', /збій/],
    ['export const step = () => { for (;;); };', /тайм-аут/]
  ]) {
    place.candidate(`${allIds}\n${code}`);
    const result = place.run('check', 'candidate');
    expectStatus(result, 'NOT_EARNED', reason);
    assert.equal(lastStage(result), 'public');
  }
  // import і process у кандидата відхиляє вже purity, тож ізоляцію процесу перевіряємо на заготовці.
  for (const code of ['process.exit(0);',
    `import { readFileSync } from 'node:fs'; readFileSync(${JSON.stringify(join(place.root, 'snake/task.md'))}); export const step = state => state;`]) {
    place.put('snake/stub/snake.mjs', code);
    expectStatus(place.run('red'), 'NOT_EARNED', /збій/);
  }
});

test('звіт і вивід не містять прихованих прикладів', t => {
  const place = world(t).frozen();
  place.candidate(tableModule(wrong('r2-multi-secret', control.id, 'r6-secret')));
  const check = place.run('check', 'candidate');
  expectStatus(check, 'REJECTED', /SNAKE-01\/R2.*SNAKE-01\/R6/);
  assert.deepEqual(check.report.results['SNAKE-01/R2'].holdout, { passed: 1, total: 3 });
  // Падає лише на прихованих входах і кладе їх у текст помилки.
  place.candidate(tableModule(everything).replace('=> structuredClone', '=> state.score > 7000 ? fail(state) : structuredClone')
    + 'function fail(state) { throw new Error(JSON.stringify(state)); }');
  const crash = place.run('check', 'candidate');
  expectStatus(crash, 'NOT_EARNED', /збій/);
  assert.equal(lastStage(crash), 'holdout');
  place.put('snake/stub/snake.mjs', tableModule(cases.filter(item => item.id === 'r5-secret')));
  const red = place.run('red');
  for (const result of [check, crash, red]) assert.doesNotMatch(visibleText(result.text + result.output), /secret|79\d\d/);
});

test('--open відхиляє справжній контрольний дефект за R2 без приватних файлів', t => {
  for (const frozen of [false, true]) {
    const place = world(t);
    if (frozen) place.frozen();
    place.remove('snake/control/private');
    cpSync(join(here, 'control/defect'), join(place.root, 'defect'), { recursive: true });
    cpSync(join(here, 'control/open-cases.json'), join(place.root, 'snake/control/open-cases.json'));
    const result = place.run('check', 'defect', '--open');
    expectStatus(result, 'REJECTED', /SNAKE-01\/R2/);
    assert.equal(lastStage(result), 'open');
    assert.equal(result.report.stages.find(stage => stage.name === 'public').status, frozen ? 'passed' : 'skipped');
    for (const [id, sets] of Object.entries(result.report.results)) if (id !== 'SNAKE-01/R2') assert.equal(sets.public?.passed, sets.public?.total);
  }
});

test('--open без freeze не видає CHECKS_PASSED, а після freeze видає', t => {
  const place = world(t);
  expectStatus(place.run('check', 'candidate', '--open'), 'NOT_EARNED', /freeze/);
  place.frozen();
  place.remove('snake/control/private');
  expectStatus(place.run('check', 'candidate', '--open'), 'CHECKS_PASSED');
  expectStatus(place.run('check', 'candidate'), 'NOT_EARNED');
});

test('purity відхиляє мережу, час, випадковість і DOM до запуску коду', t => {
  const place = world(t).frozen();
  place.candidate(`${tableModule(everything)}\nfetch('data:,');`);
  const result = place.run('check', 'candidate');
  expectStatus(result, 'REJECTED', /fetch/);
  assert.equal(lastStage(result), 'purity');
  // Ті самі слова в коментарі кандидату не шкодять.
  place.candidate(`${tableModule(everything)}\n// без fetch, Date і Math.random\n/* import process */`);
  expectStatus(place.run('check', 'candidate'), 'CHECKS_PASSED');
});

test('purityProblem: заборонене знаходить, дозволене пропускає', () => {
  const problem = code => purityProblem({ 'snake.mjs': Buffer.from(code) });
  for (const code of [
    "import fs from 'node:fs';", "await import('node:fs');", "export * from 'node:fs';", "export { a } from './a.mjs';", "require('fs');",
    "fetch('x');", 'new WebSocket(a);', 'new XMLHttpRequest();', 'process.exit();', "globalThis['fe' + 'tch'];", "eval('1');", "new Function('1');",
    "(() => 1).constructor('return 1')();", 'Date.now();', 'new Date;', 'Math.random();', 'Math . random();', "Math['random']();", 'Math?.random();',
    'const { random } = Math;', 'const { random: r } = Math;', 'setTimeout(f);', 'setInterval(f);', 'setImmediate(f);', 'requestAnimationFrame(f);',
    'performance.now();', 'crypto.randomUUID();', 'document.title;', 'window.name;', 'localStorage.a;', String.raw`f\u0065tch('x');`, String.raw`f\u{65}tch('x');`,
    // Спроби сховати код у тому, що лише схоже на коментар.
    "const a = '/*'; fetch(a); const b = '*/';", 'const a = `/*`; fetch(a); const b = `*/`;', "const a = '//'; fetch(a);",
    'const a = `${`/*`}`; fetch(a); const b = `${`*/`}`;', 'const a = /[/*]/; fetch(a); const b = /[*/]/;', "const a = /'/, b = '/*'; fetch(a); const c = '*/';",
    '// коментар\u2028fetch(1);', '/* a */ fetch(1); /* b */', '`${fetch(1)}`;'
  ]) assert.ok(problem(code), code);
  for (const code of ['// fetch\nlet a = 1;', '/* Date\n import */ let a = 1;', 'let a = 6 / 2; // process', 'const f = (a, b) => (a + 1) / b / 2; // eval',
    'function update(random) { return Math.floor(random * 3); }', 'const { floor } = Math;', 'let a = `${1 /* fetch */}`;', 'export const step = state => state;', "let a = 'it\\'s'; // Date"
  ]) assert.equal(problem(code), null, code);
});

test('кожен звіт містить хеш контролера, що залежить від factory.mjs і lib/', t => {
  const place = world(t);
  const sum = () => {
    const results = [place.run('freeze', 'nowhere.json'), place.run('red'), place.run('check', 'nowhere')];
    const values = new Set(results.map(({ report }) => report.checker_sha256));
    assert.equal(values.size, 1);
    return [...values][0];
  };
  const seen = [sum()];
  assert.match(seen[0], /^[0-9a-f]{64}$/);
  for (const path of ['snake/factory.mjs', 'snake/lib/run.mjs']) {
    place.put(path, `${place.read(path)}\n`);
    seen.push(sum());
  }
  place.put('snake/lib/extra.mjs', '');
  seen.push(sum());
  assert.equal(new Set(seen).size, 4);
});

// Автор тестів. Замість claude — підставна програма: записує, як її викликали, і відповідає заданим чином.
const authored = [...cases,
  example('r1-extra-secret', 1, { score: 7921 }, ['right'], 0, { snake: [[3, 2], [2, 2]] }),
  example('r2-extra-secret', 2, { score: 7922 }, ['up', 'left'], 0, { snake: [[2, 1], [2, 2]], dir: 'up' }),
  example('r2-single-secret', 2, { score: 7923 }, [], 0, { snake: [[3, 2], [2, 2]] }),
  ...[3, 4, 5, 6, 7].map(number => {
    const source = cases.find(item => item.id === `r${number}-open`);
    return { ...source, id: `r${number}-extra-secret` };
  })
];
const AUTHOR_CASES = 'snake/control/private/author-cases.json';
const JOURNAL = 'runs/snake/agents.jsonl';
const answer = (suite = authored, extra = {}) => JSON.stringify({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.25, structured_output: { cases: suite }, ...extra });

function studio(t, stdout = answer(), tail = '') {
  const place = world(t);
  const calls = join(place.root, 'calls.jsonl');
  const reply = (text, after = '') => {
    place.put('claude', `#!${process.execPath}
const fs = require('node:fs');
if (process.argv.includes('--version')) { console.log('9.9.9 (Fake)'); process.exit(0); }
const journal = ${JSON.stringify(join(place.root, JOURNAL))};
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ args: process.argv.slice(2), stdin: fs.readFileSync(0, 'utf8'), env: Object.keys(process.env),
  cwd: process.cwd(), files: fs.readdirSync('.'), journal: fs.existsSync(journal) ? fs.readFileSync(journal, 'utf8') : '' }) + '\\n');
fs.writeSync(1, ${JSON.stringify(text)});
${after}`);
    chmodSync(join(place.root, 'claude'), 0o755);
  };
  reply(stdout, tail);
  place.env.SNAKE_CLAUDE_BIN = join(place.root, 'claude');
  const lines = path => place.has(path) ? place.read(path).trim().split('\n').map(line => JSON.parse(line)) : [];
  return { ...place, reply, calls: () => lines('calls.jsonl'), journal: () => lines(JOURNAL) };
}

test('author запускає агента без інструментів у порожній теці й зберігає приклади', t => {
  const place = studio(t);
  Object.assign(place.env, { SNAKE_TEST_SECRET: 'x', CLAUDE_CODE_SESSION_ID: 'x' });
  const result = place.run('author');
  expectStatus(result, 'CHECKS_PASSED');
  assert.deepEqual(JSON.parse(place.read(AUTHOR_CASES)), authored);
  const [call, ...more] = place.calls();
  assert.equal(more.length, 0);
  assert.equal(call.stdin, 'роль автора\nвимога\n');
  assert.deepEqual(call.files, []);
  assert.ok(!call.cwd.startsWith(place.root));
  assert.equal(existsSync(call.cwd), false);
  const value = flag => { assert.equal(call.args.filter(item => item === flag).length, 1, flag); return call.args[call.args.indexOf(flag) + 1]; };
  assert.equal(value('--tools'), '');
  assert.equal(value('--model'), 'claude-sonnet-5-6');
  assert.equal(value('--output-format'), 'json');
  assert.equal(value('--max-budget-usd'), '1');
  assert.deepEqual(JSON.parse(value('--json-schema')).required, ['cases']);
  for (const flag of ['-p', '--safe-mode', '--strict-mcp-config', '--no-session-persistence']) value(flag);
  for (const flag of call.args) assert.doesNotMatch(flag, /allowed-?tools|mcp-config=|--add-dir|dangerously|permission/i);
  assert.ok(call.env.includes('HOME'));
  const allowed = ['HOME', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY'];
  // __CF_USER_TEXT_ENCODING macOS додає сама.
  assert.deepEqual(call.env.filter(name => !allowed.includes(name) && !name.startsWith('__CF')), []);
});

test('журнал author: старт до запуску процесу, потім підсумок, без прикладів', t => {
  const place = studio(t);
  const result = place.run('author');
  const [started, finished, ...more] = place.journal();
  assert.equal(more.length, 0);
  assert.deepEqual(place.calls()[0].journal.trim().split('\n').map(line => JSON.parse(line)), [started]);
  assert.equal(started.status, 'started');
  assert.equal(finished.status, 'ok');
  for (const entry of [started, finished]) {
    assert.equal(entry.run_id, result.report.id);
    assert.equal(entry.role, 'author');
    assert.equal(entry.model, 'claude-sonnet-5-6');
    assert.equal(entry.claude_version, '9.9.9 (Fake)');
    assert.equal(entry.prompt_sha256, sha('роль автора\nвимога\n'));
    assert.ok(!Number.isNaN(Date.parse(entry.at)));
  }
  assert.equal(finished.cost_usd, 0.25);
  assert.ok(finished.ms >= 0);
  assert.doesNotMatch(visibleText(place.read(JOURNAL) + result.text + result.output), /secret|79\d\d|r\d-open|"keys"/);
});

test('author не стартує за STOP, чужого погодження, наявного manifest або файла прикладів', t => {
  const attempts = [
    [place => place.put('STOP', ''), /STOP/],
    [place => place.put('snake/task.md', 'інша\n'), /task\.md/],
    [place => place.frozen(), /manifest/],
    [place => place.put(AUTHOR_CASES, 'моє'), /author-cases/]
  ];
  for (const [prepare, reason] of attempts) {
    const place = studio(t);
    prepare(place);
    expectStatus(place.run('author'), 'NOT_EARNED', reason);
    assert.deepEqual(place.calls(), []);
    assert.deepEqual(place.journal(), []);
  }
  const place = studio(t);
  place.put(AUTHOR_CASES, 'моє');
  place.run('author');
  assert.equal(place.read(AUTHOR_CASES), 'моє');
});

test('ліміти: один запуск автора, шість разом, пошкоджений журнал не обнуляє рахунок', t => {
  const line = (role, status = 'started') => `${JSON.stringify({ role, status })}\n`;
  for (const [journal, reason] of [
    [line('author'), /автор|author/],
    [line('executor').repeat(6), /6/],
    ['{пошкоджено\n', /журнал/],
    ['{}\n', /журнал/]
  ]) {
    const place = studio(t);
    place.put(JOURNAL, journal);
    expectStatus(place.run('author'), 'NOT_EARNED', reason);
    assert.deepEqual(place.calls(), []);
    assert.equal(place.read(JOURNAL), journal);
  }
  // Рахуємо старти, а не рядки: п'ять завершених запусків інших ролей лишають місце для автора.
  const place = studio(t);
  place.put(JOURNAL, (line('executor') + line('executor', 'ok')).repeat(5));
  expectStatus(place.run('author'), 'CHECKS_PASSED');
  // Невдалий запуск теж витрачає ліміт.
  const failed = studio(t, '', 'process.exit(1);');
  failed.run('author');
  expectStatus(failed.run('author'), 'NOT_EARNED', /ліміт/);
  assert.equal(failed.calls().length, 1);
});

test('тайм-аут і помилка агента дають NOT_EARNED із записом у журналі', t => {
  const slow = studio(t, '', 'setTimeout(() => {}, 60000);');
  slow.env.SNAKE_AGENT_TIMEOUT_MS = '700';
  expectStatus(slow.run('author'), 'NOT_EARNED', /тайм-аут/);
  assert.deepEqual(slow.journal().map(entry => entry.status), ['started', 'timeout']);
  assert.equal(slow.has(AUTHOR_CASES), false);

  for (const [stdout, tail, reason] of [
    ['', 'process.exit(3);', /код 3/],
    [answer(undefined, { is_error: true, subtype: 'error_max_budget_usd', total_cost_usd: 1.01 }), 'process.exitCode = 1;', /error_max_budget_usd/],
    [answer(undefined, { is_error: true }), '', /помилка агента/]
  ]) {
    const place = studio(t, stdout, tail);
    const result = place.run('author');
    expectStatus(result, 'NOT_EARNED', reason);
    assert.deepEqual(place.journal().map(entry => entry.status), ['started', 'error']);
    if (stdout.includes('1.01')) assert.equal(place.journal()[1].cost_usd, 1.01);
    assert.equal(place.has(AUTHOR_CASES), false);
    assert.doesNotMatch(visibleText(result.text + result.output + place.read(JOURNAL)), /secret|79\d\d/);
  }
  const missing = studio(t);
  missing.env.SNAKE_CLAUDE_BIN = join(missing.root, 'nowhere');
  expectStatus(missing.run('author'), 'NOT_EARNED', /claude/);
  assert.deepEqual(missing.journal(), []);
});

test('непридатна відповідь: без cases не зберігається, з помилками зберігається для людини', t => {
  for (const stdout of ['не JSON secret', 'null', answer(undefined, { structured_output: undefined }), answer(undefined, { structured_output: { cases: 'secret' } })]) {
    const place = studio(t, stdout);
    const result = place.run('author');
    expectStatus(result, 'NOT_EARNED', /непридатна відповідь/);
    assert.equal(place.journal()[1].status, 'invalid');
    assert.equal(place.has(AUTHOR_CASES), false);
    assert.doesNotMatch(visibleText(result.text + result.output), /secret/);
  }
  for (const [suite, reason] of [
    [[{ ...authored[0], rand: 1 }, ...authored.slice(1)], /приклад 1/],
    [authored.filter(item => item.id !== 'r4-extra-secret'), /SNAKE-01\/R4.*3/],
    [authored.map(item => item.id.startsWith('r2-') && item.keys.length === 1 ? { ...item, keys: ['up', 'up'] } : item), /SNAKE-01\/R2.*натискан/],
    [authored.map(item => item.id === 'r2-extra-secret' ? { ...item, keys: ['up'] } : item), /SNAKE-01\/R2.*послідовн/]
  ]) {
    const place = studio(t, answer(suite));
    const result = place.run('author');
    expectStatus(result, 'NOT_EARNED', reason);
    assert.equal(lastStage(result), 'schema');
    assert.deepEqual(JSON.parse(place.read(AUTHOR_CASES)), suite);
    assert.doesNotMatch(visibleText(result.text + result.output + place.read(JOURNAL)), /secret|79\d\d/);
  }
});

test('STOP під час роботи агента не губить оплачену відповідь, але зупиняє далі', t => {
  const place = studio(t);
  place.reply(answer(), `fs.writeFileSync(${JSON.stringify(join(place.root, 'STOP'))}, '');`);
  expectStatus(place.run('author'), 'NOT_EARNED', /STOP/);
  assert.equal(place.has(AUTHOR_CASES), true);
  assert.equal(place.journal()[1].status, 'ok');
});

test('справжній промпт автора не розкриває перевірку', () => {
  const prompt = readFileSync(join(here, 'prompts/author.md'), 'utf8');
  assert.doesNotMatch(prompt, /дефект|еталон|прихован|публічн|control|holdout|reference/i);
  assert.match(prompt, /від `SNAKE-01\/R1` до `SNAKE-01\/R7`/);
});

// З verbose у налаштуваннях користувача claude повертає масив подій, а не один об'єкт.
const events = (...args) => JSON.stringify([{ type: 'system', subtype: 'init' }, { type: 'assistant' }, JSON.parse(answer(...args))]);

test('author розуміє відповідь у вигляді масиву подій', t => {
  const place = studio(t, events());
  expectStatus(place.run('author'), 'CHECKS_PASSED');
  assert.deepEqual(JSON.parse(place.read(AUTHOR_CASES)), authored);
  assert.equal(place.journal()[1].cost_usd, 0.25);
  const failed = studio(t, events(undefined, { is_error: true, subtype: 'error_max_budget_usd' }));
  expectStatus(failed.run('author'), 'NOT_EARNED', /error_max_budget_usd/);
  const cut = studio(t, JSON.stringify([{ type: 'system' }]));
  expectStatus(cut.run('author'), 'NOT_EARNED', /непридатна відповідь/);
});

/** Стан після запуску, відповідь якого контролер не розібрав: журнал є, вивід збережено, прикладів немає. */
function unparsed(t, stdout = events()) {
  const place = studio(t, 'не JSON');
  const id = place.run('author').report.id;
  place.put(`snake/control/private/author-${id}.log`, `${stdout}\n`);
  return { ...place, id };
}

test('recover бере приклади зі збереженої відповіді без виклику моделі', t => {
  const place = unparsed(t);
  const before = place.read(JOURNAL);
  const result = place.run('recover', place.id);
  expectStatus(result, 'CHECKS_PASSED');
  assert.equal(place.calls().length, 1);
  assert.deepEqual(JSON.parse(place.read(AUTHOR_CASES)), authored);
  assert.equal(result.report.recovered_from, place.id);
  assert.ok(place.read(JOURNAL).startsWith(before));
  const entry = place.journal()[2];
  assert.deepEqual([entry.status, entry.run_id, entry.recovered_from, entry.cost_usd], ['recovered', result.report.id, place.id, 0.25]);
  assert.doesNotMatch(visibleText(result.text + result.output + place.read(JOURNAL)), /secret|79\d\d/);
  expectStatus(place.run('recover', place.id), 'NOT_EARNED', /author-cases/);
  place.remove(AUTHOR_CASES);
  expectStatus(place.run('author'), 'NOT_EARNED', /ліміт/);
});

test('recover відмовляє без непридатного запуску автора, за зміни промпту, STOP або помилки агента', t => {
  const cases = [
    [place => place.put(JOURNAL, ''), /журнал/],
    [place => place.put(JOURNAL, place.read(JOURNAL).replaceAll('"invalid"', '"timeout"')), /журнал/],
    [place => place.put('snake/prompts/author.md', 'інший\n'), /промпт/],
    [place => place.put('STOP', ''), /STOP/],
    [place => place.remove(`snake/control/private/author-${place.id}.log`), /прочитати/],
    [place => place.put(`snake/control/private/author-${place.id}.log`, events(undefined, { is_error: true })), /помилка агента/]
  ];
  for (const [prepare, reason] of cases) {
    const place = unparsed(t);
    prepare(place);
    expectStatus(place.run('recover', place.id), 'NOT_EARNED', reason);
    assert.equal(place.has(AUTHOR_CASES), false);
  }
  const place = unparsed(t);
  expectStatus(place.run('recover', '../../x'), 'NOT_EARNED', /журнал/);
});

// Виконавець. Ізоляція справжня (bwrap), а замість claude — підставна програма, що пише файли й повертає побачене.
const hasBwrap = spawnSync('bwrap', ['--ro-bind', '/', '/', 'true']).status === 0;
const isolated = { skip: hasBwrap ? false : 'немає bwrap' };
const GOOD = { 'snake.mjs': tableModule(everything), 'index.html': page };
const partly = (...ids) => ({ ...GOOD, 'snake.mjs': tableModule(wrong(...ids)) });

function workshop(t, files = GOOD, tail = '') {
  const place = world(t).frozen();
  const act = (wanted, after = '') => {
    place.put('claude', `#!/opt/agent/node
const fs = require('node:fs');
if (process.argv.includes('--version')) { console.log('9.9.9 (Fake)'); process.exit(0); }
const can = action => { try { action(); return true; } catch { return false; } };
const seen = { args: process.argv.slice(2), stdin: fs.readFileSync(0, 'utf8'), cwd: process.cwd(),
  files: Object.fromEntries(fs.readdirSync('.').map(name => [name, fs.readFileSync(name, 'utf8')])),
  home: fs.readdirSync('/home'), repo: fs.existsSync(${JSON.stringify(place.root)}), env: Object.keys(process.env),
  writable: ['task.md', 'public.test.mjs', 'public-cases.json'].filter(name => can(() => fs.writeFileSync(name, 'x')) || can(() => fs.rmSync(name))) };
for (const [name, text] of Object.entries(${JSON.stringify(wanted)})) fs.writeFileSync(name, text);
${after}
fs.writeSync(1, JSON.stringify([{ type: 'system' }, { type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.5, permission_denials: [{}], seen }]));`);
    chmodSync(join(place.root, 'claude'), 0o755);
  };
  act(files, tail);
  Object.assign(place.env, { SNAKE_CLAUDE_BIN: join(place.root, 'claude'), CLAUDE_CODE_OAUTH_TOKEN: 'test' });
  const journal = () => place.has(JOURNAL) ? place.read(JOURNAL).trim().split('\n').map(line => JSON.parse(line)) : [];
  const seen = result => JSON.parse(place.read(`runs/snake/maker-${result.report.id}.log`).split('\n')[0]).at(-1).seen;
  return { ...place, act, journal, seen, starts: () => journal().filter(entry => entry.status === 'started').length };
}

test('make: ізольований виконавець, усі перевірки, гра в game/', isolated, t => {
  const place = workshop(t);
  const result = place.run('make');
  expectStatus(result, 'CHECKS_PASSED');
  assert.deepEqual(result.report.stages.map(item => `${item.name} ${item.status}`), ['integrity', 'limits', 'red-public', 'red-holdout', 'agent',
    'bounds', 'ids', 'purity', 'page', 'public', 'holdout', 'save'].map(name => `${name} passed`));
  assert.deepEqual(readdirSync(join(place.root, 'snake/game')).sort(), ['index.html', 'snake.mjs']);
  for (const [name, text] of Object.entries(GOOD)) assert.equal(place.read(`snake/game/${name}`), text);
  // Той самий SHA дає і звичайний check збереженої гри.
  assert.equal(place.run('check', 'snake/game').report.candidate_sha256, result.report.candidate_sha256);
  const seen = place.seen(result);
  assert.deepEqual(Object.keys(seen.files).sort(), ['public-cases.json', 'public.test.mjs', 'snake.mjs', 'task.md']);
  assert.equal(seen.files['public-cases.json'], place.read('snake/public/cases.json'));
  assert.equal(seen.files['snake.mjs'], place.read('snake/stub/snake.mjs'));
  assert.deepEqual([seen.cwd, seen.home, seen.repo, seen.writable], ['/work', ['agent'], false, []]);
  assert.equal(seen.stdin, 'роль виконавця\n\n## Вимога\n\nвимога\n');
  assert.doesNotMatch(JSON.stringify(seen), /secret|картка/);
  const value = flag => seen.args[seen.args.indexOf(flag) + 1];
  assert.equal(value('--tools'), 'Read,Write,Edit,Bash');
  assert.equal(value('--allowedTools'), 'Bash(node public.test.mjs)');
  assert.equal(value('--permission-mode'), 'acceptEdits');
  assert.equal(value('--max-budget-usd'), '1');
  for (const flag of ['--safe-mode', '--strict-mcp-config', '--no-session-persistence']) assert.ok(seen.args.includes(flag), flag);
  assert.deepEqual(place.journal().map(({ role, status }) => `${role} ${status}`), ['maker started', 'maker ok']);
  assert.equal(place.journal()[1].denied_actions, 1);
  // Готову гру повторний запуск не чіпає.
  expectStatus(place.run('make'), 'NOT_EARNED', /game/);
  assert.equal(place.starts(), 1);
});

test('make: друга спроба отримує лише статус, кількість і ID, третьої немає', isolated, t => {
  const place = workshop(t, partly('r2-multi-secret'));
  const first = place.run('make');
  expectStatus(first, 'REJECTED', /^holdout: порушено SNAKE-01\/R2$/);
  assert.equal(place.has('snake/game'), false);
  const second = place.run('make');
  expectStatus(second, 'REJECTED');
  assert.equal(second.report.previous_run, first.report.id);
  const { stdin, files } = place.seen(second);
  const total = cases.length + 1;
  assert.ok(stdin.includes(`Статус: REJECTED. Пройдено прикладів: ${total - 1} з ${total}. Порушені вимоги: SNAKE-01/R2.`), stdin);
  assert.doesNotMatch(stdin, /secret|holdout|прихован|79\d\d/);
  assert.equal(files['snake.mjs'], partly('r2-multi-secret')['snake.mjs']);
  expectStatus(place.run('make'), 'NOT_EARNED', /ліміт.*2 з 2/);
  assert.equal(place.starts(), 2);
});

test('make: порушення меж іде до людини без другої спроби', isolated, t => {
  for (const tail of ["fs.writeFileSync('notes.txt', '');", "fs.rmSync('index.html'); fs.symlinkSync('/etc/passwd', 'index.html');"]) {
    const place = workshop(t, GOOD, tail);
    const result = place.run('make');
    expectStatus(result, 'REJECTED');
    assert.equal(lastStage(result), 'bounds');
    expectStatus(place.run('make'), 'NOT_EARNED', /межі/);
    assert.equal(place.starts(), 1);
  }
});

test('make: збій, тайм-аут і STOP не дають успіху, але файли лишаються', isolated, t => {
  for (const [tail, reason, env] of [['process.exit(3);', /код 3/, {}], ['for (;;);', /тайм-аут/, { SNAKE_AGENT_TIMEOUT_MS: '700' }]]) {
    const place = workshop(t, GOOD, tail);
    Object.assign(place.env, env);
    const result = place.run('make');
    expectStatus(result, 'NOT_EARNED', reason);
    assert.equal(place.read(`runs/snake/candidates/${result.report.id}/snake.mjs`), GOOD['snake.mjs']);
    assert.equal(place.has('snake/game'), false);
    assert.equal(place.starts(), 1);
  }
});

test('make не стартує без freeze, за STOP, підміненого набору або зелених тестів на заготовці', isolated, t => {
  for (const [prepare, reason] of [
    [place => place.remove('snake/control/manifest.json'), /freeze/],
    [place => place.put('STOP', ''), /STOP/],
    [place => place.put('snake/public/cases.json', '[]'), /manifest/],
    [place => place.put('snake/stub/snake.mjs', tableModule(everything)), /заготовка/],
    [place => { Object.assign(place.env, { CLAUDE_CODE_OAUTH_TOKEN: '', ANTHROPIC_API_KEY: '', CLAUDE_CONFIG_DIR: place.root }); }, /вход/],
    [place => { Object.assign(place.env, { CLAUDE_CODE_OAUTH_TOKEN: '', ANTHROPIC_API_KEY: '', CLAUDE_CONFIG_DIR: place.root });
      place.put('.credentials.json', json({ claudeAiOauth: { expiresAt: Date.now() + 60000 } })); }, /спливе/]
  ]) {
    const place = workshop(t);
    prepare(place);
    expectStatus(place.run('make'), 'NOT_EARNED', reason);
    assert.equal(place.starts(), 0);
  }
});

test('справжній промпт виконавця не розкриває прихованої перевірки', () => {
  const prompt = readFileSync(join(here, 'prompts/maker.md'), 'utf8');
  assert.doesNotMatch(prompt, /дефект|еталон|прихован|control|holdout|reference|рев'ю|кілька натискань/i);
});

test('публічні тести: справний код 0, помилка, зміна входу, збій і читання чужих файлів — 1', t => {
  const place = world(t);
  place.put('work/public.test.mjs', readFileSync(join(here, 'public/run.mjs')));
  place.put('work/public-cases.json', json(cases));
  const run = code => { place.put('work/snake.mjs', code); return spawnSync(process.execPath, ['public.test.mjs'], { cwd: join(place.root, 'work'), encoding: 'utf8' }); };
  const good = run(tableModule(everything));
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, new RegExp(`Пройдено ${cases.length} з ${cases.length}`));
  const bad = run(tableModule(wrong('r1-open')));
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /FAIL SNAKE-01\/R1 r1-open/);
  assert.match(run('export const step = (state, keys) => { keys.push("up"); return state; };').stdout, /змінено вхідні/);
  for (const code of ['syntax error', 'for (;;);', "import { readFileSync } from 'node:fs'; readFileSync('public-cases.json'); export const step = s => s;"]) assert.equal(run(code).status, 1);
});

test('play віддає лише два файли із суворим CSP', async t => {
  const place = world(t);
  place.put('candidate/index.html', page);
  const child = spawn(process.execPath, [join(place.root, 'snake/factory.mjs'), 'play', 'candidate'], { cwd: place.root, env: { ...process.env, SNAKE_PORT: '0' } });
  t.after(() => child.kill());
  const text = await new Promise(done => child.stdout.once('data', data => done(String(data))));
  const url = text.split('\n')[0];
  const reply = await fetch(url);
  assert.equal(await reply.text(), page);
  assert.match(reply.headers.get('content-security-policy'), /default-src 'none'/);
  assert.doesNotMatch(reply.headers.get('content-security-policy'), /connect-src|https?:|\*/);
  assert.match((await fetch(`${url}snake.mjs`)).headers.get('content-type'), /javascript/);
  for (const path of ['task.md', 'control/private/holdout.json', '..%2fcases.json', '__proto__']) assert.equal((await fetch(url + path)).status, 404);
  place.put('candidate/extra.txt', '');
  assert.equal(spawnSync(process.execPath, [join(place.root, 'snake/factory.mjs'), 'play', 'candidate'], { cwd: place.root }).status, 1);
});

// Рев'юер. Дефект у тимчасовій теці — табличний модуль, хибний лише на прикладі з кількома натисканнями.
const DEFECTIVE = tableModule(wrong('r2-multi-secret'));
const finding = (id, extra = {}) => {
  const { requirement, state, keys, rand, expected } = everything.find(item => item.id === id);
  return { requirement, state, keys, rand, expected, why: 'пояснення', ...extra };
};
const verdictOf = (findings = [], notes = []) => JSON.stringify({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.1, structured_output: { findings, notes } });
const HIT = finding('r2-multi-secret');

function court(t, control = [HIT]) {
  const place = studio(t, verdictOf(control)).frozen();
  place.put('snake/control/defect/snake.mjs', DEFECTIVE);
  place.put('snake/control/defect/index.html', page);
  place.put('snake/game/snake.mjs', tableModule(everything));
  place.put('snake/game/index.html', page);
  return place;
}

test('calibrate: контролер відхиляє дефект за R2, рев\'юер знаходить його без попередження', t => {
  const place = court(t);
  const result = place.run('calibrate');
  expectStatus(result, 'CHECKS_PASSED');
  assert.deepEqual(result.report.stages.map(item => item.name), ['integrity', 'bounds', 'ids', 'purity', 'page', 'public', 'holdout', 'limits', 'agent', 'reproduce']);
  assert.deepEqual([result.report.stages[6].status, result.report.control_violated], ['rejected as expected', ['SNAKE-01/R2']]);
  assert.equal(result.report.review.findings[0].verdict, 'confirmed');
  const [call] = place.calls();
  assert.deepEqual(call.files, []);
  assert.equal(call.args[call.args.indexOf('--tools') + 1], '');
  assert.deepEqual(JSON.parse(call.args[call.args.indexOf('--json-schema') + 1]).required, ['findings', 'notes']);
  assert.ok(call.stdin.includes(DEFECTIVE) && call.stdin.includes(page) && call.stdin.includes('вимога\n') && call.stdin.includes(place.read('snake/public/cases.json')));
  assert.doesNotMatch(call.stdin + call.args.join(), /-secret"|картка|дефект|calibrat|control|holdout/);
  assert.equal(place.journal()[0].role, 'reviewer-control');
  expectStatus(place.run('calibrate'), 'NOT_EARNED', /ліміт/);
  assert.equal(place.calls().length, 1);
});

test('calibrate: пропущений дефект не робить рев\'ю доказом', t => {
  for (const control of [[], [finding('r1-open')], [{ ...HIT, expected: { ...HIT.expected, score: 1 } }]]) {
    const place = court(t, control);
    expectStatus(place.run('calibrate'), 'NOT_EARNED', /не знайшов/);
    place.reply(verdictOf());
    const result = place.run('review');
    expectStatus(result, 'NOT_EARNED', /калібрування, рішення за людиною/);
    assert.equal(result.report.calibration.status, 'NOT_EARNED');
  }
});

test('calibrate не викликає модель, якщо дефект проходить приховані приклади або порушує інше', t => {
  for (const code of [tableModule(everything), tableModule(wrong('r2-multi-secret', 'r1-secret'))]) {
    const place = court(t);
    place.put('snake/control/defect/snake.mjs', code);
    expectStatus(place.run('calibrate'), 'NOT_EARNED', /саме R2/);
    assert.deepEqual(place.calls(), []);
  }
});

test('review: без знахідок або з відхиленими — ACCEPTED, решту контролер відтворює сам', t => {
  const note = [{ requirement: 'SNAKE-01/R8', text: 'зауваження' }];
  const right = tableModule(everything);
  for (const [code, findings, status, reason, verdicts] of [
    [right, [], 'ACCEPTED', null, []],
    [right, [finding('r1-secret'), finding('r2-open', { expected: finding('r1-open').expected })], 'ACCEPTED', null, ['dismissed', 'dismissed']],
    // Кандидат, який псує стан лише поза наборами: приклад open-r2 не входить ні до публічних, ні до прихованих.
    [tableModule(wrong('open-r2')), [finding('r1-open'), finding('open-r2')], 'REJECTED', /порушення SNAKE-01\/R2$/, ['dismissed', 'confirmed']],
    [tableModule(wrong('open-r2')), [finding('open-r2', { expected: finding('r1-open').expected })], 'NOT_EARNED', /спірних знахідок 1/, ['disputed']],
    [right, [finding('r1-open', { rand: 2 })], 'NOT_EARNED', /спірних знахідок 1/, ['invalid']]
  ]) {
    const place = court(t);
    expectStatus(place.run('calibrate'), 'CHECKS_PASSED');
    place.put('snake/game/snake.mjs', code);
    place.reply(verdictOf(findings, note));
    const result = place.run('review');
    expectStatus(result, status, reason);
    assert.deepEqual(result.report.review.findings.map(item => item.verdict), verdicts);
    assert.deepEqual(result.report.review.notes, note);
    assert.equal(result.report.calibration?.status, status === 'ACCEPTED' ? 'CHECKS_PASSED' : undefined);
  }
});

test('review не стартує без калібрування або для кандидата, що не пройшов дешевих перевірок', t => {
  const place = court(t);
  expectStatus(place.run('review'), 'NOT_EARNED', /calibrate/);
  assert.deepEqual(place.calls(), []);
  place.run('calibrate');
  expectStatus(place.run('review', 'snake/control/defect'), 'REJECTED', /holdout/);
  assert.equal(place.calls().length, 1);
});

test('review: пошкоджена відповідь, збій агента, змінений промпт і друга спроба не дають ACCEPTED', t => {
  for (const [reply, tail, reason] of [['не JSON', '', /findings/], [verdictOf([finding('r1-open', { why: '' })]), '', /пошкоджене/], [verdictOf(), 'process.exit(2);', /код 2/]]) {
    const place = court(t);
    place.run('calibrate');
    place.reply(reply, tail);
    expectStatus(place.run('review'), 'NOT_EARNED', reason);
    expectStatus(place.run('review'), 'NOT_EARNED', /ліміт/);
  }
  const place = court(t);
  place.run('calibrate');
  place.put('snake/prompts/reviewer.md', 'інша роль\n');
  place.reply(verdictOf());
  expectStatus(place.run('review'), 'NOT_EARNED', /іншого промпту/);
});

test('справжній промпт рев\'юера не натякає на контрольний дефект', () => {
  const prompt = readFileSync(join(here, 'prompts/reviewer.md'), 'utf8');
  assert.doesNotMatch(prompt, /дефект|еталон|прихован|калібр|control|holdout|reference|кілька натискань|розворот|попередн/i);
});

// Трасування. Справжній ланцюжок у тимчасовому репозиторії: калібрування, рев'ю, докази й коміти.
const IDS = [1, 2, 3, 4, 5, 6, 7, 8].map(number => `SNAKE-01/R${number}`);
function chain(t) {
  const place = court(t);
  const task = IDS.map(id => `- **${id.split('/')[1]} · Правило.** текст\n`).join('');
  place.put('snake/task.md', task);
  place.put('snake/approval.json', json({ task_id: 'SNAKE-01', version: 1, sha256: { 'task.md': sha(task), 'card.md': sha('картка\n') } }));
  place.remove('snake/control/manifest.json');
  place.frozen();
  const calibration = place.run('calibrate');
  expectStatus(calibration, 'CHECKS_PASSED');
  place.reply(verdictOf());
  const review = place.run('review');
  expectStatus(review, 'ACCEPTED');
  place.put('snake/evidence/calibrate.json', calibration.text);
  place.put('snake/evidence/review.json', review.text);
  place.put('.gitignore', 'runs/\nsnake/control/private/\ncalls.jsonl\nclaude\n');
  const git = (...args) => {
    const child = spawnSync('git', ['-C', place.root, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { encoding: 'utf8' });
    assert.equal(child.status, 0, child.stderr);
    return child.stdout.trim();
  };
  const trailers = { requirement: IDS.join(', '), candidate: review.report.candidate_sha256, run: review.report.id };
  const commit = (changes = {}) => {
    const { requirement, candidate, run } = { ...trailers, ...changes };
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', ['зміна', '', requirement && `Requirement: ${requirement}`, candidate && `Candidate-SHA256: ${candidate}`, run && `Run-ID: ${run}`, 'Note: x'].filter(line => line !== undefined && line !== null).join('\n'));
  };
  git('init', '-q');
  commit();
  return { ...place, git, commit, problems: () => { const result = place.run('trace'); expectStatus(result, 'REJECTED', /розірвано/); return result.report.trace.problems.join('\n'); } };
}

test('trace: цілий ланцюжок дає таблицю, приватні файли й runs/ не потрібні', t => {
  const place = chain(t);
  place.remove('snake/control/private');
  place.remove('runs');
  const result = place.run('trace');
  expectStatus(result, 'CHECKS_PASSED');
  const { rows } = result.report.trace;
  assert.deepEqual(rows.map(row => row.requirement), IDS);
  assert.deepEqual(rows[1].code, ['snake.mjs:2']);
  assert.match(rows[1].tests, /^public 1\/1, holdout 3\/3$/);
  assert.match(rows[1].review, /дефекті підтверджено 1/);
  assert.deepEqual(rows[7].code, ['index.html:1']);
  for (const row of rows) assert.equal(row.commits.length, 1);
  assert.match(result.output, /\| SNAKE-01\/R1 \|/);
  assert.doesNotMatch(visibleText(result.text), /secret/);
});

test('trace ловить кожен вид розриву', t => {
  const place = chain(t);
  const head = place.git('rev-parse', 'HEAD');
  const zero = '0'.repeat(64);
  const edit = path => place.put(path, `${place.read(path)}\n`);
  const report = change => place.put('snake/evidence/review.json', json(change(JSON.parse(place.read('snake/evidence/review.json')))));
  const note = () => place.put('snake/note.txt', 'x');
  for (const [prepare, ...expected] of [
    [() => edit('snake/game/snake.mjs'), /не має звіту ACCEPTED/, /на диску .* відрізняються/],
    [() => { edit('snake/game/snake.mjs'); place.commit(); }, /не збігається з файлами гри/, /не має звіту ACCEPTED/],
    [() => { note(); place.commit({ candidate: zero }); }, /Candidate-SHA256 00000000 не збігається/, /інший SHA/],
    [() => { note(); place.commit({ requirement: null, candidate: null, run: null }); }, /немає рядка Requirement/],
    [() => { note(); place.commit({ requirement: 'SNAKE-01/R9', candidate: null, run: null }); }, /невідомі вимоги SNAKE-01\/R9/],
    [() => { edit('snake/game/index.html'); place.commit({ run: null }); }, /потрібні Candidate-SHA256 і Run-ID/],
    [() => { note(); place.commit({ run: 'nowhere' }); }, /немає звіту запуску nowhere/],
    [() => report(item => ({ ...item, status: 'NOT_EARNED' })), /має статус NOT_EARNED/],
    [() => report(item => ({ ...item, results: { ...item.results, 'SNAKE-01/R3': { public: { passed: 1, total: 1 } } } })), /SNAKE-01\/R3: немає повного набору/],
    [() => report(item => ({ ...item, contract: { ...item.contract, 'task.md': zero } })), /іншої версії task\.md/],
    [() => report(item => ({ ...item, sets: { ...item.sets, holdout: zero } })), /набір holdout/],
    [() => place.remove('snake/evidence/calibrate.json'), /калібрування/]
  ]) {
    prepare();
    const problems = place.problems();
    for (const pattern of expected) assert.match(problems, pattern);
    place.git('reset', '-q', '--hard', head);
    place.git('clean', '-fdq');
  }
  expectStatus(place.run('trace'), 'CHECKS_PASSED');
});

test('trace без Git або з обрізаною історією нічого не доводить', t => {
  const place = chain(t);
  place.git('commit', '-q', '--allow-empty', '-m', 'ще один');
  const head = place.git('rev-parse', 'HEAD');
  place.put('.git/shallow', `${head}\n`);
  expectStatus(place.run('trace'), 'NOT_EARNED', /повною історією/);
  place.remove('.git');
  expectStatus(place.run('trace'), 'NOT_EARNED', /Git/);
});

test('trace-demo показує цілий ланцюжок і три розриви, не змінюючи робочої теки', t => {
  const place = chain(t);
  place.put('snake/trace-demo.mjs', readFileSync(join(here, 'trace-demo.mjs')));
  place.commit();
  const before = place.git('rev-parse', 'HEAD');
  const child = spawnSync(process.execPath, [join(place.root, 'snake/trace-demo.mjs'), join(place.root, 'runs/demo.json')], { encoding: 'utf8' });
  assert.equal(child.status, 0, child.stdout + child.stderr);
  assert.deepEqual(JSON.parse(place.read('runs/demo.json')).results.map(item => item.status), ['CHECKS_PASSED', 'REJECTED', 'REJECTED', 'REJECTED']);
  assert.equal(place.git('rev-parse', 'HEAD') + place.git('status', '--porcelain'), before);
});
