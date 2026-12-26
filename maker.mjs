import { spawn } from 'node:child_process';
import { reportAgentEvent } from './agent-progress.mjs';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

function findCodex() {
  return (process.env.PATH || '').split(delimiter).map(dir => join(dir, 'codex')).find(path => existsSync(path)) || 'codex';
}

const root = dirname(fileURLToPath(import.meta.url));
const runsRoot = resolve(root, 'runs/maker');
const isolatedCodexHome = resolve(runsRoot, 'codex-home');
const defaultCodexCli = findCodex();
const codexCli = process.env.CALC_FACTORY_CODEX_CLI || defaultCodexCli;
const [command] = process.argv.slice(2);

function ensureProfile() {
  mkdirSync(isolatedCodexHome, { recursive: true, mode: 0o700 });
  const config = join(isolatedCodexHome, 'config.toml');
  if (!existsSync(config)) writeFileSync(config, 'approval_policy = "never"\nsandbox_mode = "read-only"\n', { mode: 0o600 });
}

function environment() {
  const allowed = ['PATH', 'HOME', 'USER', 'TMPDIR', 'LANG', 'LC_ALL', 'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS'];
  const env = Object.fromEntries(allowed.filter(key => process.env[key]).map(key => [key, process.env[key]]));
  env.CODEX_HOME = isolatedCodexHome;
  return env;
}

function requireCli() {
  if (!existsSync(codexCli)) throw new Error(`Codex CLI not found. Set CALC_FACTORY_CODEX_CLI or add codex to PATH.`);
}

function login() {
  requireCli();
  ensureProfile();
  const child = spawn(codexCli, ['login', '--device-auth'], { env: environment(), stdio: 'inherit' });
  child.on('error', error => { console.error(error.message); process.exitCode = 1; });
  child.on('close', code => { if (code !== 0) process.exitCode = code ?? 1; });
}

function makeWorkspace(runDirectory, phase, approvedPlan = '') {
  const workspace = resolve(tmpdir(), `calc-maker-${randomUUID()}`);
  mkdirSync(workspace, { recursive: true, mode: 0o700 });
  const supplied = ['target/task.md', 'docs/CALC-001-handoff.md', 'target/projection.test.mjs'];
  for (const relative of supplied) {
    const destination = join(workspace, relative);
    mkdirSync(dirname(destination), { recursive: true });
    cpSync(resolve(root, relative), destination);
  }
  const instruction = phase === 'plan'
    ? [
      '# One-task Maker workspace',
      '',
      'This workspace contains only CALC-001 inputs and public tests.',
      'Do not inspect parent or sibling directories, other projects, private checker data, or user settings.',
      'This is planning-only: do not edit or create files. Return a plan and identify uncertainties.',
    ]
    : [
      '# One-task Maker workspace',
      '',
      'This workspace contains only CALC-001 inputs, public tests, and the approved plan.',
      'Do not inspect parent or sibling directories, other projects, private checker data, or user settings.',
      'Implement only the approved plan. You may create or edit only target/projection.mjs.',
      'Do not edit tests, task documents, or any other file. Do not run tests. Return a concise summary.',
    ];
  writeFileSync(join(workspace, 'AGENTS.md'), [
    ...instruction,
  ].join('\n') + '\n');
  if (phase === 'implement') {
    mkdirSync(join(workspace, 'docs'), { recursive: true });
    writeFileSync(join(workspace, 'docs/approved-plan.md'), approvedPlan);
  }
  writeFileSync(join(runDirectory, 'workspace.json'), JSON.stringify({ workspace, supplied }, null, 2));
  return workspace;
}

function runCli(args, prompt, outputPath, stderrPath) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(codexCli, args, { env: environment(), stdio: ['pipe', 'pipe', 'pipe'] });
    const out = [];
    const err = [];
    const timer = setTimeout(() => child.kill('SIGTERM'), 5 * 60 * 1000);
    const progress = { pending: '' };
    console.log('Maker · агент почав роботу');
    child.stdout.on('data', chunk => { out.push(chunk); reportAgentEvent(chunk, progress, 'Maker'); });
    child.stderr.on('data', chunk => err.push(chunk));
    child.on('error', error => { clearTimeout(timer); rejectRun(error); });
    child.on('close', code => {
      clearTimeout(timer);
      const stdout = Buffer.concat(out);
      const stderr = Buffer.concat(err);
      writeFileSync(outputPath, stdout);
      writeFileSync(stderrPath, stderr);
      if (code !== 0) rejectRun(new Error(`Codex exited with ${code}; see ${stderrPath}`));
      else resolveRun();
    });
    child.stdin.end(prompt);
  });
}

function usageFromEvents(eventsPath) {
  if (!existsSync(eventsPath)) return null;
  const totals = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, turns: 0 };
  for (const line of readFileSync(eventsPath, 'utf8').split('\n').filter(Boolean)) {
    try {
      const usage = JSON.parse(line)?.usage;
      if (!usage) continue;
      totals.inputTokens += usage.input_tokens || 0;
      totals.cachedInputTokens += usage.cached_input_tokens || 0;
      totals.outputTokens += usage.output_tokens || 0;
      totals.turns += 1;
    } catch {}
  }
  return totals.turns ? totals : null;
}

async function plan() {
  requireCli();
  ensureProfile();
  const id = `${new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-')}-${randomUUID().slice(0, 8)}`;
  const runDirectory = join(runsRoot, id);
  mkdirSync(runDirectory, { recursive: true });
  const workspace = makeWorkspace(runDirectory, 'plan');
  const prompt = [
    'You are Maker for CALC-001. Read target/task.md, docs/CALC-001-handoff.md, and target/projection.test.mjs.',
    'Return a concise implementation plan: algorithm, exact file to create, how each public test will be satisfied, and any ambiguity.',
    'Planning only. Do not edit or create files, do not use network search, and do not inspect outside this temporary workspace.',
    'The human has not approved implementation yet. Do not claim tests were run.',
  ].join('\n');
  writeFileSync(join(runDirectory, 'prompt.md'), prompt + '\n');
  const planPath = join(runDirectory, 'plan.md');
  const args = [
    'exec', '--json', '--ephemeral', '--no-read-memories', '--skip-git-repo-check',
    '--sandbox', 'read-only', '--web-search', 'disabled', '--cd', workspace,
    '--output-last-message', planPath, '-',
  ];
  try {
    const eventsPath = join(runDirectory, 'events.jsonl');
    const started = Date.now();
    await runCli(args, prompt, eventsPath, join(runDirectory, 'stderr.txt'));
    writeFileSync(join(runDirectory, 'status.json'), JSON.stringify({ id, phase: 'PLAN_READY', workspace, plan: planPath, usage: usageFromEvents(eventsPath), durationMs: Date.now() - started, finished: new Date().toISOString() }, null, 2));
    console.log('Maker · план готовий');
    console.log(readFileSync(planPath, 'utf8'));
    console.log(`Run ID: ${id}`);
  } catch (error) {
    writeFileSync(join(runDirectory, 'status.json'), JSON.stringify({ id, phase: 'PLAN_FAILED', workspace, error: error.message }, null, 2));
    throw error;
  }
}

async function implement(planId, feedbackLog = null) {
  requireCli();
  ensureProfile();
  if (!planId) throw new Error('Usage: node maker.mjs implement <approved-plan-run-id>');
  const planDirectory = join(runsRoot, planId);
  const planStatusPath = join(planDirectory, 'status.json');
  if (!existsSync(planStatusPath)) throw new Error(`Plan run not found: ${planId}`);
  const planStatus = JSON.parse(readFileSync(planStatusPath, 'utf8'));
  if (planStatus.phase !== 'PLAN_READY' || !existsSync(planStatus.plan)) {
    throw new Error(`Run ${planId} does not contain a ready plan`);
  }
  const approvedPlan = readFileSync(planStatus.plan, 'utf8');
  const id = `${new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-')}-${randomUUID().slice(0, 8)}`;
  const runDirectory = join(runsRoot, id);
  mkdirSync(runDirectory, { recursive: true });
  const workspace = makeWorkspace(runDirectory, 'implement', approvedPlan);
  if (feedbackLog) {
    if (!/^[\w.-]+\.log$/.test(feedbackLog)) throw new Error('Invalid public feedback log');
    const feedback = readFileSync(join(root, 'runs/dashboard/logs', feedbackLog), 'utf8')
      .replace(/(?:\/Users\/|\/home\/|\/var\/|\/private\/|\/tmp\/)[^\s"'<>]+/g, '[local path hidden]');
    cpSync(resolve(root, 'target/projection.mjs'), join(workspace, 'target/projection.mjs'));
    writeFileSync(join(workspace, 'docs/public-test-feedback.txt'), feedback.slice(0, 12000));
  }
  const prompt = [
    feedbackLog ? 'You are Maker repairing CALC-001 after a real public test failure. Read target/projection.mjs and docs/public-test-feedback.txt, then fix the reported defect.' : 'You are Maker implementing CALC-001. The human approved the plan in docs/approved-plan.md.',
    'Read target/task.md, docs/CALC-001-handoff.md, docs/approved-plan.md, and target/projection.test.mjs.',
    'Implement the approved plan by creating only target/projection.mjs.',
    'Do not change any other file. Do not run tests. Do not use network search or inspect outside this workspace.',
    'At the end, summarize the implementation and list the file changed. Do not claim tests were run.',
  ].join('\n');
  writeFileSync(join(runDirectory, 'prompt.md'), prompt + '\n');
  const resultPath = join(runDirectory, 'maker-result.md');
  const args = [
    'exec', '--json', '--ephemeral', '--no-read-memories', '--skip-git-repo-check',
    '--sandbox', 'workspace-write', '--web-search', 'disabled', '--cd', workspace,
    '--output-last-message', resultPath, '-',
  ];
  try {
    const eventsPath = join(runDirectory, 'events.jsonl');
    const started = Date.now();
    await runCli(args, prompt, eventsPath, join(runDirectory, 'stderr.txt'));
    writeFileSync(join(runDirectory, 'status.json'), JSON.stringify({ id, phase: 'MAKER_IMPLEMENTED', workspace, result: resultPath, approvedPlan: planId, ...(feedbackLog ? { repairOf: feedbackLog } : {}), usage: usageFromEvents(eventsPath), durationMs: Date.now() - started, finished: new Date().toISOString() }, null, 2));
    console.log(`Run ID: ${id}`);
    console.log('Звіт Maker-а · target/projection.mjs');
    console.log(readFileSync(resultPath, 'utf8'));
  } catch (error) {
    writeFileSync(join(runDirectory, 'status.json'), JSON.stringify({ id, phase: 'IMPLEMENT_FAILED', workspace, approvedPlan: planId, error: error.message, finished: new Date().toISOString() }, null, 2));
    throw error;
  }
}

if (command === 'login') login();
else if (command === 'plan') await plan();
else if (command === 'implement') await implement(process.argv[3]);
else if (command === 'repair') await implement(process.argv[3], process.argv[4] || (() => { throw new Error('Public feedback log required'); })());
else throw new Error('Usage: node maker.mjs login | plan | implement <approved-plan-run-id>');
