// A release is a separate step: a human permission for one candidate digest, an accepted
// report, and the same check once more. A stored report can only refuse a release.
// Each release has one numbered record, STARTED before the first byte is written. After an
// interruption every check runs again and the same record is finished.
// A permission is written only while the page on disk shows what the records give.
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import {
  Refusal, assertNotStopped, isHex, isName, isObject, isRelativePath, isText, isTime, loadControl,
  matches, readJson, treeDigest, walk, writeBytes, writeJson
} from './control.mjs';
import { checkCandidate, editable, insideRoot, readCandidate, stageProblem, stageRecord } from './check.mjs';
import { finishRecord, readAttempts, readLedger, startRecord } from './evidence.mjs';
import { runGates } from './gates.mjs';
import { assertPageCurrent, releasedDiffers } from './page.mjs';
import { assertPageCounts } from './page-check.mjs';

const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const PERMISSION = {
  schema: value => value === 1,
  requirement: isText,
  controlDigest: isHex,
  candidateDigest: isHex,
  allowedBy: isName,
  allowedAt: isTime
};
const permissionFile = root => join(root, 'permits', 'release.json');

export async function allowRelease(root, { candidateDigest, by }) {
  if (!isHex(candidateDigest) || !isName(by)) {
    throw new Refusal('PERMISSION_INVALID', 'a full candidate digest and a name of 1 to 90 characters are required');
  }
  assertNotStopped(root);
  const control = await loadControl(root);
  runGates('allow', { root, control });
  // Both before the write: the page on disk and the rendered one show the previous permission.
  assertPageCounts(root);
  await assertPageCurrent(root);
  const known = newestVerdict(root, control.controlDigest, candidateDigest);
  if (known?.verdict === 'REJECTED') throw new Refusal('NOT_ACCEPTED', `the record of this candidate under the current rules says ${known.reason}`);
  const permission = {
    schema: 1, requirement: control.policy.requirement, controlDigest: control.controlDigest,
    candidateDigest, allowedBy: by, allowedAt: new Date().toISOString()
  };
  const last = readLedger(join(root, 'released'), 'release').filter(record => record.state === 'FINISHED').at(-1);
  const altered = last !== undefined && releasedDiffers(root, last.candidateDigest, control.policy.editablePaths);
  writeJson(permissionFile(root), permission);
  // Remarks for the human, not part of the permission. `unshown`: the page holds no verdict of
  // this candidate under the current rules; `unearned`: its newest one is NOT_EARNED.
  return {
    ...permission,
    ...(known ? {} : { unshown: true }),
    ...(known?.verdict === 'NOT_EARNED' ? { unearned: known.reason } : {}),
    ...(altered ? { altered: true } : {})
  };
}

// The newest finished record of this candidate under these rules that the page is built from.
function newestVerdict(root, controlDigest, candidateDigest) {
  // A demo report is written only when its run has ended, so it carries no state field.
  const proof = join(root, 'proof');
  const demos = (existsSync(proof) ? readdirSync(proof) : []).filter(name => /^demo-[a-z0-9-]+\.json$/.test(name)).sort()
    .map(name => ({ ...readJson(join(proof, name)), state: 'FINISHED' }));
  return [...demos, ...readAttempts(root), ...readLedger(join(root, 'proof', 'released'), 'check')]
    .filter(record => record.state === 'FINISHED' && record.candidateDigest === candidateDigest && record.controlDigest === controlDigest)
    .reduce((found, record) => found === null || record.finishedAt > found.finishedAt ? record : found, null);
}

function readReport(path, control) {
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

function candidateOf(root, report, control) {
  const source = join(root, report.candidateDir);
  if (!existsSync(source)) throw new Refusal('CANDIDATE_MISSING', report.candidateDir);
  if (insideRoot(root, source) === null) throw new Refusal('REPORT_INVALID', 'candidateDir is outside the factory');
  const candidate = readCandidate(source, { base: control.base, ...control.policy });
  if (candidate.digest !== report.candidateDigest) throw new Refusal('CANDIDATE_DIGEST_MISMATCH', 'the candidate changed after the report');
  return { source, ...candidate };
}

function assertPermitted(root, control, candidateDigest) {
  const file = permissionFile(root);
  if (!existsSync(file)) throw new Refusal('PERMISSION_MISSING', 'permits/release.json');
  let permission;
  try { permission = readJson(file); } catch { throw new Refusal('PERMISSION_INVALID', 'permits/release.json'); }
  if (!matches(permission, PERMISSION) || permission.controlDigest !== control.controlDigest) {
    throw new Refusal('PERMISSION_INVALID', 'broken, or given for another control package');
  }
  if (permission.candidateDigest !== candidateDigest) throw new Refusal('RELEASE_DIGEST_MISMATCH', 'the permission is for another candidate');
  return permission;
}

// A link in released/ would make a release delete or write files somewhere else.
function assertPlainFolder(folder) {
  const found = lstatSync(folder, { throwIfNoEntry: false });
  if (found && (!found.isDirectory() || walk(folder).some(entry => !entry.regular))) {
    throw new Refusal('RECORD_INVALID', 'released/ holds a link or a special file');
  }
}

// Writes the candidate into released/ and reads it back.
function writeReleased(folder, files, editablePaths) {
  const present = () => existsSync(folder) ? walk(folder).filter(entry => editable(editablePaths, entry.path)) : [];
  for (const { path } of present()) if (!files.has(path)) rmSync(join(folder, path));
  for (const [path, bytes] of files) writeBytes(join(folder, path), bytes);
  const written = new Map(present().map(({ path }) => [path, readFileSync(join(folder, path))]));
  if (treeDigest(written) !== treeDigest(files)) throw new Refusal('CANDIDATE_DIGEST_MISMATCH', 'released/ differs from the candidate');
}

// The unfinished record to resume, or null. An unfinished record of older rules stays as a
// record and does not block.
function interruptedRelease(records, controlDigest, candidateDigest) {
  if (!records.every(record => isHex(record.controlDigest) && isHex(record.candidateDigest) && isTime(record.startedAt))) {
    throw new Refusal('RECORD_INVALID', 'a release record is incomplete');
  }
  const open = records.map((record, index) => ({ record, number: index + 1 }))
    .filter(({ record }) => record.state === 'STARTED' && record.controlDigest === controlDigest);
  if (open.some(({ record }) => record.candidateDigest !== candidateDigest)) {
    throw new Refusal('RELEASE_INCOMPLETE', 'the release of another candidate did not finish');
  }
  if (open.length) return open.at(-1);
  if (records.filter(record => record.state === 'FINISHED').at(-1)?.candidateDigest === candidateDigest) {
    throw new Refusal('ALREADY_RELEASED', 'this candidate is the released one');
  }
  return null;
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
  const { editablePaths } = control.policy;
  const files = new Map(walk(folder).filter(entry => editable(editablePaths, entry.path))
    .map(({ path }) => [path, readFileSync(join(folder, path))]));
  if (treeDigest(files) !== last.candidateDigest) {
    throw new Refusal('RECORD_INVALID', 'released/ differs from the last finished release record');
  }
  const ledger = join(root, 'proof', 'released');
  // A link here would make the record land outside the factory.
  for (const folder of [join(root, 'proof'), ledger]) {
    const found = lstatSync(folder, { throwIfNoEntry: false });
    if (found && !found.isDirectory()) throw new Refusal('RECORD_INVALID', 'proof/ or proof/released/ is not a folder');
  }
  const records = readLedger(ledger, 'check');
  const newest = records.at(-1);
  if (newest?.candidateDigest === last.candidateDigest && newest.controlDigest === control.controlDigest) return newest;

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

export async function release(root, reportPath, { contained = {} } = {}) {
  assertNotStopped(root);
  const control = await loadControl(root);
  runGates('release', { root, control });
  const report = readReport(isAbsolute(reportPath) ? reportPath : resolve(reportPath), control);
  if (report.verdict !== 'ACCEPTED') throw new Refusal('NOT_ACCEPTED', `the report says ${report.verdict}`);
  const candidate = candidateOf(root, report, control);
  const permission = assertPermitted(root, control, candidate.digest);

  const folder = join(root, 'released');
  assertPlainFolder(folder);
  const records = readLedger(folder, 'release');
  const interrupted = interruptedRelease(records, control.controlDigest, candidate.digest);

  const recheck = await checkCandidate({ root, source: candidate.source, role: 'release', dir: 'release', contained });
  const found = recheck.report;
  if (found.verdict === 'REJECTED') throw new Refusal('NOT_ACCEPTED', `the repeated check rejects it: ${found.reason}`);
  if (found.verdict !== 'ACCEPTED') throw new Refusal(found.reason, `the repeated check: ${found.detail}`);
  if (found.candidateDigest !== candidate.digest || found.controlDigest !== control.controlDigest) {
    throw new Refusal('CANDIDATE_DIGEST_MISMATCH', 'the repeated check saw other bytes or rules');
  }

  assertNotStopped(root);
  const number = interrupted?.number ?? records.length + 1;
  const record = {
    schema: 1, requirement: control.policy.requirement, controlDigest: control.controlDigest,
    candidateDigest: candidate.digest, report: report.runId,
    recheck: { verdict: found.verdict, groups: found.groups, finishedAt: found.finishedAt, isolation: found.isolation },
    allowedBy: permission.allowedBy, startedAt: interrupted?.record.startedAt ?? new Date().toISOString(), releasedAt: null,
    stages: found.stages
  };
  if (!interrupted) startRecord(folder, 'release', number, record);
  writeReleased(folder, candidate.files, control.policy.editablePaths);
  record.releasedAt = new Date().toISOString();
  record.stages = [...found.stages, stageRecord(recheck.report.runId, 'release', 'controller', 'passed', record.startedAt, record.releasedAt)];
  finishRecord(folder, 'release', number, record);
  return { number, record: { ...record, state: 'FINISHED' } };
}
