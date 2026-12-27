// Runs the checks and counts failed attempts. From homework/:
//   node factory/hooks/attempts.mjs run US-001 unit-tests [-- <options for the test command>]
//   node factory/hooks/attempts.mjs status
//   node factory/hooks/attempts.mjs reset --answer "<the human's words>"   (main chat only)
// The commands come from factory/checks.json. See factory/rules/escalation.md.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { FACTORY, LIMIT, load, openReviewFails, reached, save } from './attempts-state.mjs';
import { WORKSPACE, print, redact } from './shared.mjs';

const CHECKS = ['eslint', 'typecheck', 'unit-tests', 'build'];
const APP = join(WORKSPACE, 'alerts-statistic');
// Problems with the machine or the setup, not with the code.
const ENVIRONMENT = /\b(EADDRINUSE|EACCES|EPERM|EBUSY|ENOSPC|ENOMEM|EMFILE|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|ERR_MODULE_NOT_FOUND)\b|JavaScript heap out of memory|command not found|is not recognized as an internal or external command|npx canceled due to missing packages|could not determine executable to run/i;

function stop(message) {
  process.stderr.write(`${message}\n`);
  process.exit(64);
}

const plain = (text) => String(text).replace(/\u001b\[[0-9;]*m/g, '');
// The log is public, so it leaves out where the workspace is on this computer.
const local = (text) => text.replaceAll(`${WORKSPACE}\\`, '').replaceAll(`${WORKSPACE.replaceAll('\\', '/')}/`, '');
const cell = (text, max = 300) => {
  const line = redact(local(plain(text))).replace(/\s+/g, ' ').trim();
  return (line.length > max ? `${line.slice(0, max)}…` : line).replaceAll('\\', '\\\\').replaceAll('|', '\\|') || '-';
};

function log(row) {
  const file = join(FACTORY, 'logs', 'failures.md');
  mkdirSync(dirname(file), { recursive: true });
  if (!existsSync(file)) appendFileSync(file, '# Failures\n\n| Time (UTC) | Story | Story hash | Task | Attempt | Command | Error |\n| --- | --- | --- | --- | --- | --- | --- |\n');
  appendFileSync(file, `| ${[new Date().toISOString(), ...row].map((c) => cell(c)).join(' | ')} |\n`);
}

function readReport(path) {
  if (!path || !existsSync(path)) return null;
  try {
    const report = JSON.parse(readFileSync(path, 'utf8'));
    return Array.isArray(report.testResults) ? report : null;
  } catch {
    return null;
  }
}

function run([story, check, ...rest]) {
  if (!/^US-\d+$/.test(story ?? '') || !CHECKS.includes(check)) stop(`Usage: attempts.mjs run US-<number> <${CHECKS.join('|')}> [-- <options>]`);
  const storyFile = join(FACTORY, 'stories', `${story}.md`);
  if (!existsSync(storyFile)) stop(`There is no story file for ${story}.`);
  const storyHash = createHash('sha256').update(readFileSync(storyFile)).digest('hex').slice(0, 12);

  const extra = rest[0] === '--' ? rest.slice(1) : rest;
  if (extra.length && check !== 'unit-tests') stop('Only unit-tests takes extra options: a partial run of another check could hide a failure.');
  if (extra.some((x) => /["%&|<>^$`\r\n]/.test(x))) stop('An option contains a character that is not allowed: " % & | < > ^ $ `');

  const config = join(FACTORY, 'checks.json');
  const settings = existsSync(config) ? JSON.parse(readFileSync(config, 'utf8'))[check] : null;
  if (!settings?.command) stop(`factory/checks.json has no command for ${check}. The Architect-agent adds it.`);
  if (check === 'unit-tests' && !settings.report) stop('unit-tests needs a "report" path in factory/checks.json.');

  const state = load();
  const over = reached(state);
  if (over.length) stop(`The limit of ${LIMIT} failed attempts is reached: ${over.map((t) => t.task).join('; ')}. Ask the human.`);

  const report = settings.report && join(APP, settings.report);
  if (report) rmSync(report, { force: true });
  const command = [settings.command, ...extra.map((x) => (/^[\w./:=@,-]+$/.test(x) ? x : `"${x}"`))].join(' ');
  const result = spawnSync(command, { cwd: APP, shell: true, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  print(output);
  const passed = result.status === 0;

  const summary = [];
  const fail = (task, error) => {
    state.counts[task] = (state.counts[task] ?? 0) + 1;
    log([story, storyHash, task, `${state.counts[task]} of ${LIMIT}`, command, error]);
    summary.push(`failed, attempt ${state.counts[task]} of ${LIMIT}: ${task}`);
  };
  const pass = (task) => {
    if (task in state.counts) state.counts[task] = 0;
  };

  const whole = `${story} ${check}`;
  const results = check === 'unit-tests' ? readReport(report) : null;
  let explained = false;
  for (const file of results?.testResults ?? []) {
    const path = relative(WORKSPACE, file.name).replaceAll('\\', '/');
    const tests = file.assertionResults ?? [];
    const loading = `${path} (the file could not run)`;
    if (file.status === 'failed' && !tests.some((t) => t.status === 'failed')) {
      explained = true;
      fail(loading, file.message || 'no message');
    } else pass(loading);
    for (const t of tests) {
      const task = `${path} > ${[...(t.ancestorTitles ?? []), t.title].join(' > ')}`;
      if (t.status === 'passed') state.counts[task] = 0;
      if (t.status !== 'failed') continue;
      explained = true;
      if (task in state.counts) fail(task, t.failureMessages?.[0] ?? 'no message');
      else {
        // The first run of a new test is its red run.
        state.counts[task] = 0;
        summary.push(`red run, not counted: ${task}`);
      }
    }
  }

  if (passed && (check !== 'unit-tests' || results)) pass(whole);
  else if (explained) pass(whole);
  else if (!results && !passed && (result.error || ENVIRONMENT.test(output))) {
    log([story, storyHash, whole, 'not counted (environment)', command, result.error?.message ?? output.match(new RegExp(`.*(?:${ENVIRONMENT.source}).*`, 'i'))?.[0] ?? '']);
    summary.push('environment failure, not counted');
  } else fail(whole, passed ? 'the command passed but wrote no test report' : local(plain(output)).trim().slice(-300) || `exit code ${result.status}`);

  save(state);
  const now = reached(state);
  print(`\n[attempts] ${whole}: ${passed ? 'passed' : `exit code ${result.status}`}\n${summary.map((s) => `[attempts] ${s}\n`).join('')}`);
  if (now.length) print(`[attempts] LIMIT REACHED: ${now.map((t) => t.task).join('; ')}. Stop and report to the human.\n`);
  process.exit(passed ? (summary.some((s) => s.startsWith('failed')) ? 1 : 0) : result.status || 1);
}

function status() {
  const state = load();
  const lines = Object.entries(state.counts).filter(([, n]) => n > 0).map(([task, n]) => `${n} of ${LIMIT}: ${task}`);
  for (const [story, ids] of Object.entries(openReviewFails(state))) lines.push(`${ids.length} of ${LIMIT}: ${story} external review`);
  print(`${lines.join('\n') || 'No failed attempts are being counted.'}\n`);
}

function reset(args) {
  const answer = args[0] === '--answer' ? args.slice(1).join(' ').trim() : '';
  if (!answer) stop('Usage: attempts.mjs reset --answer "<the human\'s words>"');
  const state = load();
  const tasks = reached(state);
  if (!tasks.length) stop('Nothing has reached the limit, so there is nothing to reset.');
  const fails = openReviewFails(state);
  for (const { task } of tasks) {
    if (task in state.counts) state.counts[task] = 0;
    const story = /^(US-\d+) external review$/.exec(task)?.[1];
    if (story) state.settledReviews.push(...fails[story]);
    log([/^US-\d+/.exec(task)?.[0] ?? '-', '-', task, 'reset by the human', '-', answer]);
  }
  save(state);
  print(`Reset: ${tasks.map((t) => t.task).join('; ')}\n`);
}

const [action, ...args] = process.argv.slice(2);
if (action === 'run') run(args);
else if (action === 'status') status();
else if (action === 'reset') reset(args);
else stop('Usage: attempts.mjs run | status | reset');
