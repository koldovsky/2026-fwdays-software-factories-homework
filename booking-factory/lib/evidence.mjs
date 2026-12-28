// Records that are kept: ledgers of paid or one-time steps, and the published proof.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  Refusal, assertNotStopped, isHex, isObject, isRelativePath, isText, loadControl, matches, readJson, treeDigest, walk,
  writeBytes, writeJson
} from './control.mjs';
import { checkCandidate, editable, insideRoot, readCandidate, runDemo, stageProblem, versionOf } from './check.mjs';
import { qualify } from './qualify.mjs';

export { writeJson };

// Records <name>-1.json, <name>-2.json, ... without gaps. Nothing deletes or moves them.
export function readLedger(folder, name) {
  if (!existsSync(folder)) return [];
  const numbers = readdirSync(folder).filter(file => file.startsWith(`${name}-`) && file.endsWith('.json'))
    .map(file => {
      const number = file.slice(name.length + 1, -'.json'.length);
      if (!/^[1-9]\d*$/.test(number)) throw new Refusal('RECORD_INVALID', file);
      return Number(number);
    }).sort((left, right) => left - right);
  return numbers.map((number, index) => {
    const file = `${name}-${number}.json`;
    if (number !== index + 1) throw new Refusal('RECORD_INVALID', `gap before ${file}`);
    let record;
    try { record = readJson(join(folder, file)); } catch { throw new Refusal('RECORD_INVALID', file); }
    if (!isObject(record) || !['STARTED', 'FINISHED'].includes(record.state)) throw new Refusal('RECORD_INVALID', file);
    return record;
  });
}

const recordFile = (folder, name, number) => join(folder, `${name}-${number}.json`);

export const startRecord = (folder, name, number, record) =>
  writeJson(recordFile(folder, name, number), { ...record, state: 'STARTED' }, { flag: 'wx' });

// What a started record learns before it ends, so that a stop cannot lose it.
export const keepStarted = (folder, name, number, record) =>
  writeJson(recordFile(folder, name, number), { ...record, state: 'STARTED' });

export const finishRecord = (folder, name, number, record) =>
  writeJson(recordFile(folder, name, number), { ...record, state: 'FINISHED' });

// The ledger of paid executor attempts.
export const attemptLedger = root => [join(root, 'proof', 'executor'), 'attempt'];

// A ledger after a look at its whole folder: an entry that belongs to no record means that a
// record was renamed or removed, and then neither the count nor the cost can be trusted. An
// attempt may have a folder with the candidate it kept.
function wholeLedger(folder, name, keepsFolders) {
  const records = readLedger(folder, name);
  if (!existsSync(folder)) return records;
  const known = new Set(records.flatMap((record, index) => [`${name}-${index + 1}.json`, ...(keepsFolders ? [`${name}-${index + 1}`] : [])]));
  const odd = readdirSync(folder, { withFileTypes: true })
    .filter(entry => !known.has(entry.name) || entry.isDirectory() === entry.name.endsWith('.json'))
    .map(entry => entry.name);
  if (odd.length) throw new Refusal('RECORD_INVALID', `no record for: ${odd.sort().join(', ')}`);
  return records;
}

// A record says its own number, so that two of them cannot stand for one.
function numbered(records, field, name) {
  records.forEach((record, index) => {
    if (record[field] !== index + 1) throw new Refusal('RECORD_INVALID', `${name}-${index + 1}.json: not its number`);
  });
  return records;
}

export const readAttempts = root => numbered(wholeLedger(...attemptLedger(root), true), 'attempt', 'attempt');

// The ledger of paid review calls.
export const reviewLedger = root => [join(root, 'proof', 'review'), 'call'];

const OUTCOMES = ['CONFIRMED', 'DISPUTED', 'NOT_REPEATED'];
// A recorded finding is repeated as it stands, so it must be whole. `note` and `asExpected` are
// written with the repetition.
const isFinding = found => isObject(found) && found.input !== undefined && found.expected !== undefined &&
  typeof found.rule === 'string' && Number.isInteger(found.line) && typeof found.why === 'string' &&
  OUTCOMES.includes(found.outcome) && (found.note === undefined || typeof found.note === 'string') &&
  (found.asExpected === undefined || typeof found.asExpected === 'boolean');

// The candidates refused for a finding of this record, each under the control package of then.
const isRefutation = value => matches(value, { candidateDigest: isHex, controlDigest: isHex });

export function readReviews(root) {
  const records = numbered(wholeLedger(...reviewLedger(root), false), 'call', 'call');
  // Every reader takes a record from here; a damaged field must not reach one, where it would
  // throw, or read as "no finding", "nothing dropped" or another control package.
  for (const { call, findings, risks, dropped, settledUnder, refutes } of records) {
    // A started call may hold none of them.
    if ((findings !== undefined && !(Array.isArray(findings) && findings.every(isFinding))) ||
      (risks !== undefined && !(Array.isArray(risks) && risks.every(risk => typeof risk === 'string'))) ||
      (dropped !== undefined && !(Number.isInteger(dropped) && dropped >= 0)) ||
      (settledUnder !== undefined && !isHex(settledUnder)) ||
      (refutes !== undefined && !(Array.isArray(refutes) && refutes.every(isRefutation)))) {
      throw new Refusal('RECORD_INVALID', `call-${call}.json: its findings, risks, dropped, settledUnder or refutes are not of the recorded form`);
    }
  }
  return records;
}

// Whether a record of a review holds a defect that the controller confirmed.
export const confirmedIn = record => Array.isArray(record.findings) && record.findings.some(finding => finding?.outcome === 'CONFIRMED');

// The same, confirmed by a controller with this control package: the one of the call, or the one
// under which its findings were repeated for the first time.
export const confirmedUnder = (record, controlDigest) =>
  confirmedIn(record) && (record.settledUnder ?? record.controlDigest) === controlDigest;

// Whether the record notes a refusal of this candidate under this control package.
export const refutedIn = (record, candidateDigest, controlDigest) => (record.refutes ?? [])
  .some(one => one.candidateDigest === candidateDigest && one.controlDigest === controlDigest);

// Money spent on all paid attempts and review calls, failed ones included, per accepted change:
// one change is one version of the requirement with an accepted result of the real CLI in which
// no review confirmed a defect. The stand-in never counts. An unknown cost or nothing accepted
// gives no number, only the reason.
export function price(root) {
  // Unfinished records count: their cost is unknown.
  const real = (records, holder, what) => records.filter(record => {
    if (record.state !== 'FINISHED') return true;
    if (!['claude-code', 'stand-in'].includes(record[holder]?.kind)) {
      throw new Refusal('RECORD_INVALID', `${what} ${record[what === 'attempt' ? 'attempt' : 'call']} does not say which CLI ran`);
    }
    return record[holder].kind === 'claude-code';
  });
  const attempts = real(readAttempts(root), 'executor', 'attempt');
  const reviews = readReviews(root);
  const calls = real(reviews, 'reviewer', 'call');
  const costs = [...attempts.map(record => [record, 'executor']), ...calls.map(record => [record, 'reviewer'])]
    .map(([record, holder]) => record.state === 'FINISHED' && Number.isFinite(record[holder].costUsd) && record[holder].costUsd > 0
      ? record[holder].costUsd : null);
  const known = costs.every(cost => cost !== null);
  const verdictKey = (candidateDigest, controlDigest) => `${candidateDigest} ${controlDigest}`;
  const refuted = new Set(reviews.filter(record => record.state === 'FINISHED' && record.kind === 'candidate' && confirmedIn(record))
    .map(record => verdictKey(record.candidateDigest, record.settledUnder ?? record.controlDigest))
    .concat(reviews.flatMap(record => (record.refutes ?? []).map(one => verdictKey(one.candidateDigest, one.controlDigest)))));
  const accepted = new Set(attempts.filter(record => record.state === 'FINISHED' && record.verdict === 'ACCEPTED' &&
    !refuted.has(verdictKey(record.candidateDigest, record.controlDigest))).map(record => `${record.requirement} ${versionOf(record)}`)).size;
  const totalUsd = known ? costs.reduce((total, cost) => total + cost, 0) : null;
  const reason = !known ? 'COST_UNKNOWN' : accepted === 0 ? 'NO_ACCEPTED_CHANGES' : null;
  return { usd: reason ? null : totalUsd / accepted, reason, totalUsd, accepted, calls: attempts.length + calls.length, reviews: calls.length };
}

const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// A report of a check, or the record of an attempt, made under the current rules.
export function readReport(path, control) {
  if (!existsSync(path)) throw new Refusal('REPORT_MISSING', 'the report does not exist');
  let report;
  try { report = readJson(path); } catch { throw new Refusal('REPORT_INVALID', 'the report is not readable JSON'); }
  const valid = isObject(report) && report.schema === 1 && typeof report.runId === 'string' && RUN_ID.test(report.runId) &&
    isText(report.verdict) &&
    report.requirement === control.policy.requirement && isHex(report.candidateDigest) &&
    report.controlDigest === control.controlDigest && isRelativePath(report.candidateDir);
  if (!valid) throw new Refusal('REPORT_INVALID', 'a required field is missing, or the control digest is not the current one');
  if (report.adapter !== undefined) throw new Refusal('REPORT_INVALID', 'a report of another adapter releases nothing');
  const stages = stageProblem(report);
  if (stages) throw new Refusal('RECORD_INVALID', stages);
  return report;
}

// The candidate a report names, read again and compared with its digest.
export function candidateOf(root, report, control) {
  const source = join(root, report.candidateDir);
  if (!existsSync(source)) throw new Refusal('CANDIDATE_MISSING', report.candidateDir);
  if (insideRoot(root, source) === null) throw new Refusal('REPORT_INVALID', 'candidateDir is outside the factory');
  const candidate = readCandidate(source, { base: control.base, ...control.policy });
  if (candidate.digest !== report.candidateDigest) throw new Refusal('CANDIDATE_DIGEST_MISMATCH', 'the candidate changed after the report');
  return { source, ...candidate };
}

// A link in released/ would make a release delete or write files somewhere else.
export function assertPlainFolder(folder) {
  const found = lstatSync(folder, { throwIfNoEntry: false });
  if (found && (!found.isDirectory() || walk(folder).some(entry => !entry.regular))) {
    throw new Refusal('RECORD_INVALID', 'released/ holds a link or a special file');
  }
}

// The files of released/ that a candidate may change, which must be those of the release record.
export function releasedFiles(root, editablePaths, digest) {
  const folder = join(root, 'released');
  const files = new Map(walk(folder).filter(entry => editable(editablePaths, entry.path))
    .map(({ path }) => [path, readFileSync(join(folder, path))]));
  if (treeDigest(files) !== digest) throw new Refusal('RECORD_INVALID', 'released/ differs from the last finished release record');
  return files;
}

// The released code under the current rules, kept in proof/released/check-<n>.json. The same
// code under the same rules is checked once. Null before the first release; a check that earns
// no verdict is returned and leaves no record. `written` marks a record this call made.
export async function checkReleased(root, { contained = {} } = {}) {
  const folder = join(root, 'released');
  assertPlainFolder(folder);
  const last = readLedger(folder, 'release').filter(record => record.state === 'FINISHED').at(-1);
  if (!last) return null;
  const control = await loadControl(root);
  const files = releasedFiles(root, control.policy.editablePaths, last.candidateDigest);
  const ledger = join(root, 'proof', 'released');
  // A link here would make the record land outside the factory.
  for (const folder of [join(root, 'proof'), ledger]) {
    const found = lstatSync(folder, { throwIfNoEntry: false });
    if (found && !found.isDirectory()) throw new Refusal('RECORD_INVALID', 'proof/ or proof/released/ is not a folder');
  }
  const records = readLedger(ledger, 'check');
  const done = records.findLast(record => record.candidateDigest === last.candidateDigest && record.controlDigest === control.controlDigest);
  if (done) return done;

  // A copy, because released/ also holds the release records and changes with the next release.
  const source = join(root, 'runs', 'released', randomUUID(), 'source');
  for (const [path, bytes] of files) writeBytes(join(source, path), bytes, { flag: 'wx' });
  const { report, feedback } = await checkCandidate({ root, source, role: 'released', dir: 'released', contained });
  if (report.verdict === 'NOT_EARNED') return report;
  const attempt = readAttempts(root).find(record => record.candidateDigest === report.candidateDigest && record.candidateDir);
  const record = {
    ...report, candidateDir: attempt?.candidateDir ?? null, check: records.length + 1, state: 'FINISHED', feedback
  };
  writeJson(join(ledger, `check-${record.check}.json`), record, { flag: 'wx' });
  return { ...record, written: true };
}

// Everything `demo` needs from the repository, and nothing else.
const CLEAN_COPY = ['factory.mjs', 'lib', 'pack', 'permits/approval.json'];
const outcome = report => `${report.verdict} ${report.candidateDigest} ${report.controlDigest}`;
const failed = detail => new Refusal('CLEAN_COPY_FAILED', detail);

// Runs `demo` as a new process in an empty folder that holds only the listed files.
function cleanCopyDemo(root) {
  const copy = mkdtempSync(join(realpathSync(tmpdir()), 'factory-clean-'));
  try {
    for (const part of CLEAN_COPY) {
      if (!existsSync(join(root, part))) throw failed(`${part} is missing`);
      cpSync(join(root, part), join(copy, part), { recursive: true });
    }
    const child = spawnSync(process.execPath, [join(copy, 'factory.mjs'), 'demo'], { encoding: 'utf8', timeout: 120000, windowsHide: true });
    const runs = join(copy, 'runs', 'demo');
    const reports = existsSync(runs) ? walk(runs).filter(({ path }) => dirname(path) !== '.' && path.endsWith('/report.json')) : [];
    return { code: child.status, outcomes: reports.map(({ path }) => outcome(JSON.parse(readFileSync(join(runs, path), 'utf8')))).sort() };
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

const isPublished = file => file === 'drills.json' || (file.startsWith('demo-') && file.endsWith('.json'));

function removePublished(proof) {
  for (const file of existsSync(proof) ? readdirSync(proof) : []) {
    if (isPublished(file)) rmSync(join(proof, file));
  }
}

// Whether proof/ holds a complete passed run of the current digests with the same demo verdicts.
function holdsCurrent(proof, demo, drills) {
  try {
    const record = readJson(join(proof, 'drills.json'));
    return record.controlDigest === drills.controlDigest && record.factoryDigest === drills.factoryDigest &&
      record.failed === 0 && record.notRun === 0 && record.total === drills.total && record.passed === drills.total &&
      demo.results.every(result => outcome(readJson(join(proof, `demo-${result.version}.json`))) === outcome(result.report));
  } catch {
    return false;
  }
}

// Decides once, at the end. A failure or an error removes the published demo and drill results,
// so that no older passing result is left behind. When the only gap is what could not run on this
// machine and the published results are of these very files, nothing is changed. `publication` is
// 'written', 'kept' or 'removed'. The qualification has its own rule of keeping (lib/qualify.mjs).
export async function publishEvidence(root) {
  const { runDrills } = await import('./drills.mjs');
  assertNotStopped(root);
  const proof = join(root, 'proof');
  let demo;
  let drills;
  let qualification;
  try {
    const clean = cleanCopyDemo(root);
    demo = await runDemo(root);
    if (clean.code !== (demo.ok ? 0 : 1) || clean.outcomes.join() !== demo.results.map(result => outcome(result.report)).sort().join()) {
      throw failed('the demo of the clean copy differs from the demo here');
    }
    drills = await runDrills(root);
    qualification = await qualify(root);
  } catch (error) {
    removePublished(proof);
    throw error;
  }
  const agreed = demo.ok && drills.failed === 0 && qualification.passed;
  const skipped = qualification.versions.some(version => version.status === 'not-run-here');
  // Published results stay only while the record still holds what could not run here.
  const publication = !agreed ? 'removed' : drills.notRun === 0 && !skipped ? 'written'
    : holdsCurrent(proof, demo, drills) && (!skipped || qualification.kept) ? 'kept' : 'removed';
  const written = ['proof/qualification.json'];
  if (publication !== 'kept') removePublished(proof);
  let released = null;
  if (publication !== 'removed') {
    if (publication === 'written') {
      const publish = (name, value) => {
        writeJson(join(proof, name), value);
        written.push(`proof/${name}`);
      };
      for (const result of demo.results) publish(`demo-${result.version}.json`, result.report);
      publish('drills.json', drills);
    }
    // Last, and only after a run that is as expected. A refusal of the released code is a
    // recorded fact, not a failure here.
    released = await checkReleased(root);
    if (released?.written) written.push(`proof/released/check-${released.check}.json`);
  }
  return { agreed, publication, demo, drills, qualification, released, written };
}
