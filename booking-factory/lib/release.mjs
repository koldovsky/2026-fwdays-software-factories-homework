// A release is a separate step: a human permission for one candidate digest, an accepted
// report, a review of that candidate or a recorded decision to do without one, and the same
// check once more. A stored report can only refuse a release.
// Each release has one numbered record, STARTED before the first byte is written. After an
// interruption every check runs again and the same record is finished.
// A permission is written only while the page on disk shows what the records give.
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, rmSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  Refusal, assertNotStopped, isHex, isName, isText, isTime, loadControl, matches, readJson, treeDigest, walk, writeBytes,
  writeJson
} from './control.mjs';
import { checkCandidate, editable, stageRecord, versionOf } from './check.mjs';
import {
  assertPlainFolder, candidateOf, readAttempts, readLedger, readReport, readReviews, startRecord
} from './evidence.mjs';
import { runGates } from './gates.mjs';
import { assertPageCurrent, refreshPage, releasedDiffers } from './page.mjs';
import { assertPageCounts } from './page-check.mjs';
import { assertReviewed, droppedRefusal, reviewState, reviewerNow } from './review.mjs';

export { checkReleased } from './evidence.mjs';

// Why the human does without a review, in one line.
const isReason = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 200 && !/[\p{Cc}\p{Cf}]/u.test(value);
const isReview = value => matches(value, { call: found => Number.isInteger(found) && found > 0 }) || matches(value, { waived: isReason });

const PERMISSION = {
  schema: value => value === 1,
  requirement: isText,
  controlDigest: isHex,
  candidateDigest: isHex,
  review: isReview,
  allowedBy: isName,
  allowedAt: isTime
};
const permissionFile = root => join(root, 'permits', 'release.json');

function plainDirectory(folder, label) {
  if (!lstatSync(folder, { throwIfNoEntry: false })) mkdirSync(folder, { recursive: true });
  const entry = lstatSync(folder);
  if (!entry.isDirectory()) throw new Refusal('RECORD_INVALID', `${label} is not a plain directory`);
  return entry;
}

function sameDirectory(folder, original) {
  const current = lstatSync(folder, { throwIfNoEntry: false });
  return current?.isDirectory() && current.dev === original.dev && current.ino === original.ino &&
    current.birthtimeMs === original.birthtimeMs;
}

// A single local checkout can have only one permission or release operation in flight.
// A stopped process leaves the directory behind for the operator to clear.
async function withReleaseLock(root, operation) {
  assertNotStopped(root);
  const runs = join(root, 'runs');
  const parent = plainDirectory(runs, 'runs/');
  const lock = join(runs, 'release.lock');
  try {
    mkdirSync(lock);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Refusal('RELEASE_INCOMPLETE', 'runs/release.lock exists; wait for allow or release to finish, or see the recovery instructions');
  }
  const owner = lstatSync(lock);
  const stillOwned = () => sameDirectory(runs, parent) && sameDirectory(lock, owner);
  const assertLocked = () => {
    if (!stillOwned()) throw new Refusal('RELEASE_INCOMPLETE', 'the release lock changed during the operation');
  };
  try {
    return await operation(assertLocked);
  } finally {
    if (stillOwned()) rmdirSync(lock);
  }
}

// `waived` is the human's reason to release without a review. A defect that the controller
// confirmed cannot be waived. `contained` is where recorded findings are reproduced.
export async function allowRelease(root, { candidateDigest, by, waived }, { contained = {} } = {}) {
  if (!isHex(candidateDigest) || !isName(by)) {
    throw new Refusal('PERMISSION_INVALID', 'a full candidate digest and a name of 1 to 90 characters are required');
  }
  if (waived !== undefined && !isReason(waived)) {
    throw new Refusal('PERMISSION_INVALID', 'a reason to do without a review is 1 to 200 characters on one line');
  }
  return withReleaseLock(root, assertLocked => inspectPermission(root, { candidateDigest, by, waived }, contained, assertLocked));
}

async function inspectPermission(root, request, contained, assertLocked) {
  const control = await loadControl(root);
  runGates('allow', { root, control });
  // Both before the write: the page on disk and the rendered one show the previous permission.
  assertPageCounts(root, reviewerNow(control));
  await assertPageCurrent(root);
  return permit(root, control, request, contained, assertLocked).catch(async error => {
    // The repeat may have completed records of the review before the refusal: the page follows them.
    await refreshPage(root);
    throw error;
  });
}

// The decision of `allow` and the write of the permission.
async function permit(root, control, { candidateDigest, by, waived }, contained, assertLocked) {
  const { newest: known, refused } = verdictsOf(root, control.controlDigest, candidateDigest);
  if (refused) throw new Refusal('NOT_ACCEPTED', `a record of this candidate under the current rules says ${refused.reason}`);
  const found = await reviewState(root, control, candidateDigest, { contained, against: true, settles: true });
  if (found.confirmed.length) {
    throw new Refusal('REVIEW_FOUND_DEFECT', `review call ${found.confirmed[0].call} ${found.confirmed[0].how}`);
  }
  // A dropped finding comes first, so that no waiver is suggested that would be refused.
  if (found.valid === null && found.dropped.length) throw droppedRefusal(found.dropped);
  if (found.valid === null && waived === undefined) {
    throw new Refusal('REVIEW_MISSING', 'no valid review of this candidate; run one, or record why it is released without');
  }
  const review = found.valid === null ? { waived } : { call: found.valid };
  // Calls about this candidate that ended without a result, which the human should know of.
  const unusable = readReviews(root).filter(record => record.candidateDigest === candidateDigest && record.result === null)
    .map(({ call, reason, detail, answerFile }) => ({ call, reason, detail, answerFile }));
  const permission = {
    schema: 1, requirement: control.policy.requirement, controlDigest: control.controlDigest,
    candidateDigest, review, allowedBy: by, allowedAt: new Date().toISOString()
  };
  const releases = readLedger(join(root, 'released'), 'release');
  // Its permission is the only way to finish an interrupted release, so it is not replaced.
  if (releases.some(record => record.state === 'STARTED' && record.controlDigest === control.controlDigest &&
    record.candidateDigest !== candidateDigest)) {
    throw new Refusal('RELEASE_INCOMPLETE', 'the release of another candidate did not finish');
  }
  const last = releases.filter(record => record.state === 'FINISHED').at(-1);
  const altered = last !== undefined && releasedDiffers(root, last.candidateDigest, control.policy.editablePaths);
  // The reproductions can take minutes, in which the human may have stopped the factory.
  assertNotStopped(root);
  assertLocked();
  writeJson(permissionFile(root), permission);
  // Remarks for the human, not part of the permission. `unshown`: the page holds no verdict of
  // this candidate under the current rules; `unearned`: its newest one is NOT_EARNED.
  return {
    ...permission,
    ...(found.disputed.length ? { disputed: found.disputed } : {}),
    ...(found.dropped.length ? { dropped: found.dropped } : {}),
    ...(unusable.length ? { unusable } : {}),
    ...(found.risks.length ? { risks: found.risks } : {}),
    ...(waived !== undefined && found.valid !== null ? { waiverUnused: true } : {}),
    ...(known ? {} : { unshown: true }),
    ...(known?.verdict === 'NOT_EARNED' ? { unearned: known.reason } : {}),
    ...(altered ? { altered: true } : {})
  };
}

// The finished records of this candidate under these rules that the page is built from: the
// newest one, and any one that refuses it, however old.
function verdictsOf(root, controlDigest, candidateDigest) {
  // A demo report is written only when its run has ended, so it carries no state field.
  const proof = join(root, 'proof');
  const demos = (existsSync(proof) ? readdirSync(proof) : []).filter(name => /^demo-[a-z0-9-]+\.json$/.test(name)).sort()
    .map(name => ({ ...readJson(join(proof, name)), state: 'FINISHED' }));
  const records = [...demos, ...readAttempts(root), ...readLedger(join(root, 'proof', 'released'), 'check')]
    .filter(record => record.state === 'FINISHED' && record.candidateDigest === candidateDigest && record.controlDigest === controlDigest);
  return {
    newest: records.reduce((found, record) => found === null || record.finishedAt > found.finishedAt ? record : found, null),
    refused: records.find(record => record.verdict === 'REJECTED') ?? null
  };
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

// Check every existing component below released/. Missing directories will be created on
// their nearest existing parent's device. An old editable file may itself become a directory.
function assertReleaseDevice(device, destination, paths) {
  const check = entry => {
    if (entry.dev !== device) {
      throw new Refusal('RECORD_INVALID', 'runs/release-staging/ and release destinations must share a filesystem');
    }
  };
  check(lstatSync(destination, { throwIfNoEntry: false }) ?? statSync(dirname(destination)));
  for (const path of paths) {
    let current = destination;
    for (const part of path.split('/')) {
      current = join(current, part);
      const entry = lstatSync(current, { throwIfNoEntry: false });
      if (!entry) break;
      check(entry);
      if (!entry.isDirectory()) break;
    }
  }
}

// One scratch file is reused for all atomic replacements, including the finished record.
// It lives outside released/ and belongs to the exact ledger entry being resumed.
function releaseStage(root, number, record, interrupted, destination, paths) {
  const folder = join(root, 'runs', 'release-staging');
  const directory = plainDirectory(folder, 'runs/release-staging/');
  assertReleaseDevice(directory.dev, destination, paths);
  const staged = join(folder, `release-${number}.${record.controlDigest}.${record.candidateDigest}.tmp`);
  const existing = lstatSync(staged, { throwIfNoEntry: false });
  if (existing) {
    if (!interrupted || !existing.isFile() || existing.nlink !== 1) {
      throw new Refusal('RECORD_INVALID', 'unexpected file at the release staging path');
    }
    rmSync(staged);
  }
  return staged;
}

function publishFile(staged, file, bytes) {
  mkdirSync(dirname(file), { recursive: true });
  writeBytes(staged, bytes, { flag: 'wx' });
  renameSync(staged, file);
}

// Writes the candidate into released/ and reads it back.
function writeReleased(folder, files, editablePaths, staged) {
  const present = () => existsSync(folder) ? walk(folder).filter(entry => editable(editablePaths, entry.path)) : [];
  const obsolete = present().filter(({ path }) => !files.has(path));
  const paths = [...files.keys()];
  const blocksNewFile = path => paths.some(next => next.startsWith(`${path}/`));
  // Only remove an old file early if a new file needs it to become a directory.
  for (const { path } of obsolete) if (blocksNewFile(path)) rmSync(join(folder, path));
  for (const [path, bytes] of files) publishFile(staged, join(folder, path), bytes);
  for (const { path } of obsolete) if (!blocksNewFile(path)) rmSync(join(folder, path));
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

export async function release(root, reportPath, { contained = {} } = {}) {
  return withReleaseLock(root, assertLocked => performRelease(root, reportPath, contained, assertLocked));
}

async function performRelease(root, reportPath, contained, assertLocked) {
  const control = await loadControl(root);
  runGates('release', { root, control });
  const report = readReport(isAbsolute(reportPath) ? reportPath : resolve(reportPath), control);
  if (report.verdict !== 'ACCEPTED') throw new Refusal('NOT_ACCEPTED', `the report says ${report.verdict}`);
  const candidate = candidateOf(root, report, control);
  const permission = assertPermitted(root, control, candidate.digest);
  // A refusal may have been recorded after the permission.
  const { refused } = verdictsOf(root, control.controlDigest, candidate.digest);
  if (refused) throw new Refusal('NOT_ACCEPTED', `a record of this candidate under the current rules says ${refused.reason}`);
  // As in `allow`: the repeat may write a note on a record before it refuses.
  await assertReviewed(root, control, candidate.digest, permission.review, { contained, files: candidate.files })
    .catch(async error => { await refreshPage(root); throw error; });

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
  assertLocked();
  if (!isDeepStrictEqual(assertPermitted(root, control, candidate.digest), permission)) {
    throw new Refusal('PERMISSION_INVALID', 'the release permission changed during the check');
  }
  assertPlainFolder(folder);
  const number = interrupted?.number ?? records.length + 1;
  const record = {
    schema: 1, requirement: control.policy.requirement, requirementVersion: versionOf(found), controlDigest: control.controlDigest,
    candidateDigest: candidate.digest, report: report.runId, review: permission.review,
    recheck: { verdict: found.verdict, groups: found.groups, finishedAt: found.finishedAt, isolation: found.isolation },
    allowedBy: permission.allowedBy, startedAt: interrupted?.record.startedAt ?? new Date().toISOString(), releasedAt: null,
    stages: found.stages
  };
  const recordPath = `release-${number}.json`;
  const staged = releaseStage(root, number, record, interrupted, folder, [recordPath, ...candidate.files.keys()]);
  if (!interrupted) startRecord(folder, 'release', number, record);
  writeReleased(folder, candidate.files, control.policy.editablePaths, staged);
  record.releasedAt = new Date().toISOString();
  record.stages = [...found.stages, stageRecord(recheck.report.runId, 'release', 'controller', 'passed', record.startedAt, record.releasedAt)];
  const finished = { ...record, state: 'FINISHED' };
  publishFile(staged, join(folder, recordPath), `${JSON.stringify(finished, null, 2)}\n`);
  return { number, record: finished };
}
