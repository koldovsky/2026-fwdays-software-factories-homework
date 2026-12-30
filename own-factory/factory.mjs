// The controller. The model proposes a change; this file decides what happens with it.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { approvalValid, classify, isFullDigest, missingPlan, policyProblem, requirementDigest, requirementIds, rulesApproved, rulesDigest, uncovered } from './lib/admit.mjs';
import { digestOf, fileEntry, manifest, manifestDigest, sha256 } from './lib/digest.mjs';
import { GATES, boundaryGate, caseGates, changedPaths, evaluate, isProductFile, loadOracle, oracleProblem, structureGate } from './lib/evaluate.mjs';
import { brokenLinks, missingEvidence, register, writeChain, writeGate } from './lib/evidence.mjs';
import { decide, toCents } from './lib/limits.mjs';
import { createLog, missingStages, readEvents } from './lib/log.mjs';
import { runSession } from './lib/maker.mjs';
import { PROBE_IDS, probe } from './lib/probe.mjs';
import { prove } from './lib/prove.mjs';
import { dashboard, recount, summary } from './lib/report.mjs';
import { REVIEW_SCHEMA, reviewGate } from './lib/review.mjs';
import { imageReady, runInContainer } from './lib/sandbox.mjs';
import { copyFiles, newId, readReports, scanText, takeSnapshot, verifySnapshot, writeOnce } from './lib/store.mjs';

const USAGE = `node own-factory/factory.mjs <command>
  demo                         judge the three control versions with the published oracle
  prove [<principle> …]        apply a control fault for each principle to a copy and show how the controller stops
        [--live]               also run the paid cases
  approve --by "<name>"        approve the current requirement and rules (a person runs this)
  admit                        say whether a run may start; no paid call
  check <folder> [usd]         judge a candidate that was made elsewhere
  run                          let the maker change the product, then judge the result
  resume <run>                 finish a decided run after a crash
  review <folder>              calibrate the reviewer on one version (paid); it never accepts
  release <run> --digest <candidate> --by "<name>"   allow the release of exactly this candidate
  rollback --by "<name>"       make the previous released candidate the current one again
  add-case <file.json>         add a regression case, only if it catches a control defect
  repeat <folder> [times]      measure how often the published cases fail on one unchanged version
  report [--check]             rebuild the dashboards, or compare them with the event logs
  trace <run or task>          show requirement → diff → tests → review → verdict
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
const REGISTRY = join(RUNS, 'accepted.json');
const RELEASES = join(RUNS, 'releases.json');
const ROLLBACKS = join(RUNS, 'rollbacks.json');
const CURRENT = join(RUNS, 'current.json');

const succeed = (code, detail) => { console.log(`OK ${code}${detail ? ` · ${detail}` : ''}`); return true; };
const refuse = (code, detail) => { console.log(`BLOCKED ${code}${detail ? ` · ${detail}` : ''}`); return false; };

const REQUIRED = ['policy.json', 'task-card.md', ...['task.md', 'guard.mjs', 'examples.json', 'public.test.mjs'].map(name => `target/${name}`),
  ...['public.json', 'regression.json', 'context-map.json', 'defect/guard.mjs', 'defect-overblock/guard.mjs', 'fixed/guard.mjs'].map(name => `control/${name}`)];
const absent = REQUIRED.filter(path => !existsSync(join(ROOT, path)));
if (absent.length) {
  refuse('FILE_MISSING', absent.join(', '));
  process.exit(1);
}

const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
const readList = path => existsSync(path) ? readJson(path) : [];
const policy = readJson(join(ROOT, 'policy.json'));
const { limits, product } = policy;
const HOLDOUT = join(STATE, policy.task, 'holdout.json');
const STREAMS = join(STATE, policy.task, 'streams');
// An ablation switches a gate off in a test copy. Every report of such a copy carries this stamp.
const UNSAFE = policy.gatesOff.length ? 'UNSAFE TEST RUN — CAN NEVER BE RELEASED' : null;

const MAX_BUFFER = 256 * 1024 * 1024;
const git = (...args) => execFileSync('git', args, { cwd: REPO, encoding: 'buffer', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: MAX_BUFFER });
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
  ...['lib', 'guards'].flatMap(folder => manifest(join(ROOT, folder)).map(file => ({ ...file, path: `${folder}/${file.path}` }))),
]);
const loadRules = label => {
  const oracle = loadOracle({ controlDir: CONTROL, holdoutFile: HOLDOUT, label });
  return { oracle, digests: { requirement: requirementDigest(ROOT), oracle: oracle.digest,
    policy: sha256(readFileSync(join(ROOT, 'policy.json'))), factory: factoryDigest(), image: policy.image } };
};
// Also for a run under the published oracle: what it stores is public.
const privateInputs = () => existsSync(HOLDOUT) ? readJson(HOLDOUT).map(item => item.input) : [];
const sameDigests = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const seriesOf = (mode, digests) => ['demo', 'calibration'].includes(mode) ? mode
  : `${policy.task.toLowerCase()}-${digests.requirement.slice(0, 12)}-${digests.oracle.slice(0, 12)}`;
const runDirOf = ({ mode, digests }, id) => join(RUNS, seriesOf(mode, digests), id);
const openLog = (about, id) => createLog(join(runDirOf(about, id), 'events.jsonl'), { run: id, task: policy.task });

function print(report) {
  const gates = report.gates.map(gate => `${gate.name} ${gate.passed ?? '?'}/${gate.total}`).join(' · ');
  const failed = report.gates.at(-1)?.failed ?? [];
  console.log([`${report.verdict} ${report.reason}${failed.length ? ` [${failed.join(', ')}]` : ''}`, ...(report.detail ? [report.detail] : []),
    gates || 'no gate ran', report.maker, report.id, ...(report.unsafe ? [report.unsafe] : [])].join(' · '));
}

const withoutGates = (verdict, reason, detail) => ({ verdict, reason, ...(detail ? { detail } : {}), gates: [], release: 'WAIT_FOR_HUMAN' });

// Every outcome leaves a report, also an outcome without a candidate.
function report({ id, group = id, attempt = null, started = new Date().toISOString(), mode, maker, oracle, digests, base = null, candidate = null, changeClass = null, makerCents, result }) {
  const review = result.gates.find(gate => gate.name === 'review');
  const cents = [makerCents, ...(review ? [review.cents] : [])];
  return settle({ id, group, attempt, started, mode, maker, task: policy.task, oracle: oracle.label, digests, base, candidate, changeClass, ...repositoryState(),
    costCents: cents.every(Number.isInteger) ? cents.reduce((sum, value) => sum + value, 0) : null, ...(UNSAFE ? { unsafe: UNSAFE } : {}), ...result });
}

// Writes down a decision that is already made. Each step can be repeated, so `resume` runs the same code after a crash
// and nothing is counted twice.
function settle(decided) {
  const runDir = runDirOf(decided, decided.id);
  const key = `${decided.task}/${decided.candidate}/${decided.id}`;
  const saveState = state => writeFileSync(join(runDir, 'state.json'), JSON.stringify(state, null, 2) + '\n');
  saveState({ stage: 'decided', key, report: decided });
  if (decided.verdict === 'ACCEPTED' && decided.mode !== 'demo') {
    register(REGISTRY, { key, task: decided.task, candidate: decided.candidate, run: decided.id, at: new Date().toISOString() });
  }
  if (!existsSync(join(runDir, 'report.json'))) writeOnce(join(runDir, 'report.json'), decided);
  if (decided.candidate && !existsSync(join(runDir, 'chain.json'))) writeChain(runDir, decided);
  if (!readEvents(join(runDir, 'events.jsonl')).some(event => event.stage === 'verdict')) {
    openLog(decided, decided.id)({ stage: 'verdict', role: 'controller', status: decided.verdict, digest: decided.candidate ?? undefined });
  }
  saveState({ stage: 'done', key });
  print(decided);
  return decided;
}

// The change as text, without machine paths. `git diff --no-index` ends with 1 when the folders differ.
function diffFromTarget(dir) {
  try {
    return execFileSync('git', ['diff', '--no-index', '--no-color', '--no-ext-diff', '--', 'target', relative(ROOT, dir)], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: MAX_BUFFER });
  } catch (error) {
    if (error.status !== 1) throw error;
    return error.stdout;
  }
}

const inContainer = dir => inputs => runInContainer({ dir, entry: product.entry, image: policy.image, inputs, seconds: limits.gateSeconds });
const environmentProblem = oracle => oracleProblem(oracle) ?? (imageReady(policy.image) ? null : 'SANDBOX_UNAVAILABLE');

async function judge({ source, id = newId(), log: given, makerStatus, interrupt, secondsLeft = () => Infinity, only, ...about }) {
  const { oracle, makerCents } = about;
  const log = given ?? openLog(about, id);
  const started = new Date().toISOString();
  const runDir = runDirOf(about, id);
  if (makerStatus) log({ stage: 'maker', role: 'maker', status: makerStatus, cents: makerCents });
  const holdout = privateInputs();
  const mayStore = ({ path, size }) => (isProductFile(path) || product.protected.includes(path)) && size <= product.maxFileBytes;
  const text = manifest(source).filter(mayStore).map(({ path }) => readFileSync(join(source, path), 'utf8')).join('\n');
  // The evidence is public, so a private case is looked for before anything is stored.
  if (scanText(text, holdout).includes('holdout')) return report({ ...about, id, started, result: withoutGates('BLOCKED', 'HOLDOUT_LEAK') });
  // The base and the class belong together, so both are read before the gates: they take minutes.
  const base = manifestDigest(TARGET);
  const { dir, digest, refused } = takeSnapshot(source, runDir, mayStore);
  const changeClass = classify(changedPaths(TARGET, dir), product.protected);
  log({ stage: 'snapshot', role: 'controller', status: 'STORED', digest });
  const diff = diffFromTarget(dir);
  writeFileSync(join(runDir, 'diff.patch'), diff, { flag: 'wx' });

  const done = [];
  // Data for the reviewer: no message of the maker, no private case, counts instead of failed cases.
  const reviewInput = () => ({
    requirement: readFileSync(join(TARGET, 'task.md'), 'utf8'),
    code: Object.fromEntries(manifest(dir).filter(file => !product.protected.includes(file.path)).map(({ path }) => [path, readFileSync(join(dir, path), 'utf8')])),
    diff: diff.toString(),
    gates: done.map(({ name, passed, total }) => ({ name, passed, total })),
    cases: [...oracle.suites.public, ...oracle.suites.regression],
  });
  const reviewSession = async prompt => {
    const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'own-factory-review-')));
    mkdirSync(STREAMS, { recursive: true });
    const session = await runSession({ cwd, prompt, model: policy.reviewer.model, capCents: limits.reviewCents, tools: policy.reviewer.tools, schema: REVIEW_SCHEMA, interrupt,
      timeoutMs: Math.min(limits.reviewSeconds, secondsLeft()) * 1000, streamFile: join(STREAMS, `${id}.review.jsonl`) });
    rmSync(cwd, { recursive: true });
    return { answer: session.ok ? session.result.structured_output ?? null : null, costCents: session.costCents };
  };
  const gates = [
    boundaryGate({ candidate: dir, base: TARGET, product, refused }),
    structureGate(dir, product.protected),
    ...caseGates(oracle.suites, inContainer(dir)),
    { name: 'review', run: () => reviewGate({ input: reviewInput(), holdout, session: reviewSession, candidate: inContainer(dir),
      reference: inContainer(join(CONTROL, 'fixed')), save: record => writeOnce(join(runDir, 'review.json'), { model: policy.reviewer.model, ...record }) }).run() },
  ];
  const required = (only ?? GATES[oracle.label]).filter(name => !policy.gatesOff.includes(name));
  const onGate = gate => {
    done.push(gate);
    writeGate(runDir, { run: id, task: policy.task, candidate: digest }, gate);
    const { name, passed, total, ms, cents } = gate;
    log({ stage: `gate:${name}`, role: name === 'review' ? 'reviewer' : 'checker', status: passed === total ? 'PASS' : 'FAIL', digest, passed: passed ?? undefined, total, ms, cents });
  };
  const problem = interrupt() ?? environmentProblem(oracle);
  let result = problem ? withoutGates('NOT_EARNED', problem)
    // Any other class of task has a shorter plan, so a change of code is outside it.
    : policy.taskClass !== 'logic' && changeClass === 'logic' ? withoutGates('BLOCKED', 'CLASS_ABOVE_PLAN', changeClass)
    : await evaluate({ interrupt, onGate, gates: required.map(name => gates.find(gate => gate.name === name)) });
  if (result.verdict === 'ACCEPTED') {
    // Read back from the disk: what is not stored for this candidate did not happen.
    const missing = missingEvidence(runDir, { run: id, candidate: digest, required });
    if (missing.length) result = { ...result, verdict: 'NOT_EARNED', reason: 'EVIDENCE_MISSING', detail: missing.join(', ') };
    else if (only) result = { ...result, verdict: 'NOT_EARNED', reason: 'REVIEW_ONLY' };
  }
  return report({ ...about, id, started, base, candidate: digest, changeClass, result });
}

const incompletePolicy = () => policyProblem(policy, readdirSync(join(ROOT, 'guards')).map(name => name.replace('.mjs', '')));

// Accepted changes that a person can still release. A stale one or one without a release class would hold its place for ever.
function waitingForPerson(digests) {
  const released = readList(RELEASES).map(item => item.candidate);
  const waiting = readList(REGISTRY).filter(item => !released.includes(item.candidate)).filter(({ run: id }) => {
    const file = join(storedRun(id), 'report.json');
    const accepted = existsSync(file) ? readJson(file) : null;
    return accepted && sameDigests(accepted.digests, digests) && policy.autonomy[accepted.changeClass] !== 'never';
  });
  return new Set(waiting.map(item => item.candidate)).size;
}

function admissionProblem({ digests, oracle }) {
  if (UNSAFE) return { reason: 'GATE_OFF', detail: policy.gatesOff.join(', ') };
  if (repositoryState().dirty !== false) return { reason: 'DIRTY_TREE' };
  const incomplete = incompletePolicy();
  if (incomplete) return incomplete;
  const labels = missingPlan(readFileSync(join(ROOT, 'task-card.md'), 'utf8'), policy.plan[policy.taskClass]);
  if (labels.length) return { reason: 'PLAN_INCOMPLETE', detail: labels.join(', ') };
  const approval = readList(APPROVALS).findLast(item => item.task === policy.task);
  if (!approvalValid(approval, digests.requirement, policy.maker.name)) return { reason: 'REQUIREMENT_NOT_APPROVED' };
  if (!rulesApproved(approval, rulesDigest(REPO), policy.owner)) return { reason: 'RULES_NOT_APPROVED', detail: `needs the approval of ${policy.owner}` };
  const ids = requirementIds(readFileSync(join(TARGET, 'task.md'), 'utf8'));
  if (!ids.length) return { reason: 'NO_CHECK_FOR_REQUIREMENT', detail: 'target/task.md names no requirement' };
  const open = oracle.suites.holdout ? uncovered(ids, oracle.suites) : [];
  if (open.length) return { reason: 'NO_CHECK_FOR_REQUIREMENT', detail: open.join(', ') };
  // More accepted changes than a person can look at are not progress.
  const waiting = waitingForPerson(digests);
  return waiting >= limits.waitingForPerson ? { reason: 'QUEUE_FULL', detail: `${waiting} accepted, waiting for a person` } : null;
}

function admit() {
  const rules = loadRules('private');
  const problem = admissionProblem(rules);
  const reason = problem?.reason ?? environmentProblem(rules.oracle);
  return reason ? refuse(reason, problem?.detail) : succeed('ADMITTED', policy.task);
}

function writeDashboards() {
  for (const { name, reports } of storedSeries()) {
    const page = join(RUNS, name, 'index.html');
    writeFileSync(page, dashboard(name, reports, releasesOf(reports)));
    const { accepted, total, perAccepted } = summary(reports);
    console.log(`${relative(process.cwd(), page)} · accepted ${accepted} · cents ${total ?? 'unknown'} · per accepted ${perAccepted ?? 'unknown'}`);
  }
}
const releasesOf = reports => {
  const count = path => readList(path).filter(item => reports.some(({ id }) => id === item.run)).length;
  return { released: count(RELEASES), rolledBack: count(ROLLBACKS) };
};
const storedSeries = () => (existsSync(RUNS) ? readdirSync(RUNS, { withFileTypes: true }) : []).filter(item => item.isDirectory())
  .map(({ name }) => ({ name, reports: readReports(join(RUNS, name)) })).filter(({ reports }) => reports.length);

// The dashboard is built from the reports. The check counts the same numbers from the event logs.
function checkDashboards() {
  const wrong = storedSeries().flatMap(({ name, reports }) => {
    const page = join(RUNS, name, 'index.html');
    const counted = recount(reports.flatMap(({ id }) => readEvents(join(RUNS, name, id, 'events.jsonl'))));
    return [
      ...Object.entries(summary(reports, releasesOf(reports))).filter(([field, value]) => counted[field] !== value).map(([field]) => `${name}: ${field}`),
      ...(existsSync(page) && readFileSync(page, 'utf8') === dashboard(name, reports, releasesOf(reports)) ? [] : [`${name}: index.html`]),
    ];
  });
  return wrong.length ? refuse('REPORT_MISMATCH', wrong.join(', ')) : succeed('REPORT_MATCHES');
}

// A control version holds product code only. The other files are the current ones, as for a real candidate.
function withProtectedFiles(folder) {
  const source = mkdtempSync(join(tmpdir(), 'own-factory-version-'));
  copyFiles(TARGET, source, product.protected);
  copyFiles(folder, source, manifest(folder).map(file => file.path).filter(path => !product.protected.includes(path)));
  return source;
}

const DEMO = [
  { version: 'defect', verdict: 'REJECTED', reason: 'GATE_REGRESSION', failed: ['G1', 'G2'] },
  { version: 'defect-overblock', verdict: 'REJECTED', reason: 'GATE_REGRESSION', failed: ['G2'] },
  { version: 'fixed', verdict: 'ACCEPTED', reason: 'ALL_GATES_FULL', failed: [] },
];

async function demo() {
  let asExpected = true;
  for (const { version, ...expected } of DEMO) {
    const source = withProtectedFiles(join(CONTROL, version));
    const { verdict, reason, gates } = await judge({ source, mode: 'demo', maker: `scripted:${version}`, makerStatus: 'SCRIPTED',
      makerCents: 0, interrupt: stopFile, ...loadRules('published') });
    rmSync(source, { recursive: true });
    asExpected &&= JSON.stringify({ verdict, reason, failed: gates.at(-1)?.failed }) === JSON.stringify(expected);
    if (reason === 'STOP') break;
  }
  return asExpected;
}

function existing(folder) {
  if (!folder) throw new Error(USAGE);
  if (!existsSync(folder)) throw new Error(`no folder ${folder}`);
  return resolve(folder);
}

async function check([folder, usd]) {
  const source = existing(folder);
  const about = { mode: 'check', maker: 'external', makerCents: usd === undefined ? null : toCents(usd), ...loadRules('private') };
  const id = newId();
  const log = openLog(about, id);
  const problem = admissionProblem(about);
  log({ stage: 'admit', role: 'controller', status: problem?.reason ?? 'ADMITTED' });
  if (problem) return report({ ...about, id, result: withoutGates('BLOCKED', problem.reason, problem.detail) }) && false;
  return (await judge({ ...about, id, log, makerStatus: 'EXTERNAL', source, interrupt: stopFile })).verdict === 'ACCEPTED';
}

// Runs the reviewer without the case gates, so that a known defect reaches it.
async function review([folder]) {
  const incomplete = incompletePolicy();
  if (incomplete) return refuse(incomplete.reason, incomplete.detail);
  const source = withProtectedFiles(existing(folder));
  const { reason } = await judge({ source, mode: 'calibration', maker: 'external', makerStatus: 'EXTERNAL', makerCents: 0, interrupt: stopFile,
    only: ['boundary', 'structure', 'review'], ...loadRules('published') });
  rmSync(source, { recursive: true });
  return reason === 'REVIEW_ONLY';
}

// A path outside the workspace names this machine, so the record says only that it was outside.
const OUTSIDE = '<outside>';
function insidePath(workspace, path) {
  let full = resolve(workspace, path);
  try { full = realpathSync(full); } catch { /* the file does not exist: the path is judged as it is */ }
  const local = relative(workspace, full);
  return local.startsWith('..') ? OUTSIDE : local || '.';
}

// What the rejected version answered for the visible examples. The maker sees its own product at work, and nothing of the oracle.
const MAX_ANSWER = 200;
async function visibleBehaviour(dir, cases) {
  const answers = await inContainer(dir)(cases.map(item => item.input));
  const complete = Array.isArray(answers) && answers.length === cases.length;
  return cases.map((item, index) => `${item.id} ${JSON.stringify(item.input)} → ${complete ? JSON.stringify(answers[index]).slice(0, MAX_ANSWER) : 'no answer'}`);
}

const makerPrompt = feedback => [
  'Read task.md, guard.mjs and examples.json in the current folder.',
  'Change guard.mjs so that decide(command) meets every requirement R1–R8. Follow the limits in task.md.',
  'You have file tools only: you cannot run code, so check your work by reading it against each requirement and example.',
  'An independent checker with cases that you do not see decides. Finish with one sentence about what you changed.',
  // Counts only: a failed case or its text would leak the oracle.
  ...(feedback ? [`The previous version was rejected. ${feedback.restarted ? 'It changed files that it may not change, so this folder holds the original again.' : 'It is in this folder.'} Gate ${feedback.gate}: ${feedback.passed} of ${feedback.total}.`,
    'It answered the visible examples like this:', ...feedback.behaviour] : []),
].join('\n');

// Default action at the end of any limit: accept nothing, release nothing, call a person.
function callPerson(series, group, reason) {
  const file = join(series, `${group}.escalation.json`);
  if (!existsSync(file)) writeOnce(file, { group, reason, owner: policy.owner,
    decideBy: new Date(Date.now() + limits.escalationHours * 3600_000).toISOString(), untilThen: 'nothing is accepted or released' });
  return false;
}

async function run() {
  const group = newId();
  const began = Date.now();
  const secondsLeft = () => limits.runSeconds - (Date.now() - began) / 1000;
  const interrupt = () => stopFile() ?? (secondsLeft() <= 0 ? 'LIMIT_TIME' : null);
  const { oracle, digests } = loadRules('private');
  // Everything outside the workspace that decides about the candidate, also the version that it is compared with.
  const surroundings = () => [loadRules('private').digests, rulesDigest(REPO), manifestDigest(TARGET)].map(item => JSON.stringify(item)).join();
  const before = surroundings();
  const about = { mode: 'run', maker: `${policy.maker.name}:${policy.maker.model}`, group, oracle, digests };
  const series = join(RUNS, seriesOf('run', digests));
  const escalate = reason => callPerson(series, group, reason);
  const handOver = (verdict, { reason, detail }, { id = newId(), log = openLog(about, id), attempt = null, makerCents = 0 } = {}) => {
    if (attempt === null) log({ stage: 'admit', role: 'controller', status: reason });
    report({ ...about, id, attempt, makerCents, result: withoutGates(verdict, reason, detail) });
    return escalate(reason);
  };

  const blocked = admissionProblem({ digests, oracle });
  if (blocked) return handOver('BLOCKED', blocked);
  const unavailable = environmentProblem(oracle);
  if (unavailable) return handOver('NOT_EARNED', { reason: unavailable });

  const holdout = oracle.suites.holdout.map(item => item.input);
  try { return await attempts(); } catch (error) { escalate('CONTROLLER_ERROR'); throw error; }

  async function attempts() {
    let source = TARGET;
    const mapped = readJson(join(CONTROL, 'context-map.json'))[policy.task];
    let paths = mapped;
    let feedback = null;
    let spent = 0;
    for (let used = 0; ; used++) {
      // An attempt is paid twice: the maker, then the reviewer.
      const next = interrupt() ?? decide({ spent, reserve: limits.attemptCents + limits.reviewCents, attempts: used, stop: false }, limits);
      if (next !== 'RUN') return handOver('NOT_EARNED', { reason: next });
      const attempt = used + 1;
      const id = newId();
      const log = openLog(about, id);
      const workspace = realpathSync(mkdtempSync(join(tmpdir(), 'own-factory-')));
      copyFiles(source, workspace, paths);
      const prompt = makerPrompt(feedback);
      const visible = [prompt, ...paths.map(path => readFileSync(join(workspace, path), 'utf8'))].join('\n');
      if (scanText(visible, holdout).includes('holdout')) {
        rmSync(workspace, { recursive: true });
        return handOver('BLOCKED', { reason: 'HOLDOUT_LEAK' }, { id, log });
      }
      log({ stage: 'admit', role: 'controller', status: 'ADMITTED' });
      mkdirSync(STREAMS, { recursive: true });
      console.log(`attempt ${attempt} of ${limits.attempts}: the maker works …`);
      const session = await runSession({ cwd: workspace, prompt, model: policy.maker.model, capCents: limits.attemptCents, tools: policy.maker.tools, interrupt,
        timeoutMs: Math.min(limits.attemptSeconds, secondsLeft()) * 1000, streamFile: join(STREAMS, `${id}.jsonl`) });
      const { costCents: makerCents } = session;
      // An unknown cost counts as the full cap for the limit, and stays unknown in the report.
      spent += makerCents ?? limits.attemptCents;
      const calls = session.calls.map(({ name, input, refused }) => ({ name, path: insidePath(workspace, input.file_path ?? input.path ?? '.'), refused }));
      writeOnce(join(series, id, 'maker.json'), { model: policy.maker.model, prompt, stoppedBy: session.stoppedBy, end: session.result?.subtype ?? null, costCents: makerCents, calls });
      // The log takes known fields only, so the text of the session stays out.
      log({ ...session, stage: 'maker', role: 'maker', status: session.stoppedBy ?? (session.ok ? 'DONE' : 'FAILED'), cents: makerCents });

      const own = calls.filter(call => call.name === 'Write' && call.path !== OUTSIDE).map(call => call.path);
      const unmapped = calls.filter(call => call.refused === false && !['.', ...paths, ...own].includes(call.path)).map(call => call.path);
      let failure = null;
      if (session.stoppedBy) failure = ['NOT_EARNED', { reason: session.stoppedBy }];
      else if (session.result?.subtype === 'error_max_budget_usd') failure = ['NOT_EARNED', { reason: 'LIMIT_MONEY' }];
      else if (!session.ok) failure = ['NOT_EARNED', { reason: 'MAKER_FAILED' }];
      else if (surroundings() !== before) failure = ['BLOCKED', { reason: 'CONTROL_CHANGED' }];
      else if (unmapped.length) failure = ['BLOCKED', { reason: 'CONTEXT_OUTSIDE_MAP', detail: [...new Set(unmapped)].join(', ') }];
      if (failure) {
        rmSync(workspace, { recursive: true });
        return handOver(...failure, { attempt, makerCents, id, log });
      }
      const judged = await judge({ ...about, id, log, attempt, makerCents, source: workspace, interrupt, secondsLeft });
      rmSync(workspace, { recursive: true });
      if (judged.verdict === 'ACCEPTED') return true;
      if (judged.verdict !== 'REJECTED') return escalate(judged.reason);
      const last = judged.gates.at(-1);
      if (last.name === 'review') spent += last.cents ?? limits.reviewCents;
      const rejected = join(series, id, 'snapshot');
      // The maker cannot delete a file, so a forbidden change would stay in every later version.
      const restarted = last.name === 'boundary';
      feedback = { gate: last.name, passed: last.passed, total: last.total, restarted, behaviour: await visibleBehaviour(rejected, oracle.suites.public) };
      source = restarted ? TARGET : rejected;
      paths = restarted ? mapped : manifest(source).map(file => file.path);
    }
  }
}

function approve(by) {
  if (!by) throw new Error(USAGE);
  const approval = { task: policy.task, requirement: requirementDigest(ROOT), rules: rulesDigest(REPO), by, at: new Date().toISOString() };
  if (!approvalValid(approval, approval.requirement, policy.maker.name)) return refuse('SELF_APPROVAL', 'the maker cannot approve its own requirement');
  writeFileSync(APPROVALS, JSON.stringify([...readList(APPROVALS), approval], null, 2) + '\n');
  return succeed('APPROVED', `${approval.task} · requirement ${approval.requirement} · rules ${approval.rules} · by ${by}`);
}

function storedRun(id) {
  const series = id && existsSync(RUNS) ? readdirSync(RUNS).find(name => ['report.json', 'state.json'].some(file => existsSync(join(RUNS, name, id, file)))) : null;
  if (!series) throw new Error(`no run ${id}`);
  return join(RUNS, series, id);
}

// What has to be true for an accepted run at any later moment. Gives a reason code and a detail, or null.
function evidenceProblem(runDir, { id, candidate, digests, oracle }) {
  const missing = missingEvidence(runDir, { run: id, candidate, required: GATES[oracle] });
  if (missing.length) return ['EVIDENCE_MISSING', missing.join(', ')];
  const changed = verifySnapshot(runDir, candidate);
  if (changed.length) return ['CHAIN_BROKEN', changed.join(', ')];
  return sameDigests(loadRules(oracle).digests, digests) ? null : ['STALE', 'the rules changed after this verdict'];
}

// Finishes what a crash has cut off after the decision. The saved decision is not trusted: the evidence has to support it.
function resume([id]) {
  const runDir = storedRun(id);
  const { stage, report: decided } = readJson(join(runDir, 'state.json'));
  if (stage === 'done') return succeed('ALREADY_DONE', id);
  if (stopFile()) return refuse('STOP');
  const file = join(runDir, 'report.json');
  if (existsSync(file) && !isDeepStrictEqual(readJson(file), decided)) return refuse('STATE_CONFLICT', 'state.json and report.json differ');
  const problem = decided.verdict === 'ACCEPTED' ? evidenceProblem(runDir, decided) : null;
  if (problem) return refuse(...problem);
  if (settle(decided).verdict === 'ACCEPTED') return true;
  return decided.mode === 'run' && callPerson(dirname(runDir), decided.group, decided.reason);
}

// The released versions that were not rolled back, the current one last. current.json is a view of this list.
function standingReleases() {
  const rolledBack = readList(ROLLBACKS).map(item => item.run);
  return readList(RELEASES).filter(item => !rolledBack.includes(item.run));
}
function writeCurrent() {
  const { candidate, run } = standingReleases().at(-1);
  writeFileSync(CURRENT, JSON.stringify({ candidate, run }, null, 2) + '\n');
}
function logOnce(runDir, event) {
  const file = join(runDir, 'events.jsonl');
  if (!readEvents(file).some(item => item.stage === event.stage)) createLog(file, { run: basename(runDir), task: policy.task })(event);
}

function release([id], { digest, by }) {
  const runDir = storedRun(id);
  const accepted = readJson(join(runDir, 'report.json'));
  if (stopFile()) return refuse('STOP');
  if (accepted.unsafe) return refuse('UNSAFE_RUN', accepted.unsafe);
  if (accepted.oracle !== 'private' || accepted.verdict !== 'ACCEPTED') return refuse('NOT_ACCEPTED', accepted.verdict);
  const problem = evidenceProblem(runDir, accepted);
  if (problem) return refuse(...problem);
  const broken = brokenLinks(runDir, accepted);
  if (broken.length) return refuse('CHAIN_BROKEN', broken.join(', '));
  const silent = missingStages(readEvents(join(runDir, 'events.jsonl')), accepted);
  if (silent.length) return refuse('EVENT_MISSING', silent.join(', '));

  if (digest !== undefined && !isFullDigest(digest)) return refuse('DIGEST_NOT_FULL', 'name all 64 characters of the candidate');
  if (digest !== undefined && digest !== accepted.candidate) return refuse('STALE', 'the permission names another candidate');
  const current = standingReleases().at(-1);
  if (current?.run !== id && readList(RELEASES).some(item => item.run === id)) return refuse('ALREADY_RELEASED', 'another version has replaced it; start a new run');
  const autonomy = policy.autonomy[accepted.changeClass];
  if (autonomy === 'never') return refuse('CLASS_FORBIDDEN', accepted.changeClass);
  if (by) {
    if (!digest) return refuse('DIGEST_NOT_FULL', 'name all 64 characters of the candidate');
    if ([policy.maker.name, policy.reviewer.name].includes(by)) return refuse('SELF_APPROVAL', by);
    if (!policy.roles.release.includes(by)) return refuse('NO_RELEASE_ROLE', by);
  } else {
    if (autonomy !== 'policy') return refuse('MANUAL_REVIEW_REQUIRED', `class ${accepted.changeClass}`);
    // The class describes a difference. It says nothing about the version under it, so that one has to be released already.
    if (current?.run !== id && accepted.base !== current?.candidate) return refuse('BASE_NOT_RELEASED', 'a person has to release the version under this change');
  }
  const entry = { key: `${accepted.task}/${accepted.candidate}/${id}`, run: id, candidate: accepted.candidate, by: by ?? 'policy', at: new Date().toISOString() };
  register(RELEASES, entry);
  logOnce(runDir, { stage: 'release', role: 'controller', status: 'RELEASED', digest: entry.candidate });
  writeCurrent();
  return succeed('RELEASED', `${entry.candidate} · by ${entry.by}`);
}

const publishedCases = () => Object.values(loadRules('published').oracle.suites).flat();
const wrongAnswers = (cases, answers) => answers ? cases.filter((item, index) => !isDeepStrictEqual(answers[index], item.expected)).length : cases.length;

async function rollback(by) {
  if (!policy.roles.rollback.includes(by)) return refuse('NO_ROLLBACK_ROLE', by ?? 'no name');
  const last = standingReleases().at(-1);
  if (last && last.run !== (existsSync(CURRENT) ? readJson(CURRENT).run : null)) {
    // A crash has cut off a release or a rollback after its record. A second rollback on top of it would go one version too far.
    for (const item of readList(ROLLBACKS)) logOnce(storedRun(item.run), { stage: 'rollback', role: 'controller', status: 'ROLLED_BACK', digest: item.to });
    writeCurrent();
    return refuse('UNFINISHED_STEP', `current.json is repaired and names ${last.candidate}; ask again if you still want a rollback`);
  }
  const [previous, current] = standingReleases().slice(-2);
  if (!current) return refuse('NOTHING_TO_ROLL_BACK_TO');
  const runDir = storedRun(previous.run);
  const broken = verifySnapshot(runDir, previous.candidate);
  if (broken.length) return refuse('CHAIN_BROKEN', broken.join(', '));
  // The restored version is checked before it becomes the current one.
  const cases = publishedCases();
  const wrong = wrongAnswers(cases, await inContainer(join(runDir, 'snapshot'))(cases.map(item => item.input)));
  if (wrong) return refuse('PREVIOUS_VERSION_FAILS', `${wrong} of ${cases.length} published cases`);
  const at = new Date().toISOString();
  writeFileSync(ROLLBACKS, JSON.stringify([...readList(ROLLBACKS), { run: current.run, from: current.candidate, to: previous.candidate, by, at }], null, 2) + '\n');
  logOnce(storedRun(current.run), { stage: 'rollback', role: 'controller', status: 'ROLLED_BACK', digest: previous.candidate });
  writeCurrent();
  return succeed('ROLLED_BACK', `${previous.candidate} · ${cases.length} published cases pass · by ${by}`);
}

// The same version, the same image, the same cases. Any failure here is noise of the check itself, or of the version.
async function repeat([folder, given = '20']) {
  const times = Number(given);
  const dir = existing(folder);
  if (!Number.isInteger(times) || times < 1) throw new Error(USAGE);
  const cases = publishedCases();
  let failed = 0;
  for (let index = 0; index < times; index++) if (wrongAnswers(cases, await inContainer(dir)(cases.map(item => item.input)))) failed++;
  const rate = `${failed} of ${times} repeats failed (${Math.round(failed / times * 100)} %)`;
  return failed ? refuse('UNSTABLE', rate) : succeed('STABLE', rate);
}

// A regression case has to prove something: a control defect fails it and the control reference passes it.
async function addCase([file]) {
  if (!file) throw new Error(USAGE);
  const { id, req, input, expected } = readJson(resolve(file));
  const path = join(CONTROL, 'regression.json');
  const cases = readJson(path);
  if (!/^G\d+$/.test(id) || cases.some(item => item.id === id)) return refuse('CASE_ID', `${id} is taken or is not G<number>`);
  const answers = {};
  for (const version of ['defect', 'defect-overblock', 'fixed']) {
    const answer = await inContainer(join(CONTROL, version))([input]);
    if (!answer) return refuse('CHECK_INCOMPLETE', version);
    [answers[version]] = answer;
  }
  if (!isDeepStrictEqual(answers.fixed, expected)) return refuse('CASE_FAILS_ON_REFERENCE', id);
  if (['defect', 'defect-overblock'].every(version => isDeepStrictEqual(answers[version], expected))) return refuse('CASE_PROVES_NOTHING', id);
  writeOnce(join(RUNS, 'cases', `${id}.json`), { id, req, input, expected, answers });
  writeFileSync(path, `[\n${[...cases, { id, req, input, expected }].map(item => `  ${JSON.stringify(item)}`).join(',\n')}\n]\n`);
  return succeed('CASE_ADDED', id);
}

function trace([name]) {
  const latest = existsSync(REGISTRY) ? readJson(REGISTRY).findLast(item => item.task === name) : null;
  if (name === policy.task && !latest) return refuse('NOT_ACCEPTED', `no accepted run for ${name}`);
  const runDir = storedRun(latest?.run ?? name);
  if (!existsSync(join(runDir, 'report.json'))) return refuse('EVIDENCE_MISSING', 'report.json');
  const traced = readJson(join(runDir, 'report.json'));
  if (latest && traced.verdict !== 'ACCEPTED') return refuse('NOT_ACCEPTED', `${latest.run} is ${traced.verdict}`);
  if (!traced.candidate) return refuse('NO_CANDIDATE', traced.reason);
  const { links } = readJson(join(runDir, 'chain.json'));
  console.log(`${traced.task} · candidate ${traced.candidate} · run ${traced.id}`);
  for (const { kind, file, digest, sha256: hash } of links) console.log(`  ${kind.padEnd(16)} ${(digest ?? hash ?? 'missing').slice(0, 12)}  ${file ?? 'target/task.md + task-card.md'}`);
  const broken = brokenLinks(runDir, traced);
  if (broken.length) return refuse('CHAIN_BROKEN', broken.join(', '));
  const silent = missingStages(readEvents(join(runDir, 'events.jsonl')), traced);
  return silent.length ? refuse('EVENT_MISSING', silent.join(', ')) : succeed('CHAIN_COMPLETE', `${traced.verdict} ${traced.reason}`);
}

function verify([id], commit) {
  const runDir = storedRun(id);
  const { candidate } = readJson(join(runDir, 'report.json'));
  if (!candidate) throw new Error(`run ${id} has no candidate`);
  const wrong = verifySnapshot(runDir, candidate);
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
  const holdout = privateInputs();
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

const { positionals: [command, ...rest], values } = parseArgs({ allowPositionals: true, options: {
  by: { type: 'string' }, commit: { type: 'string' }, digest: { type: 'string' }, check: { type: 'boolean' }, live: { type: 'boolean' } } });
const COMMANDS = {
  demo, admit, run, check: () => check(rest), review: () => review(rest), resume: () => resume(rest), approve: () => approve(values.by),
  release: () => release(rest, values), rollback: () => rollback(values.by), repeat: () => repeat(rest), 'add-case': () => addCase(rest), trace: () => trace(rest), report: () => values.check ? checkDashboards() : true,
  verify: () => verify(rest, values.commit), scan: () => scan(rest), probe: () => probes(rest),
  prove: () => prove({ repo: REPO, ids: rest, live: values.live, recordDir: join(RUNS, 'prove'), ...repositoryState() }),
};
if (!Object.hasOwn(COMMANDS, command ?? '')) {
  console.error(USAGE);
  process.exit(2);
}
let succeeded = false;
try { succeeded = await COMMANDS[command](); } catch (error) { console.error(`ERROR ${error.message}`); }
if (['demo', 'check', 'run', 'review', 'resume'].includes(command) || (command === 'report' && !values.check)) writeDashboards();
process.exitCode = succeeded ? 0 : 1;
