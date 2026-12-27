import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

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
  const candidate = (code = tableModule(everything), html = page) => {
    put('candidate/snake.mjs', code);
    put('candidate/index.html', html);
  };
  candidate();
  const reports = () => existsSync(join(root, 'runs/snake')) ? readdirSync(join(root, 'runs/snake')) : [];
  const run = (...args) => {
    const before = new Set(reports());
    const child = spawnSync(process.execPath, [join(root, 'snake/factory.mjs'), ...args], { cwd: root, encoding: 'utf8' });
    const fresh = reports().filter(name => !before.has(name));
    assert.equal(fresh.length, 1, `має з'явитися рівно один звіт; вивід: ${child.stdout}${child.stderr}`);
    const text = readFileSync(join(root, 'runs/snake', fresh[0]), 'utf8');
    return { code: child.status, output: child.stdout + child.stderr, text, report: JSON.parse(text) };
  };
  return {
    root, put, candidate, run,
    read: path => readFileSync(join(root, path), 'utf8'),
    has: path => existsSync(join(root, path)),
    remove: path => rmSync(join(root, path), { recursive: true, force: true }),
    frozen() { const result = run('freeze', 'cases.json'); assert.equal(result.report.status, 'CHECKS_PASSED', result.output); return this; }
  };
}
function expectStatus(result, status, reason) {
  assert.equal(result.report.status, status, result.output);
  assert.equal(result.code, status === 'CHECKS_PASSED' ? 0 : 1);
  if (reason) assert.match(result.report.reason, reason);
}
const nothingFrozen = place => {
  for (const path of ['snake/public', 'snake/control/private/holdout.json', 'snake/control/manifest.json']) assert.equal(place.has(path), false, path);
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
  assert.deepEqual(result.report.stages.map(stage => stage.name), ['integrity', 'bounds', 'ids', 'page', 'public', 'holdout']);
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
    ['process.exit(0);', /збій/],
    ['console.log("hi"); export const step = state => state;', /збій/],
    [`import { readFileSync } from 'node:fs'; readFileSync(${JSON.stringify(join(place.root, 'snake/task.md'))}); export const step = state => state;`, /збій/],
    ['export const step = () => { for (;;); };', /тайм-аут/]
  ]) {
    place.candidate(`${allIds}\n${code}`);
    const result = place.run('check', 'candidate');
    expectStatus(result, 'NOT_EARNED', reason);
    assert.equal(lastStage(result), 'public');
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
  for (const result of [check, crash, red]) assert.doesNotMatch(result.text + result.output, /secret|79\d\d/);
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
