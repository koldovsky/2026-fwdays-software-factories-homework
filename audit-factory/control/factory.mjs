// Контролер фабрики: задача product owner → агент → перевірки → згода product owner → target/.
//   node factory.mjs build                             зібрати образ агента (Docker)
//   node factory.mjs approve                           власник погоджує правила й код
//   node factory.mjs run <holdout.json> [задача.txt]   увесь цикл; без файла задачу запитає
//                                                     (holdout-файла може не бути)
//   node factory.mjs rollback <id рану>                повернути стан перед тим раном
//   node factory.mjs check <holdout.json> <тексти.json>  ті самі перевірки для готових текстів, без агента
// Код виходу: 0 – прийнято чи відкочено, 1 – REJECTED, 2 – не запускалось, скасовано або збій.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Blocked, MODEL, build, openSandbox } from './agent.mjs';
import { buildPage, holdoutProblems, readRecords } from './checks.mjs';
import { chromeProblem } from './render.mjs';

const CONTROL = dirname(fileURLToPath(import.meta.url));
const ROOT = join(CONTROL, '..', '..');
const SOURCE = join(ROOT, 'audit-templates', 'index.html');
const TARGET = join(CONTROL, '..', 'target', 'index.html');
const STORE = join(CONTROL, '..', 'store');
const STOP = join(ROOT, 'STOP');
const APPROVAL = join(CONTROL, 'approval.json');
// Правила й код, що вирішує та обмежує агента. Змінився хоч один файл після погодження – ран не стартує.
const GUARDED = ['rules.md', 'gender.mjs', 'checks.mjs', 'render.mjs', 'check.mjs',
  'agent.mjs', 'proxy.mjs', 'probe.mjs', 'Dockerfile', 'factory.mjs'];
const EXIT = { ACCEPTED: 0, ROLLED_BACK: 0, REJECTED: 1 };
const RUNS_HEADER = `# Рани фабрики

| Ран (час UTC) | Дія | Вердикт | Причина | Змінено | SHA target: було → стало | Секунд | Вартість, $ (оцінка) |
| --- | --- | --- | --- | --- | --- | --- | --- |
`;
// Що означає вердикт простими словами. Сам код вердикту лишається поряд: за ним шукають докази.
const HEADLINES = {
  ACCEPTED: 'Готово, зміни внесено',
  REJECTED: 'Відхилено, нічого не змінено',
  CANCELLED: 'Скасовано, нічого не змінено',
  QUESTION: 'Агенту потрібне уточнення, нічого не змінено',
  BLOCKED: 'Фабрика не запустилась, нічого не змінено',
  STOPPED: 'Фабрику зупинено, нічого не змінено',
  ERROR: 'Не вдалося виконати, нічого не змінено',
  ROLLED_BACK: 'Повернуто попередній стан',
};
// Назви перевірок для людини. У run.json і checks.json лишаються короткі назви.
const CHECKS = {
  format: 'агент відповів не в тому форматі',
  keys: 'зайвий, пропущений чи переставлений запис',
  scope: 'змінено запис, який ви не підтверджували',
  missed: 'підтверджений запис не змінено',
  gender: 'лишилася форма з родом',
  impersonal: 'замість форми з родом немає безособової',
  placeholders: 'змінилися вставки в квадратних дужках',
  values: 'з’явилися справжні значення (латиниця чи цифри)',
  symbols: 'є недозволені символи',
  order: 'переставлено місцями старе й нове значення',
  negation: 'змінилася кількість «не», тобто зміст',
  holdout: 'зникло важливе слово',
  render: 'сторінка з новими текстами показується з помилкою',
};
const STOP_REASON = 'у корені репозиторію є файл STOP. Приберіть його, щоб продовжити';

const read = (path) => readFileSync(path, 'utf8');
const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const controlSha = (name) => sha256(read(join(CONTROL, name)));
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
// Вартість відома, лише коли модель назвала її за кожен виклик.
const add = (a, b) => (typeof a === 'number' && typeof b === 'number' ? a + b : null);

function approve() {
  const approved = new Date().toISOString().slice(0, 10);
  const entries = GUARDED.map((name) => [name, { approved, sha256: controlSha(name) }]);
  writeFileSync(APPROVAL, json(Object.fromEntries(entries)));
  console.log(`Погоджено: ${GUARDED.join(', ')}`);
}

// Правила й код мають бути ті самі, що погоджені. Повертає причину відмови або ''.
function unapproved() {
  const approval = existsSync(APPROVAL) ? JSON.parse(read(APPROVAL)) : {};
  const changed = GUARDED.filter((name) => approval[name]?.sha256 !== controlSha(name));
  return changed.length ? `власник ще не погодив зміни у файлах ${changed.join(', ')}. `
    + 'Команда:\nnode audit-factory/control/factory.mjs approve' : '';
}

let reader;
let lines;
// Ітератор рядків не губить відповіді, коли stdin подано наперед.
async function prompt(question) {
  if (!reader) {
    reader = createInterface({ input: process.stdin, terminal: false });
    lines = reader[Symbol.asyncIterator]();
  }
  process.stdout.write(question);
  const { value = '' } = await lines.next();
  return value.trim();
}

// Product owner обирає записи. Лише вибране стає дозволеним списком для агента й перевірки.
async function confirm(records, { keys, related }) {
  const texts = new Map(records.map(({ key, text }) => [key, text]));
  const options = [...keys, ...related];
  const list = (items) => items.map((key) => `  ${options.indexOf(key) + 1}. ${texts.get(key)}  (${key})`).join('\n');
  console.log(`\nАгент пропонує змінити:\n${list(keys)}`);
  if (related.length) console.log(`\nТа сама проблема є ще тут, але задача про ці записи не просить:\n${list(related)}`);
  const choices = related.length
    ? '«так» – лише запропоновані, «всі» – разом зі схожими, номери через пробіл, «н» – скасувати'
    : '«так», номери через пробіл або «н» – скасувати';

  for (let attempt = 0; attempt < 3; attempt++) {
    const reply = (await prompt(`\nМіняти? ${choices}: `)).toLowerCase();
    if (reply === '' || reply === 'н') return [];
    if (reply === 'так') return keys;
    if (reply === 'всі') return options;
    const picked = reply.split(/[\s,]+/).map((number) => options[Number(number) - 1]);
    if (picked.every(Boolean)) return [...new Set(picked)];
    console.log('Не зрозуміло.');
  }
  return [];
}

// Зміст код до кінця не перевіряє, тому тексти, що пройшли перевірки, ще затверджує product owner.
// Будь-яка відповідь, крім «так», нічого не міняє.
async function accept() {
  for (let attempt = 0; attempt < 3; attempt++) {
    const reply = (await prompt('\nПрийняти ці тексти? «так» або «н»: ')).toLowerCase();
    if (reply === 'так') return true;
    if (reply === 'н' || reply === '') return false;
    console.log('Не зрозуміло.');
  }
  return false;
}

// Агент повертає {"ключ": "новий текст"}. Чого немає, лишається як у target/;
// зайвий ключ доходить до перевірки й стає відмовою.
function merge(records, texts) {
  if (!texts || typeof texts !== 'object' || Array.isArray(texts)) return texts;
  const known = new Set(records.map(({ key }) => key));
  return [
    ...records.map(({ key, text }) => ({ key, text: Object.hasOwn(texts, key) ? texts[key] : text })),
    ...Object.keys(texts).filter((key) => !known.has(key)).map((key) => ({ key, text: texts[key] })),
  ];
}

// Записи, тексти яких різняться.
function diff(from, to) {
  const before = new Map(from.map(({ key, text }) => [key, text]));
  return to.filter(({ key, text }) => before.get(key) !== text)
    .map(({ key, text }) => ({ key, before: before.get(key) ?? '—', after: text }));
}

// Пише через тимчасовий файл, щоб target/ не лишився записаним наполовину.
function replaceTarget(page) {
  writeFileSync(`${TARGET}.tmp`, page);
  renameSync(`${TARGET}.tmp`, TARGET);
}

// Кожен run і rollback лишає в store свою теку й рядок у RUNS.md, навіть коли все впало чи перервано.
async function inRun(action, work) {
  const started = new Date();
  const id = `${started.toISOString().replace(/[-:]|\.\d+/g, '')}-${randomBytes(2).toString('hex')}`;
  const dir = join(STORE, id);
  mkdirSync(dir, { recursive: true });
  const save = (name, data) => writeFileSync(join(dir, name), data, { flag: 'wx' });
  const event = (stage, status, actor = 'controller') => appendFileSync(join(dir, 'events.jsonl'),
    `${JSON.stringify({ time: new Date().toISOString(), actor, stage, status })}\n`);
  const state = { costUsd: 0 }; // відоме про ран потрапляє в run.json навіть після збою
  const cleanups = [];
  const cleanup = () => {
    while (cleanups.length) cleanups.pop()();
  };
  let closed = false;

  const close = (verdict, reason = '', details = {}) => {
    if (closed) return;
    closed = true;
    const seconds = (Date.now() - started) / 1000;
    const known = { ...state, ...details };
    const result = { id, action, started, seconds, verdict, reason, changed: 0, ...known, after: known.after ?? known.before };
    save('run.json', json(result));
    event('decision', verdict);
    const short = (sha) => sha?.slice(0, 12) ?? '—';
    const cells = [id, action, verdict, reason.replace(/[|\r\n]+/g, ' ') || '—', result.changed,
      `${short(result.before)} → ${short(result.after)}`, seconds.toFixed(1), result.costUsd?.toFixed(3) ?? 'н/д'];
    const table = join(STORE, 'RUNS.md');
    if (!existsSync(table)) writeFileSync(table, RUNS_HEADER);
    appendFileSync(table, `| ${cells.join(' | ')} |\n`);

    const failures = verdict === 'REJECTED' ? Object.entries(result.errors ?? {}) : [];
    const checked = action === 'check' && verdict === 'ACCEPTED';
    console.log(`\n${checked ? 'Перевірки пройдено, target/ не змінювався' : HEADLINES[verdict]}.`);
    for (const [name, items] of failures) console.log(`  ${CHECKS[name] ?? name}: ${items.join(', ')}`);
    // Причина окремими рядками: команду з неї можна скопіювати цілою.
    if (!failures.length && reason) console.log(`  ${reason[0].toUpperCase()}${reason.slice(1).replaceAll('\n', '\n  ')}`);
    console.log(`${verdict} · ран ${id}`);
    process.exitCode = EXIT[verdict] ?? 2;
  };

  const interrupted = () => {
    cleanup();
    close('CANCELLED', 'перервано');
    process.exit(2);
  };
  process.once('SIGINT', interrupted);
  try {
    await work({ dir, save, event, close, state, defer: (task) => cleanups.push(task) });
  } catch (error) {
    // Без повних шляхів: store йде в публічний PR.
    const file = error.path && basename(error.path);
    const reason = !file ? error.message
      : error.code === 'ENOENT' ? `немає файла ${file}` : `не вдалося відкрити файл ${file} (${error.code})`;
    close(error instanceof Blocked ? 'BLOCKED' : 'ERROR', reason);
  } finally {
    cleanup();
    process.off('SIGINT', interrupted);
  }
}

function readJson(path) {
  const text = read(path);
  try {
    return JSON.parse(text);
  } catch {
    // Повідомлення JSON.parse цитує вміст файла, а це може бути holdout, тому його не показуємо.
    throw new Error(`файл ${basename(path)} зіпсований: це не JSON. Перевірте лапки й коми`);
  }
}

// Holdout необов'язковий. Повертає шлях до нього або null, і тоді в записі рану стоїть «немає».
function optionalHoldout(path, state) {
  if (existsSync(path)) return resolve(path);
  state.holdout = 'немає';
  console.log('Holdout-файла немає: приховані слова не перевіряються.');
  return null;
}

// Без чого кандидата перевірити нічим. Повертає [вердикт, причина] або null.
function unready(holdout, records) {
  // Holdout може не бути, але наявний файл мусить бути справним.
  const problems = holdout ? holdoutProblems(readJson(holdout), records) : [];
  if (problems.length) return ['ERROR', `holdout заповнено неправильно: ${problems.join('; ')}`];
  const noChrome = chromeProblem();
  return noChrome ? ['BLOCKED', noChrome] : null;
}

// Незалежна перевірка окремим процесом. candidate.json і scope.json уже лежать у теці рану.
function judge({ dir, save, event }, { baseline, page, holdout, candidate }) {
  // Перевірці ключі не потрібні, тож вона їх і не отримує.
  const { CLAUDE_CODE_OAUTH_TOKEN, ANTHROPIC_API_KEY, ...env } = process.env;
  const done = spawnSync(process.execPath,
    [join(CONTROL, 'check.mjs'), baseline, join(dir, 'candidate.json'), holdout ?? '-', join(dir, 'scope.json')],
    { encoding: 'utf8', timeout: 120_000, env });
  if (!done.stdout) return { verdict: 'ERROR', reason: 'перевірка не відпрацювала' };
  save('checks.json', done.stdout);
  const report = JSON.parse(done.stdout);
  // Слова звіту й код виходу мають збігатися, інакше це не приймання.
  const verdict = EXIT[report.verdict] === done.status ? report.verdict : 'ERROR';
  event('checks', verdict, 'check.mjs');

  const readable = report.errors && !report.errors.format;
  const changes = readable ? diff(readRecords(page), candidate) : [];
  for (const { key, before, after } of changes) console.log(`\n${key}\n  було:  ${before}\n  стало: ${after}`);
  const next = readable ? buildPage(page, candidate) : null;
  if (next) save('index.html', next);
  const reason = verdict === 'ERROR'
    ? ['перевірка не відпрацювала', report.reason].filter(Boolean).join(': ')
    : Object.entries(report.errors ?? {}).map(([name, items]) => `${CHECKS[name] ?? name} (${items.length})`).join('; ');
  const details = { errors: report.errors, changes };
  // Без хешів у звіті не затираємо те, що вже відомо про holdout.
  if (report.sha256) details.holdout = report.sha256.holdout;
  return { verdict, reason, report, next, details };
}

function run(holdoutPath, taskPath) {
  return inRun('run', async ({ dir, save, event, close, state, defer }) => {
    if (existsSync(STOP)) return close('STOPPED', STOP_REASON);
    const stale = unapproved();
    if (stale) return close('BLOCKED', stale);

    if (!existsSync(TARGET)) {
      mkdirSync(dirname(TARGET), { recursive: true });
      copyFileSync(SOURCE, TARGET);
      event('target', 'created');
    }
    const page = read(TARGET);
    const records = readRecords(page);
    const rules = read(join(CONTROL, 'rules.md'));
    Object.assign(state, { before: sha256(page), rules: sha256(rules), model: MODEL });

    // Усе, що може не дати запуститись, перевіряється до запитання про задачу.
    // Holdout перевіряється до витрат на модель. Його вміст агентові не передається.
    const holdout = optionalHoldout(holdoutPath, state);
    const problem = unready(holdout, records);
    if (problem) return close(...problem);
    if (taskPath && !existsSync(taskPath)) return close('ERROR', `немає файла задачі ${basename(taskPath)}`);

    const sandbox = openSandbox();
    defer(sandbox.close);
    console.log('Перевіряю, що агент ізольований…');
    const isolation = sandbox.probe({
      'код перевірок': join(CONTROL, 'gender.mjs'),
      ...(holdout && { holdout }),
      'історія сесій': join(homedir(), '.claude'),
    });
    save('sandbox.json', json(isolation.report));
    event('sandbox', isolation.ok ? 'isolated' : 'leaky', 'probe.mjs');
    if (!isolation.ok) {
      return close('BLOCKED', 'агента не запущено, бо ізоляція не пройшла перевірку (деталі в sandbox.json)');
    }

    const task = (taskPath ? read(taskPath) : await prompt('Опишіть задачу одним рядком: ')).trim();
    if (!task) return close('CANCELLED', 'задачу не введено');
    save('task.txt', `${task}\n`);
    event('task', 'received', 'po');
    state.task = sha256(task);

    console.log('Агент читає задачу…');
    state.costUsd = null; // поки модель працює, вартість невідома
    const plan = sandbox.plan(task, rules, records);
    state.costUsd = add(0, plan.costUsd);
    save('plan.json', json({ keys: plan.keys, related: plan.related, question: plan.question }));
    event('plan', 'proposed', 'agent');
    if (plan.question || !plan.keys.length) {
      return close('QUESTION', plan.question || 'агент не знайшов записів під задачу. Опишіть її конкретніше');
    }

    const scope = await confirm(records, plan);
    event('scope', scope.length ? `confirmed ${scope.length}` : 'declined', 'po');
    if (!scope.length) return close('CANCELLED', 'ви не підтвердили зміну');
    const scopeJson = json(scope);
    save('scope.json', scopeJson);
    if (existsSync(STOP)) return close('STOPPED', STOP_REASON);

    console.log('Агент пише нові тексти…');
    state.costUsd = null;
    const written = sandbox.write(task, rules, records.filter(({ key }) => scope.includes(key)));
    state.costUsd = add(plan.costUsd, written.costUsd);
    save('texts.json', json(written.texts));
    event('texts', 'written', 'agent');

    const candidate = merge(records, written.texts);
    const candidateJson = json(candidate);
    save('candidate.json', candidateJson);
    const { verdict, reason, report, next, details } = judge({ dir, save, event },
      { baseline: TARGET, page, holdout, candidate });
    if (verdict !== 'ACCEPTED') return close(verdict, reason, details);

    const accepted = await accept();
    event('texts', accepted ? 'accepted' : 'declined', 'po');
    if (!accepted) return close('CANCELLED', 'ви не прийняли нові тексти', details);

    // Рішення стосується саме тих версій, які перевірено.
    if (report.sha256.baseline !== sha256(read(TARGET)) || report.sha256.candidate !== sha256(candidateJson)
      || report.sha256.scope !== sha256(scopeJson)) {
      return close('ERROR', 'файли змінилися під час перевірки. Запустіть ще раз', details);
    }
    if (existsSync(STOP)) return close('STOPPED', STOP_REASON, details);
    save('before.html', page);
    replaceTarget(next);
    event('target', 'replaced');
    close('ACCEPTED', '', { ...details, after: sha256(next), changed: details.changes.length });
  });
}

// Ті самі перевірки для заготовлених текстів, без агента: відмова на відомій помилці й приймання виправленої.
// База – незмінний оригінал, тому результат відтворюється будь-коли. target/ не чіпається.
function check(holdoutPath, textsPath) {
  return inRun('check', async ({ dir, save, event, close, state }) => {
    const stale = unapproved();
    if (stale) return close('BLOCKED', stale);
    const page = read(SOURCE);
    const records = readRecords(page);
    Object.assign(state, { before: sha256(page), rules: controlSha('rules.md') });
    const holdout = optionalHoldout(holdoutPath, state);
    const problem = unready(holdout, records);
    if (problem) return close(...problem);

    // scope – що дозволено міняти, texts – що «зробив» автор.
    const { scope, texts } = readJson(textsPath) ?? {};
    if (!scope || !texts) return close('ERROR', `у файлі ${basename(textsPath)} потрібні поля scope і texts`);
    const candidate = merge(records, texts);
    save('scope.json', json(scope));
    save('texts.json', json(texts));
    save('candidate.json', json(candidate));
    event('texts', 'prepared', 'human');

    const { verdict, reason, details } = judge({ dir, save, event },
      { baseline: SOURCE, page, holdout, candidate });
    close(verdict, reason, details);
  });
}

function rollback(runId) {
  return inRun('rollback', async ({ save, event, close }) => {
    const id = basename(runId);
    event('received', id, 'human');
    const source = join(STORE, id);
    if (!existsSync(join(source, 'before.html'))) {
      return close('ERROR', 'такого рану немає або він нічого не змінював');
    }
    const restored = read(join(source, 'before.html'));
    if (sha256(restored) !== JSON.parse(read(join(source, 'run.json'))).before) {
      return close('ERROR', 'збережену копію в store змінено, тому відкочувати з неї не можна');
    }
    const page = read(TARGET);
    save('before.html', page);
    replaceTarget(restored);
    event('target', 'restored');
    close('ROLLED_BACK', `стан перед раном ${id}`,
      { before: sha256(page), after: sha256(restored), changed: diff(readRecords(page), readRecords(restored)).length });
  });
}

const [command, first, second] = process.argv.slice(2);
if (command === 'build') process.exitCode = build() ? 0 : 2;
else if (command === 'approve') approve();
else if (command === 'run' && first) await run(first, second);
else if (command === 'rollback' && first) await rollback(first);
else if (command === 'check' && second) await check(first, second);
else {
  console.error('виклик: factory.mjs build | approve | run <holdout.json> [задача.txt] | rollback <id рану> | check <holdout.json> <тексти.json>');
  process.exitCode = 2;
}
reader?.close();
