import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CASES_SCHEMA, limitProblem, recoverAgent, runAgent } from './lib/agent.mjs';
import { RULES, TASK, authorProblem, caseProblem, splitCases, suiteProblem } from './lib/cases.mjs';
import { digest, filesDigest, idsProblem, pageProblem, readCandidate } from './lib/candidate.mjs';
import { purityProblem } from './lib/purity.mjs';
import { runCases } from './lib/run.mjs';

const USAGE = `node snake/factory.mjs author
node snake/factory.mjs recover <ID запуску>
node snake/factory.mjs freeze <cases.json>
node snake/factory.mjs red
node snake/factory.mjs check <тека> [--open]`;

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
const JOURNAL = join(root, 'runs/snake/agents.jsonl');
const CONTRACT = ['task.md', 'card.md'];

/** Очікувана зупинка: статус і причина потрапляють у звіт. */
class Halt extends Error {
  constructor(status, reason) {
    super(reason);
    this.status = status;
  }
}
const notEarned = reason => { throw new Halt('NOT_EARNED', reason); };
const rejected = reason => { throw new Halt('REJECTED', reason); };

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
  status: 'NOT_EARNED', reason: null, checker_sha256: checkerDigest(), contract: {}, sets: {}, candidate_sha256: null, stages: [], results: {} };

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
const requirements = outcomes => RULES.filter(rule => outcomes.some(({ item }) => item.requirement === rule)).join(', ');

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

function red() {
  stage('integrity', () => integrity([PUBLIC, HOLDOUT, REFERENCE, CONTROL]) ?? notEarned('спершу потрібен freeze: немає manifest.json'));
  const stub = read('stub/snake.mjs');
  report.candidate_sha256 = filesDigest({ 'snake.mjs': stub });
  for (const [set, path] of [['public', PUBLIC], ['holdout', HOLDOUT]]) {
    stage(set, () => {
      const unexpected = execute(stub, loadSuite(path, set), set)
        .filter(({ item, equal, mutated }) => mutated || equal !== (item.requirement === `${TASK}/R7`));
      if (unexpected.length) notEarned(`${set}: заготовка дала неочікуваний результат для ${requirements(unexpected)}`);
    });
  }
}

function check(folder, open) {
  const manifest = stage('integrity', () => integrity(open ? [PUBLIC] : [PUBLIC, HOLDOUT, REFERENCE, CONTROL]));
  if (!manifest && !open) notEarned('спершу потрібен freeze: немає manifest.json');
  const files = stage('bounds', () => {
    let candidate;
    try { candidate = readCandidate(resolve(folder)); } catch { notEarned('не вдалося прочитати теку кандидата'); }
    if (candidate.problem) rejected(candidate.problem);
    report.candidate_sha256 = filesDigest(candidate.files);
    return candidate.files;
  });
  const formal = problem => { if (problem) rejected(problem); };
  stage('ids', () => formal(idsProblem(files)));
  stage('purity', () => formal(purityProblem(files)));
  stage('page', () => formal(pageProblem(files)));
  const suite = (set, path) => stage(set, entry => {
    // До freeze публічного набору немає. Відмову на відкритому прикладі це не заважає показати, а успіх — заважає.
    if (set === 'public' && !manifest) { entry.status = 'skipped'; return; }
    const failed = execute(files['snake.mjs'], loadSuite(path, set), set).filter(({ equal, mutated }) => !equal || mutated);
    if (!failed.length) return;
    // Входи й відповіді показуємо лише для наборів, які й так відкриті.
    if (set !== 'holdout') entry.failures = failed.map(({ item, actual, mutated }) => ({ ...item, actual, mutated }));
    rejected(`${set}: порушено ${requirements(failed)}`);
  });
  suite('public', PUBLIC);
  if (open) suite('open', OPEN); else suite('holdout', HOLDOUT);
  if (!manifest) notEarned('без freeze публічні приклади не перевірено, успіх не доведено');
}

const [command, target, flag, ...rest] = process.argv.slice(2);
const commands = {
  author: target === undefined && author,
  recover: target && flag === undefined && (() => recover(target)),
  freeze: target && flag === undefined && (() => freeze(target)),
  red: target === undefined && red,
  check: target && !target.startsWith('--') && [undefined, '--open'].includes(flag) && !rest.length && (() => check(target, flag === '--open'))
};
const action = Object.hasOwn(commands, command ?? '') && commands[command];
if (!action) {
  console.error(USAGE);
  process.exitCode = 1;
} else {
  try {
    action();
    report.status = 'CHECKS_PASSED';
  } catch (error) {
    report.status = error instanceof Halt ? error.status : 'NOT_EARNED';
    report.reason = error instanceof Halt ? error.message : `збій контролера: ${error.code ?? error.name}`;
  }
  mkdirSync(join(root, 'runs/snake'), { recursive: true });
  const path = join(root, 'runs/snake', `${report.id}.json`);
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  console.log(report.status, report.stages.map(({ name, status }) => `${name} ${status}`).join(' · '));
  if (report.reason) console.log(report.reason);
  console.log(path);
  if (report.status !== 'CHECKS_PASSED') process.exitCode = 1;
}
