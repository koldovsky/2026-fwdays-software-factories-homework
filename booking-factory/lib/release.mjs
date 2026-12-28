// A release is a separate step: a human permission for one candidate digest, an accepted
// report, a review of that candidate or a recorded decision to do without one, and the same
// check once more. A stored report can only refuse a release.
// Each release has one numbered record, STARTED before the first byte is written. After an
// interruption every check runs again and the same record is finished.
// A permission is written only while the page on disk shows what the records give.
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import {
  Refusal, assertNotStopped, isHex, isName, isText, isTime, loadControl, matches, readJson, treeDigest, walk, writeBytes,
  writeJson
} from './control.mjs';
import { checkCandidate, editable, stageRecord, versionOf } from './check.mjs';
import {
  assertPlainFolder, candidateOf, finishRecord, readAttempts, readLedger, readReport, readReviews, startRecord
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

// `waived` is the human's reason to release without a review. A defect that the controller
// confirmed cannot be waived. `contained` is where recorded findings are reproduced.
export async function allowRelease(root, { candidateDigest, by, waived }, { contained = {} } = {}) {
  if (!isHex(candidateDigest) || !isName(by)) {
    throw new Refusal('PERMISSION_INVALID', 'a full candidate digest and a name of 1 to 90 characters are required');
  }
  if (waived !== undefined && !isReason(waived)) {
    throw new Refusal('PERMISSION_INVALID', 'a reason to do without a review is 1 to 200 characters on one line');
  }
  assertNotStopped(root);
  const control = await loadControl(root);
  runGates('allow', { root, control });
  // Both before the write: the page on disk and the rendered one show the previous permission.
  assertPageCounts(root, reviewerNow(control));
  await assertPageCurrent(root);
  const request = { candidateDigest, by, waived };
  return permit(root, control, request, contained).catch(async error => {
    // The repeat may have completed records of the review before the refusal: the page follows them.
    await refreshPage(root);
    throw error;
  });
}

// The decision of `allow` and the write of the permission.
async function permit(root, control, { candidateDigest, by, waived }, contained) {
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

export async function release(root, reportPath, { contained = {} } = {}) {
  assertNotStopped(root);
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
  const number = interrupted?.number ?? records.length + 1;
  const record = {
    schema: 1, requirement: control.policy.requirement, requirementVersion: versionOf(found), controlDigest: control.controlDigest,
    candidateDigest: candidate.digest, report: report.runId, review: permission.review,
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
