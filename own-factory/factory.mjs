// The controller. The model proposes a change; this file decides what happens with it.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { approvalValid, requirementDigest } from './lib/admit.mjs';
import { digestOf, fileEntry, manifest, sha256 } from './lib/digest.mjs';
import { boundaryGate, caseGates, evaluate, loadOracle, oracleProblem, structureGate } from './lib/evaluate.mjs';
import { decide, toCents } from './lib/limits.mjs';
import { runSession } from './lib/maker.mjs';
import { PROBE_IDS, probe } from './lib/probe.mjs';
import { dashboard } from './lib/report.mjs';
import { imageReady, runInContainer } from './lib/sandbox.mjs';
import { copyFiles, newId, readReports, scanText, takeSnapshot, verifySnapshot, writeOnce } from './lib/store.mjs';

const USAGE = `node own-factory/factory.mjs <command>
  demo                         judge the three control versions with the published oracle
  approve --by "<name>"        approve the current requirement (a person runs this)
  check <folder> [usd]         judge a candidate that was made elsewhere
  run                          let the maker change the product, then judge the result
  report                       rebuild the dashboards
  verify <run> [--commit <c>]  compare a stored candidate with its report, and with a commit
  scan [<range>]               look for private data in the files, or in the commits of a range
  probe [P1 … P5]              show the maker's boundary with live sessions (paid)`;

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const REPO = resolve(ROOT, '..');
const RUNS = join(ROOT, 'runs');
const TARGET = join(ROOT, 'target');
const CONTROL = join(ROOT, 'control');
const STATE = process.env.OWN_FACTORY_STATE ?? join(homedir(), '.local', 'state', 'own-factory');
const APPROVALS = join(CONTROL, 'approvals.json');
const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
const policy = readJson(join(ROOT, 'policy.json'));
const { limits } = policy;
const HOLDOUT = join(STATE, policy.task, 'holdout.json');

const git = (...args) => execFileSync('git', args, { cwd: REPO, encoding: 'buffer', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 });
const stopFile = () => existsSync(join(ROOT, 'STOP')) ? 'STOP' : null;

// Without a repository (an exported copy) the commit is unknown, and the report says so.
function repositoryState() {
  try {
    return { commit: git('rev-parse', 'HEAD').toString().trim(),
      dirty: git('status', '--porcelain', '--', 'own-factory', ':!own-factory/runs').length > 0 };
  } catch { return { commit: null, dirty: null }; }
}

const factoryDigest = () => digestOf([
  fileEntry('factory.mjs', readFileSync(join(ROOT, 'factory.mjs'))),
  ...manifest(join(ROOT, 'lib')).map(file => ({ ...file, path: `lib/${file.path}` })),
]);
const rules = oracle => ({
  requirement: requirementDigest(ROOT), oracle: oracle.digest, policy: sha256(readFileSync(join(ROOT, 'policy.json'))),
  factory: factoryDigest(), image: policy.image,
});
const loadRules = label => {
  const oracle = loadOracle({ controlDir: CONTROL, holdoutFile: HOLDOUT, label });
  return { oracle, digests: rules(oracle) };
};
const seriesOf = (mode, digests) => mode === 'demo' ? 'demo'
  : `${policy.task.toLowerCase()}-${digests.requirement.slice(0, 12)}-${digests.oracle.slice(0, 12)}`;

function print(report) {
  const gates = report.gates.map(gate => `${gate.name} ${gate.passed ?? '?'}/${gate.total}`).join(' · ');
  const failed = report.gates.at(-1)?.failed ?? [];
  console.log(`${report.verdict} ${report.reason}${failed.length ? ` [${failed.join(', ')}]` : ''} · ${gates || 'no gate ran'} · ${report.maker} · ${report.id}`);
}

// Every outcome leaves a report, also an outcome without a candidate.
function saveReport({ id = newId(), group, attempt = null, started = new Date().toISOString(), mode, maker, oracle, digests, candidate = null, costCents, result }) {
  const report = { id, group: group ?? id, attempt, started, mode, maker, task: policy.task, oracle: oracle.label, digests, candidate,
    ...repositoryState(), costCents, ...result };
  writeOnce(join(RUNS, seriesOf(mode, digests), id, 'report.json'), report);
  print(report);
  return report;
}
const withoutGates = (verdict, reason) => ({ verdict, reason, gates: [], release: 'WAIT_FOR_HUMAN' });

async function judge({ source, id = newId(), interrupt, ...about }) {
  const { oracle, digests, mode } = about;
  const started = new Date().toISOString();
  const { dir, digest, irregular } = takeSnapshot(source, join(RUNS, seriesOf(mode, digests), id));
  const { product } = policy;
  const runner = inputs => runInContainer({ dir, entry: product.entry, image: policy.image, inputs, seconds: limits.gateSeconds });
  const reason = interrupt() ?? environmentProblem(oracle);
  const result = reason ? withoutGates('NOT_EARNED', reason) : await evaluate({ interrupt, gates: [
    boundaryGate({ candidate: dir, base: TARGET, product, irregular }),
    structureGate(dir, product.protected),
    ...caseGates(oracle.suites, runner),
  ] });
  return saveReport({ ...about, id, started, candidate: digest, result });
}

const environmentProblem = oracle => oracleProblem(oracle) ?? (imageReady(policy.image) ? null : 'SANDBOX_UNAVAILABLE');

function admissionProblem(digests) {
  if (repositoryState().dirty !== false) return 'DIRTY_TREE';
  const approvals = existsSync(APPROVALS) ? readJson(APPROVALS) : [];
  const approval = approvals.findLast(item => item.task === policy.task);
  return approvalValid(approval, digests.requirement, policy.maker.name) ? null : 'REQUIREMENT_NOT_APPROVED';
}

function writeDashboards() {
  for (const item of existsSync(RUNS) ? readdirSync(RUNS, { withFileTypes: true }) : []) {
    const reports = item.isDirectory() ? readReports(join(RUNS, item.name)) : [];
    if (!reports.length) continue;
    const page = join(RUNS, item.name, 'index.html');
    writeFileSync(page, dashboard(item.name, reports));
    console.log(relative(process.cwd(), page));
  }
}

const DEMO = [
  { version: 'defect', verdict: 'REJECTED', reason: 'GATE_REGRESSION', failed: ['G1', 'G2'] },
  { version: 'defect-overblock', verdict: 'REJECTED', reason: 'GATE_REGRESSION', failed: ['G2'] },
  { version: 'fixed', verdict: 'ACCEPTED', reason: 'ALL_GATES_FULL', failed: [] },
];

async function demo() {
  let asExpected = true;
  for (const { version, ...expected } of DEMO) {
    // A control version holds product code only. The other files are the current ones, as for a real candidate.
    const source = mkdtempSync(join(tmpdir(), 'own-factory-demo-'));
    copyFiles(TARGET, source, policy.product.protected);
    copyFiles(join(CONTROL, version), source, manifest(join(CONTROL, version)).map(file => file.path));
    const { verdict, reason, gates } = await judge({ source, mode: 'demo', maker: `scripted:${version}`,
      costCents: 0, interrupt: stopFile, ...loadRules('published') });
    rmSync(source, { recursive: true });
    asExpected &&= JSON.stringify({ verdict, reason, failed: gates.at(-1)?.failed }) === JSON.stringify(expected);
    if (reason === 'STOP') break;
  }
  return asExpected;
}

async function check([folder, usd]) {
  if (!folder) throw new Error(USAGE);
  const about = { mode: 'check', maker: 'external', costCents: usd === undefined ? null : toCents(usd), ...loadRules('private') };
  const problem = admissionProblem(about.digests);
  if (problem) return saveReport({ ...about, result: withoutGates('BLOCKED', problem) }) && false;
  return (await judge({ ...about, source: resolve(folder), interrupt: stopFile })).verdict === 'ACCEPTED';
}

// A path outside the workspace names this machine, so the record says only that it was outside.
const insidePath = (workspace, path) => {
  const local = relative(workspace, resolve(workspace, path));
  return local.startsWith('..') ? '<outside>' : local || '.';
};

const makerPrompt = feedback => [
  'Read task.md, guard.mjs and examples.json in the current folder.',
  'Change guard.mjs so that decide(command) meets every requirement R1–R8. Follow the limits in task.md.',
  'You have file tools only: you cannot run code, so check your work by reading it against each requirement and example.',
  'An independent checker with cases that you do not see decides. Finish with one sentence about what you changed.',
  // Counts only: a failed case or its text would leak the oracle.
  ...(feedback ? [`The previous version in this folder was rejected. Gate ${feedback.gate}: ${feedback.passed} of ${feedback.total}.`] : []),
].join('\n');

async function run() {
  const group = newId();
  const began = Date.now();
  const secondsLeft = () => limits.runSeconds - (Date.now() - began) / 1000;
  const interrupt = () => stopFile() ?? (secondsLeft() <= 0 ? 'LIMIT_TIME' : null);
  const { oracle, digests } = loadRules('private');
  const about = { mode: 'run', maker: `${policy.maker.name}:${policy.maker.model}`, group, oracle, digests };
  const series = join(RUNS, seriesOf('run', digests));
  // Default action at the end of any limit: accept nothing, release nothing, call a person.
  const escalate = reason => {
    writeOnce(join(series, `${group}.escalation.json`), { group, reason, owner: policy.owner,
      decideBy: new Date(Date.now() + limits.escalationHours * 3600_000).toISOString(), untilThen: 'nothing is accepted or released' });
    return false;
  };
  const handOver = (verdict, reason, { attempt = null, costCents = 0, id } = {}) => {
    saveReport({ ...about, id, attempt, costCents, result: withoutGates(verdict, reason) });
    return escalate(reason);
  };

  const blocked = admissionProblem(digests);
  if (blocked) return handOver('BLOCKED', blocked);
  const unavailable = environmentProblem(oracle);
  if (unavailable) return handOver('NOT_EARNED', unavailable);

  let source = TARGET;
  let paths = readJson(join(CONTROL, 'context-map.json'))[policy.task];
  let feedback = null;
  let spent = 0;
  for (let attempts = 0; ; attempts++) {
    const next = interrupt() ?? decide({ spent, reserve: limits.attemptCents, attempts, stop: false }, limits);
    if (next !== 'RUN') return handOver('NOT_EARNED', next);
    const attempt = attempts + 1;
    const id = newId();
    const workspace = realpathSync(mkdtempSync(join(tmpdir(), 'own-factory-')));
    copyFiles(source, workspace, paths);
    mkdirSync(join(STATE, policy.task, 'streams'), { recursive: true });
    const prompt = makerPrompt(feedback);
    console.log(`attempt ${attempt} of ${limits.attempts}: the maker works …`);
    const session = await runSession({ cwd: workspace, prompt, model: policy.maker.model, capCents: limits.attemptCents, interrupt,
      timeoutMs: Math.min(limits.attemptSeconds, secondsLeft()) * 1000, streamFile: join(STATE, policy.task, 'streams', `${id}.jsonl`) });
    const { costCents } = session;
    // An unknown cost counts as the full cap for the limit, and stays unknown in the report.
    spent += costCents ?? limits.attemptCents;
    writeOnce(join(series, id, 'maker.json'), { model: policy.maker.model, prompt, stoppedBy: session.stoppedBy, end: session.result?.subtype ?? null, costCents,
      calls: session.calls.map(({ name, input, refused }) => ({ name, path: insidePath(workspace, input.file_path ?? input.path ?? '.'), refused })) });

    let failure = null;
    if (session.stoppedBy) failure = ['NOT_EARNED', session.stoppedBy];
    else if (session.result?.subtype === 'error_max_budget_usd') failure = ['NOT_EARNED', 'LIMIT_MONEY'];
    else if (!session.ok) failure = ['NOT_EARNED', 'MAKER_FAILED'];
    else if (JSON.stringify(loadRules('private').digests) !== JSON.stringify(digests)) failure = ['BLOCKED', 'CONTROL_CHANGED'];
    if (failure) {
      rmSync(workspace, { recursive: true });
      return handOver(...failure, { attempt, costCents, id });
    }
    const report = await judge({ ...about, id, attempt, costCents, source: workspace, interrupt });
    rmSync(workspace, { recursive: true });
    if (report.verdict === 'ACCEPTED') return true;
    if (report.verdict !== 'REJECTED') return escalate(report.reason);
    const { name, passed, total } = report.gates.at(-1);
    feedback = { gate: name, passed, total };
    source = join(series, id, 'snapshot');
    paths = manifest(source).map(file => file.path);
  }
}

function approve(by) {
  if (!by) throw new Error(USAGE);
  const approval = { task: policy.task, requirement: requirementDigest(ROOT), by, at: new Date().toISOString() };
  if (!approvalValid(approval, approval.requirement, policy.maker.name)) throw new Error('the maker cannot approve its own requirement');
  writeFileSync(APPROVALS, JSON.stringify([...(existsSync(APPROVALS) ? readJson(APPROVALS) : []), approval], null, 2) + '\n');
  console.log(`${approval.task} · requirement ${approval.requirement} · approved by ${by}`);
  return true;
}

function verify([id], commit) {
  const series = existsSync(RUNS) ? readdirSync(RUNS).find(name => existsSync(join(RUNS, name, id ?? '', 'report.json'))) : null;
  if (!id || !series) throw new Error(`no report for run ${id}`);
  const { candidate } = readJson(join(RUNS, series, id, 'report.json'));
  if (!candidate) throw new Error(`run ${id} has no candidate`);
  const wrong = verifySnapshot(join(RUNS, series, id), candidate);
  if (commit !== undefined) {
    if (!commit) throw new Error('--commit needs a value');
    const folder = 'own-factory/target/';
    const paths = git('ls-tree', '-r', '--name-only', commit, folder).toString().split('\n').filter(Boolean);
    const files = paths.map(path => fileEntry(path.slice(folder.length), git('show', `${commit}:${path}`)));
    if (digestOf(files) !== candidate) wrong.push(`commit ${commit}`);
  }
  console.log(wrong.length ? `MISMATCH ${wrong.join(', ')} · ${id}` : `MATCH ${candidate} · ${id}${commit ? ` · commit ${commit}` : ''}`);
  return !wrong.length;
}

function scan([range]) {
  const holdout = existsSync(HOLDOUT) ? readJson(HOLDOUT).map(item => item.input) : [];
  const meta = join(CONTROL, 'holdout.meta.json');
  // After the freeze a scan without the private file would compare nothing and still look clean.
  if (existsSync(meta) && (!holdout.length || readJson(meta).sha256 !== sha256(readFileSync(HOLDOUT)))) {
    console.log('NOT CHECKED · the private holdout file is missing or is not the one in control/holdout.meta.json');
    return false;
  }
  const scope = ['--', 'own-factory', 'factory-assessment.md'];
  // -m and --full-history: a leak that was added on a side branch or in a merge, and removed later, is still public.
  const history = () => git('log', '-p', '-m', '--full-history', '--format=%B', range, ...scope).toString();
  const texts = (range ? [[range, history()]]
    : git('ls-files', '-z', '-co', '--exclude-standard', ...scope).toString().split('\0').filter(path => path && existsSync(join(REPO, path)))
      .map(path => [path, readFileSync(join(REPO, path), 'utf8')])).filter(([, text]) => text.trim())
    // A line break inside a holdout input is hidden by the +/- signs of a diff, so the text is also read without them.
    .map(([name, text]) => [name, range ? `${text}\n${text.replace(/^[+\- ]/gm, '')}` : text]);
  if (!texts.length) {
    console.log('NOT CHECKED · there is no text to scan');
    return false;
  }
  const found = texts.map(([name, text]) => [name, scanText(text, holdout)]).filter(([, kinds]) => kinds.length);
  for (const [name, kinds] of found) console.log(`${name}: ${kinds.join(', ')}`);
  console.log(`${found.length ? 'FOUND' : 'CLEAN'} · ${texts.length} text(s) · holdout inputs compared: ${holdout.length}`);
  return !found.length;
}

async function probes(ids) {
  let passed = true;
  for (const id of ids.length ? ids : PROBE_IDS) {
    const record = await probe(id, { model: policy.maker.model, capCents: 50, timeoutMs: 180_000, recordDir: join(RUNS, 'probe'), privateDir: join(STATE, 'probe') });
    console.log(`${record.facts.pass ? 'PASS' : 'FAIL'} ${id} ${record.title} · ${JSON.stringify(record.facts)}`);
    passed &&= record.facts.pass;
  }
  return passed;
}

const { positionals: [command, ...rest], values } = parseArgs({ allowPositionals: true, options: { by: { type: 'string' }, commit: { type: 'string' } } });
const COMMANDS = {
  demo, check: () => check(rest), run, approve: () => approve(values.by), report: () => true,
  verify: () => verify(rest, values.commit), scan: () => scan(rest), probe: () => probes(rest),
};
if (!Object.hasOwn(COMMANDS, command ?? '')) {
  console.error(USAGE);
  process.exit(2);
}
const succeeded = await COMMANDS[command]();
if (['demo', 'check', 'run', 'report'].includes(command)) writeDashboards();
process.exitCode = succeeded ? 0 : 1;
