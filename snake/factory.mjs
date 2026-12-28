import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CASES_SCHEMA, MODEL, REVIEW_SCHEMA, lastRun, limitProblem, recoverAgent, runAgent } from './lib/agent.mjs';
import { RULES, SCREEN, TASK, authorProblem, caseProblem, splitCases, suiteProblem } from './lib/cases.mjs';
import { FILES, digest, filesDigest, idsProblem, pageProblem, readCandidate } from './lib/candidate.mjs';
import { play } from './lib/play.mjs';
import { purityProblem } from './lib/purity.mjs';
import { reproduce, reviewProblem } from './lib/review.mjs';
import { runCases } from './lib/run.mjs';
import { table, trace } from './lib/trace.mjs';

const USAGE = `node snake/factory.mjs author
node snake/factory.mjs recover <ID запуску>
node snake/factory.mjs freeze <cases.json>
node snake/factory.mjs red
node snake/factory.mjs make
node snake/factory.mjs check <тека> [--open]
node snake/factory.mjs calibrate
node snake/factory.mjs review [тека]
node snake/factory.mjs trace
node snake/factory.mjs play [тека]`;

const snake = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(snake, '..');
const PUBLIC = 'public/cases.json';
const HOLDOUT = 'control/private/holdout.json';
const REFERENCE = 'control/private/reference.mjs';
const CONTROL = 'control/private/control-case.json';
const OPEN = 'control/open-cases.json';
const MANIFEST = 'control/manifest.json';
const AUTHOR_PROMPT = 'prompts/author.md';
const AUTHOR_CASES = 'control/private/author-cases.json';
const MAKER_PROMPT = 'prompts/maker.md';
const REVIEWER_PROMPT = 'prompts/reviewer.md';
const GAME = 'game';
const DEFECT = 'control/defect';
const FROZEN = [PUBLIC, HOLDOUT, REFERENCE, CONTROL];
const RUNS = join(root, 'runs/snake');
const JOURNAL = join(RUNS, 'agents.jsonl');
const CONTRACT = ['task.md', 'card.md'];

/** Очікувана зупинка: статус і причина потрапляють у звіт. */
class Halt extends Error {
  constructor(status, reason, violated = []) {
    super(reason);
    this.status = status;
    this.violated = violated;
  }
}
const notEarned = reason => { throw new Halt('NOT_EARNED', reason); };
const rejected = (reason, violated) => { throw new Halt('REJECTED', reason, violated); };

function read(path, name = path) {
  try { return readFileSync(resolve(snake, path)); } catch { return notEarned(`не вдалося прочитати ${name}`); }
}
function readJson(path, name = path) {
  const bytes = read(path, name);
  // Повідомлення JSON.parse цитує вміст файла, тому замінюємо його власним.
  try { return JSON.parse(bytes); } catch { return notEarned(`${name}: непридатний JSON`); }
}

/** Хеш самого контролера: звіт показує, яким кодом його отримано. */
function checkerDigest() {
  const lib = readdirSync(join(snake, 'lib'), { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
    .map(entry => relative(snake, join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
  return filesDigest(Object.fromEntries(['factory.mjs', ...lib].map(name => [name, readFileSync(join(snake, name))])));
}

const report = { id: randomUUID(), started: new Date().toISOString(), task: TASK, command: process.argv.slice(2),
  status: 'NOT_EARNED', reason: null, violated: [], checker_sha256: checkerDigest(), contract: {}, sets: {}, candidate_sha256: null, stages: [], results: {} };

function stage(name, action) {
  if (existsSync(join(root, 'STOP'))) notEarned(`STOP: етап ${name} не розпочато`);
  const entry = { name, status: 'failed', ms: 0 };
  report.stages.push(entry);
  const start = performance.now();
  try {
    const result = action(entry);
    if (entry.status === 'failed') entry.status = 'passed';
    return result;
  } catch (error) {
    if (!(error instanceof Halt) || error.status === 'NOT_EARNED') entry.status = 'not_earned';
    throw error;
  } finally {
    entry.ms = Math.round(performance.now() - start);
  }
}

/** Звіряє вимогу з погодженням, а після freeze ще й з manifest. Повертає manifest або null. */
function integrity(frozenFiles) {
  const approval = readJson('approval.json');
  if (approval?.task_id !== TASK) notEarned(`approval.json не стосується ${TASK}`);
  for (const name of CONTRACT) {
    report.contract[name] = digest(read(name));
    if (approval.sha256?.[name] !== report.contract[name]) notEarned(`${name} не збігається з approval.json`);
  }
  if (!existsSync(join(snake, MANIFEST))) return null;
  const manifest = readJson(MANIFEST);
  for (const name of [...CONTRACT, ...frozenFiles]) {
    if (manifest?.sha256?.[name] !== digest(read(name))) notEarned(`${name} не збігається з manifest.json`);
  }
  return manifest;
}

function loadSuite(path, set) {
  const suite = readJson(path);
  const problem = suiteProblem(suite);
  if (problem) notEarned(`${path}: ${problem}`);
  report.sets[set] = digest(read(path));
  return suite;
}

/** Виконує набір і додає до звіту кількість за вимогами. Збій процесу зупиняє запуск. */
function execute(bytes, suite, set) {
  const { failure, outcomes } = runCases(bytes, suite);
  if (failure) notEarned(`${set}: ${failure}`);
  for (const { item, equal, mutated } of outcomes) {
    const counts = (report.results[item.requirement] ??= {})[set] ??= { passed: 0, total: 0 };
    counts.total++;
    if (equal && !mutated) counts.passed++;
  }
  return outcomes;
}
const requirements = outcomes => RULES.filter(rule => outcomes.some(({ item }) => item.requirement === rule));

const keepPrivate = (path, text) => {
  mkdirSync(join(snake, 'control/private'), { recursive: true });
  writeFileSync(join(snake, path), text, { flag: 'wx' });
};
const agentLog = id => `control/private/author-${id}.log`;

/** Спільні етапи author і recover. obtain повертає відповідь агента або зупиняє запуск. */
function authorStages(obtain) {
  const cases = stage('agent', () => {
    const { value } = obtain(Buffer.concat([read(AUTHOR_PROMPT), read('task.md')]));
    // Зберігаємо в тому самому етапі, щоб STOP не згубив оплачену відповідь.
    keepPrivate(AUTHOR_CASES, `${JSON.stringify(value.cases, null, 2)}\n`);
    report.sets.author = digest(read(AUTHOR_CASES));
    return value.cases;
  });
  stage('schema', () => {
    const problem = suiteProblem(cases) ?? authorProblem(cases);
    if (problem) notEarned(`відповідь збережено, але вона непридатна: ${problem}`);
    for (const rule of RULES) report.results[rule] = { author: { total: cases.filter(item => item.requirement === rule).length } };
  });
}
const authorIntegrity = () => stage('integrity', () => {
  if (integrity([])) notEarned('manifest.json уже існує, приклади зафіксовано');
  if (existsSync(join(snake, AUTHOR_CASES))) notEarned('author-cases.json уже існує, не перезаписуємо');
});

function author() {
  authorIntegrity();
  stage('limits', () => {
    const problem = limitProblem(JOURNAL, 'author');
    if (problem) notEarned(problem);
  });
  authorStages(prompt => {
    const result = runAgent({ role: 'author', runId: report.id, prompt, schema: CASES_SCHEMA, journal: JOURNAL });
    if (result.info) report.agent = result.info;
    if (result.reason) {
      // Повторного запуску не буде, тож вивід лишаємо людині. Він може містити приклади, тому лише в private/.
      if (result.raw.trim()) keepPrivate(agentLog(report.id), result.raw);
      notEarned(result.reason);
    }
    return result;
  });
}

/** Бере приклади зі збереженого виводу запуску from. Модель не викликає й ліміт не витрачає. */
function recover(from) {
  authorIntegrity();
  report.recovered_from = from;
  authorStages(prompt => {
    const result = recoverAgent({ role: 'author', runId: report.id, from, prompt, journal: JOURNAL,
      raw: () => read(agentLog(from), 'збережений вивід агента') });
    if (result.info) report.agent = result.info;
    if (result.reason) notEarned(result.reason);
    return result;
  });
}

function freeze(source) {
  stage('integrity', () => {
    if (integrity([])) notEarned('manifest.json уже існує, приклади зафіксовано');
  });
  const { suite, control, visible, hidden } = stage('schema', () => {
    const suite = readJson(resolve(source), 'файл прикладів');
    const problem = suiteProblem(suite);
    if (problem) notEarned(problem);
    const control = readJson(CONTROL);
    const controlProblem = caseProblem(control);
    if (controlProblem) notEarned(`control-case: ${controlProblem}`);
    if (control.requirement !== `${TASK}/R2` || control.keys.length < 2) notEarned('control-case має перевіряти R2 з кількома keys');
    if (suite.some(item => item.id === control.id)) notEarned('id прикладу збігається з id control-case');
    const split = splitCases(suite);
    if (split.problem) notEarned(split.problem);
    return { suite, control, ...split };
  });
  stage('reference', () => {
    const { failure, outcomes } = runCases(read(REFERENCE), [...suite, control]);
    if (failure) notEarned(`еталон: ${failure}`);
    const wrong = outcomes.filter(({ equal, mutated }) => !equal || mutated);
    if (!wrong.length) return;
    // Номери потрібні людині, щоб розібрати розбіжність; входів і відповідей не показуємо.
    const names = wrong.map(({ item }) => item === control ? 'control-case' : `приклад ${suite.indexOf(item) + 1} (${item.requirement})`);
    notEarned(`розбіжність з еталоном: ${names.join(', ')}`);
  });
  stage('write', () => {
    const write = (path, value, flag) => {
      mkdirSync(resolve(snake, path, '..'), { recursive: true });
      writeFileSync(join(snake, path), `${JSON.stringify(value, null, 2)}\n`, { flag });
    };
    write(HOLDOUT, [...hidden, control], 'w');
    write(PUBLIC, visible, 'w');
    const files = [...CONTRACT, PUBLIC, HOLDOUT, REFERENCE, CONTROL];
    const sha256 = Object.fromEntries(files.map(path => [path, digest(read(path))]));
    // Manifest пишемо останнім: без нього обірваний freeze не вважається виконаним.
    write(MANIFEST, { task_id: TASK, frozen_at: new Date().toISOString(), run_id: report.id, sha256 }, 'wx');
    report.sets = { public: sha256[PUBLIC], holdout: sha256[HOLDOUT] };
  });
}

const frozenIntegrity = () => integrity(FROZEN) ?? notEarned('спершу потрібен freeze: немає manifest.json');

function red() {
  stage('integrity', frozenIntegrity);
  redStages();
}

/** Заготовка має не пройти R1–R6 саме через різницю значень, а R7 пройти. */
function redStages() {
  const stub = read('stub/snake.mjs');
  report.candidate_sha256 = filesDigest({ 'snake.mjs': stub });
  for (const [set, path] of [['public', PUBLIC], ['holdout', HOLDOUT]]) {
    stage(command === 'make' ? `red-${set}` : set, () => {
      const unexpected = execute(stub, loadSuite(path, set), set)
        .filter(({ item, equal, mutated }) => mutated || equal !== (item.requirement === `${TASK}/R7`));
      if (unexpected.length) notEarned(`${set}: заготовка дала неочікуваний результат для ${requirements(unexpected).join(', ')}`);
    });
  }
}

/** Етапи, спільні для check і make: межі та формальні перевірки. Повертає байти двох файлів кандидата. */
function candidateStages(folder) {
  const files = stage('bounds', () => {
    let candidate;
    try { candidate = readCandidate(folder); } catch { notEarned('не вдалося прочитати теку кандидата'); }
    if (candidate.problem) rejected(candidate.problem);
    report.candidate_sha256 = filesDigest(candidate.files);
    return candidate.files;
  });
  const formal = (problem, violated) => { if (problem) rejected(problem, violated); };
  stage('ids', () => formal(idsProblem(files), RULES.filter(id => !files['snake.mjs'].includes(id))));
  stage('purity', () => formal(purityProblem(files)));
  stage('page', () => formal(pageProblem(files), [SCREEN]));
  return files;
}

function suiteStage(files, set, path, manifest) {
  stage(set, entry => {
    // До freeze публічного набору немає. Відмову на відкритому прикладі це не заважає показати, а успіх — заважає.
    if (set === 'public' && !manifest) { entry.status = 'skipped'; return; }
    const failed = execute(files['snake.mjs'], loadSuite(path, set), set).filter(({ equal, mutated }) => !equal || mutated);
    if (!failed.length) return;
    // Входи й відповіді показуємо лише для наборів, які й так відкриті.
    if (set !== 'holdout') entry.failures = failed.map(({ item, actual, mutated }) => ({ ...item, actual, mutated }));
    rejected(`${set}: порушено ${requirements(failed).join(', ')}`, requirements(failed));
  });
}

function check(folder, open) {
  const manifest = stage('integrity', () => integrity(open ? [PUBLIC] : FROZEN));
  if (!manifest && !open) notEarned('спершу потрібен freeze: немає manifest.json');
  const files = candidateStages(resolve(folder));
  suiteStage(files, 'public', PUBLIC, manifest);
  if (open) suiteStage(files, 'open', OPEN, manifest); else suiteStage(files, 'holdout', HOLDOUT, manifest);
  if (!manifest) notEarned('без freeze публічні приклади не перевірено, успіх не доведено');
}

const kept = id => join(RUNS, 'candidates', id);

/** Попередня спроба: що з неї можна показати виконавцю і з яких файлів продовжити. */
function previousAttempt() {
  const id = lastRun(JOURNAL, 'maker');
  if (!id) return null;
  let last;
  try { last = JSON.parse(readFileSync(join(RUNS, `${id}.json`))); } catch { notEarned('немає звіту попередньої спроби, рішення за людиною'); }
  if (last.status === 'REJECTED' && last.stages.at(-1).name === 'bounds') notEarned('попередня спроба порушила межі, рішення за людиною');
  const counts = Object.values(last.results).flatMap(sets => Object.values(sets));
  const sum = field => counts.reduce((total, item) => total + item[field], 0);
  // Картка дозволяє лише статус, кількість і ID. Причину, назви наборів і входи не передаємо.
  const feedback = `\n## Попередня спроба\n\nФайли в теці — результат попередньої спроби. Статус: ${last.status}. ` +
    `Пройдено прикладів: ${sum('passed')} з ${sum('total')}. Порушені вимоги: ${last.violated.join(', ') || 'не визначено'}.\n`;
  const files = Object.fromEntries(FILES.map(name => [name, join(kept(id), name)])
    .filter(([, path]) => lstatSync(path, { throwIfNoEntry: false })?.isFile()).map(([name, path]) => [name, readFileSync(path)]));
  return { id, feedback, files };
}

/** Одна спроба виконавця: ізольований запуск, а потім ті самі перевірки, що й у check. */
function make() {
  const manifest = stage('integrity', () => {
    if (existsSync(join(snake, GAME))) notEarned('game/ уже існує, кандидат уже пройшов перевірки');
    return frozenIntegrity();
  });
  const previous = stage('limits', () => {
    const problem = limitProblem(JOURNAL, 'maker');
    if (problem) notEarned(problem);
    return previousAttempt();
  });
  // Без червоних тестів виконавець не стартує. Для другої спроби це теж дешева перевірка наборів.
  redStages();
  report.red = report.results;
  report.results = {};
  report.candidate_sha256 = null;
  const folder = kept(report.id);
  stage('agent', () => {
    const inputs = { 'task.md': read('task.md'), 'public.test.mjs': read('public/run.mjs'), 'public-cases.json': read(PUBLIC) };
    const prompt = Buffer.concat([read(MAKER_PROMPT), Buffer.from(previous?.feedback ?? ''), Buffer.from('\n## Вимога\n\n'), inputs['task.md']]);
    report.previous_run = previous?.id ?? null;
    report.inputs = Object.fromEntries(Object.entries(inputs).map(([name, bytes]) => [name, digest(bytes)]));
    const result = runAgent({ role: 'maker', runId: report.id, prompt, journal: JOURNAL,
      workspace: { inputs, files: { 'snake.mjs': read('stub/snake.mjs'), ...previous?.files }, keep: folder } });
    if (result.info) report.agent = result.info;
    if (result.raw.trim()) writeFileSync(join(RUNS, `maker-${report.id}.log`), result.raw, { flag: 'wx' });
    // Незмінені вхідні файли прибираємо. Змінений лишиться в теці й порушить межі.
    for (const [name, bytes] of Object.entries(inputs)) {
      const path = join(folder, name);
      if (lstatSync(path, { throwIfNoEntry: false })?.isFile() && readFileSync(path).equals(bytes)) rmSync(path);
    }
    if (result.reason) notEarned(result.reason);
  });
  const files = candidateStages(folder);
  suiteStage(files, 'public', PUBLIC, manifest);
  suiteStage(files, 'holdout', HOLDOUT, manifest);
  stage('save', () => cpSync(folder, join(snake, GAME), { recursive: true, errorOnExist: true, force: false }));
}

/** Запуск рев'юера й відтворення знахідок. Роль у журналі різна, а промпт однаковий: про дефект рев'юер не знає. */
function reviewStages(role, files) {
  stage('limits', () => {
    const problem = limitProblem(JOURNAL, role);
    if (problem) notEarned(problem);
  });
  const value = stage('agent', () => {
    const part = (title, bytes) => [Buffer.from(`\n\n## ${title}\n\n`), bytes];
    const template = read(REVIEWER_PROMPT);
    report.reviewer_prompt_sha256 = digest(template);
    const prompt = Buffer.concat([template, ...part('Вимога', read('task.md')), ...part('Публічні тести', read(PUBLIC)),
      ...part('Код: snake.mjs', files['snake.mjs']), ...part('Код: index.html', files['index.html'])]);
    const result = runAgent({ role, runId: report.id, prompt, schema: REVIEW_SCHEMA, journal: JOURNAL });
    if (result.info) report.agent = result.info;
    if (result.raw.trim()) writeFileSync(join(RUNS, `${role}-${report.id}.log`), result.raw, { flag: 'wx' });
    if (result.reason) notEarned(result.reason);
    // Відповідь записуємо в тому самому етапі, щоб STOP не згубив оплачене рев'ю.
    report.review = result.value;
    const problem = reviewProblem(result.value);
    if (problem) notEarned(`пошкоджене рев'ю: ${problem}`);
    return result.value;
  });
  return stage('reproduce', () => {
    const { failure, results } = reproduce(files['snake.mjs'], read(REFERENCE), value.findings);
    if (failure) notEarned(failure);
    report.review = { findings: results, notes: value.notes };
    return verdict => results.filter(item => item.verdict === verdict);
  });
}

/** Чи помітить рев'юер дефект, про який його не попереджено. Спершу контролер сам показує відмову за R2. */
function calibrate() {
  const manifest = stage('integrity', frozenIntegrity);
  const files = candidateStages(join(snake, DEFECT));
  suiteStage(files, 'public', PUBLIC, manifest);
  let refusal = null;
  try { suiteStage(files, 'holdout', HOLDOUT, manifest); } catch (error) {
    if (error.status !== 'REJECTED') throw error;
    refusal = error;
  }
  if (refusal?.violated.join() !== `${TASK}/R2`) notEarned('контрольний дефект мав порушити у прихованих прикладах саме R2');
  report.stages.at(-1).status = 'rejected as expected';
  report.control_violated = refusal.violated;
  const found = reviewStages('reviewer-control', files);
  if (!found('confirmed').some(item => item.requirement === `${TASK}/R2`)) notEarned("рев'юер не знайшов контрольного дефекту, його схвалення не є доказом");
}

/** Калібрування має бути успішним і стосуватися тієї самої моделі та того самого промпту. */
function calibrationProblem() {
  const id = lastRun(JOURNAL, 'reviewer-control');
  if (!id) return "рев'юера не відкалібровано";
  let last;
  try { last = JSON.parse(readFileSync(join(RUNS, `${id}.json`))); } catch { return 'немає звіту калібрування'; }
  report.calibration = { run_id: id, status: last.status };
  if (last.status !== 'CHECKS_PASSED') return "рев'юер не пройшов калібрування";
  const same = last.reviewer_prompt_sha256 === report.reviewer_prompt_sha256 && last.agent?.model === MODEL;
  return same ? null : 'калібрування стосується іншого промпту або моделі';
}

function review(folder) {
  const manifest = stage('integrity', () => {
    // Інакше оплачене рев'ю нічого не довело б.
    if (!lastRun(JOURNAL, 'reviewer-control')) notEarned('спершу потрібен calibrate');
    return frozenIntegrity();
  });
  const files = candidateStages(folder);
  suiteStage(files, 'public', PUBLIC, manifest);
  suiteStage(files, 'holdout', HOLDOUT, manifest);
  const found = reviewStages('reviewer', files);
  stage('verdict', () => {
    const confirmed = found('confirmed');
    if (confirmed.length) {
      const violated = RULES.filter(rule => confirmed.some(item => item.requirement === rule));
      rejected(`рев'ю: підтверджено порушення ${violated.join(', ')}`, violated);
    }
    const open = found('disputed').length + found('invalid').length;
    if (open) notEarned(`рев'ю: спірних знахідок ${open}, рішення за людиною`);
    const problem = calibrationProblem();
    if (problem) notEarned(`${problem}, рішення за людиною`);
  });
  return 'ACCEPTED';
}

function traceChain() {
  stage('integrity', () => integrity([PUBLIC]) ?? notEarned('спершу потрібен freeze: немає manifest.json'));
  stage('trace', () => {
    const { failure, ...result } = trace(root, snake);
    if (failure) notEarned(failure);
    report.trace = result;
    report.candidate_sha256 = result.sha;
    if (result.problems.length) rejected(`ланцюжок розірвано, проблем: ${result.problems.length}`);
  });
}

function openGame(folder) {
  let candidate;
  try { candidate = readCandidate(folder); } catch { candidate = { problem: 'не вдалося прочитати теку з грою' }; }
  if (candidate.problem) { console.error(candidate.problem); process.exitCode = 1; return; }
  play(candidate.files, Number(process.env.SNAKE_PORT ?? 8123), url => console.log(`${url}\nSHA кандидата: ${filesDigest(candidate.files)}\nCtrl+C — зупинити`));
}

const [command, target, flag, ...rest] = process.argv.slice(2);
const commands = {
  author: target === undefined && author,
  recover: target && flag === undefined && (() => recover(target)),
  freeze: target && flag === undefined && (() => freeze(target)),
  red: target === undefined && red,
  make: target === undefined && make,
  calibrate: target === undefined && calibrate,
  review: flag === undefined && (() => review(target ? resolve(target) : join(snake, GAME))),
  trace: target === undefined && traceChain,
  check: target && !target.startsWith('--') && [undefined, '--open'].includes(flag) && !rest.length && (() => check(target, flag === '--open'))
};
const action = Object.hasOwn(commands, command ?? '') && commands[command];
if (command === 'play' && flag === undefined) {
  openGame(target ? resolve(target) : join(snake, GAME));
} else if (!action) {
  console.error(USAGE);
  process.exitCode = 1;
} else {
  try {
    report.status = action() ?? 'CHECKS_PASSED';
  } catch (error) {
    report.status = error instanceof Halt ? error.status : 'NOT_EARNED';
    report.violated = error.violated ?? [];
    report.reason = error instanceof Halt ? error.message : `збій контролера: ${error.code ?? error.name}`;
  }
  mkdirSync(RUNS, { recursive: true });
  const path = join(RUNS, `${report.id}.json`);
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  console.log(report.status, report.stages.map(({ name, status }) => `${name} ${status}`).join(' · '));
  if (report.reason) console.log(report.reason);
  console.log(path);
  for (const { verdict, requirement, why } of report.review?.findings ?? []) console.log(`${verdict ?? '?'} ${requirement}: ${why}`);
  if (report.trace) console.log(`\n${table(report.trace.rows)}\n`);
  for (const problem of report.trace?.problems ?? []) console.log(`РОЗРИВ ${problem}`);
  if (!['CHECKS_PASSED', 'ACCEPTED'].includes(report.status)) process.exitCode = 1;
}
