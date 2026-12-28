// The clean-context review: a second model with no tools reads the requirement, the files of one
// candidate and the number of public examples it passed. It never sees the claim of the author,
// the holdout cases or the prepared versions. What it answers is data: a finding counts only when
// the controller reproduces it in the isolation of a candidate check, against the sealed reference
// version. It must first find the known defect of the prepared defective version. A release
// needs a valid review of its candidate, or a recorded decision to do without one.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  Refusal, assertNotStopped, cleanText, cleanValue, controlDigest, findUnsafe, isObject, isRelativePath, loadControl, matches,
  oneLine, readJson, sha256, toRefusal, treeDigest, versionFiles, walk, writeBytes
} from './control.mjs';
import { checkCandidate, editable, readCandidate, stageRecord, versionOf } from './check.mjs';
import {
  candidateOf, confirmedIn, confirmedUnder, finishRecord, keepStarted, readAttempts, readLedger, readReport, readReviews, releasedFiles,
  refutedIn, reviewLedger, startRecord
} from './evidence.mjs';
import { buildReviewArgs, eventsOf, launch, launchEnv, preflight, readResult, resultEvent, usedTool } from './executor.mjs';
import { runGates } from './gates.mjs';
import { containerOf } from './isolation.mjs';
import { refreshPage } from './page.mjs';

const DEFAULT_COMMAND = ['claude'];

// What the reviewer is, apart from money and time: these do not change what it does.
const reviewerDigestOf = args => sha256(JSON.stringify(['--model', '--effort', '--tools', '--system-prompt']
  .map(option => args[args.indexOf(option) + 1])));

// The digest of the reviewer as it is set up now, or null where the pack gives none: then no
// recorded review is current.
export function reviewerNow(control) {
  try {
    return reviewerDigestOf(buildReviewArgs(control));
  } catch (error) {
    if (error instanceof Refusal) return null;
    throw error;
  }
}

// The files of the task, which the text of the requirement is one of.
const targetDigestOf = control => treeDigest(control.base);

const defectVersion = control => control.versions.find(version => version.demo && version.expect.verdict === 'REJECTED');

const candidateFilesOf = (control, version) => new Map([...versionFiles(control.files, version)]
  .filter(([path]) => editable(control.policy.editablePaths, path)));

// --- running a candidate -----------------------------------------------------------------------

// One ordinary check of the given files, which also leaves the folder a finding is repeated in,
// tested and readable by the user of the container.
async function checked(root, files, contained) {
  const source = join(root, 'runs', 'review', 'source', randomUUID());
  for (const [path, bytes] of files) writeBytes(join(source, path), bytes, { flag: 'wx' });
  const { report, reportPath } = await checkCandidate({ root, source, role: 'review', dir: 'review', contained });
  if (report.verdict === 'NOT_EARNED') throw new Refusal(report.reason, report.detail);
  return { report, folder: join(dirname(reportPath), 'candidate') };
}

async function referenceOf(root, control, contained) {
  const reference = control.versions.find(version => version.reference);
  const found = await checked(root, versionFiles(control.files, reference), contained);
  if (found.report.verdict !== 'ACCEPTED') throw new Refusal('CONTROL_PACKAGE_INVALID', 'the reference version is not accepted');
  return found.folder;
}

// Repeats each finding with the checker of the pack. A failure of this place, not of the
// candidate, stops the command.
function reproduceAll(control, findings, { candidate, reference }, contained) {
  const { reproduce } = control.checker;
  if (typeof reproduce !== 'function') throw new Refusal('CONTROL_PACKAGE_INVALID', 'pack/checker.mjs reproduce');
  const box = containerOf(control.policy, contained);
  const results = findings.map(finding => {
    assertNotStopped(control.root);
    const { input, rule, line, expected, why } = finding;
    const found = reproduce({
      candidateDir: candidate, referenceDir: reference, finding: structuredClone({ input, rule, line, expected, why }),
      timeoutMs: control.policy.checkTimeoutMs, isolation: box ? { ...box, mode: 'container' } : 'node-permission'
    });
    if (found?.failure) throw new Refusal(found.failure.reason, found.failure.detail);
    if (!['CONFIRMED', 'DISPUTED'].includes(found?.outcome) || typeof found.why !== 'string') {
      throw new Refusal('CONTROL_PACKAGE_INVALID', 'pack/checker.mjs reproduce');
    }
    return {
      input, rule, line, expected, why, outcome: found.outcome, note: cleanText(found.why, 200),
      // Both answers are kept, so that a disagreement between reviewer and reference shows.
      asExpected: found.asExpected === true,
      reference: cleanValue(found.reference ?? null), candidate: cleanValue(found.candidate ?? null)
    };
  });
  // The pack reads its case files again, so the covered files must still be the approved ones.
  if (controlDigest(control.root) !== control.controlDigest) throw new Refusal('APPROVAL_STALE', 'a covered file changed during the review');
  return results;
}

const KEPT_AT = /^(proof\/executor\/|pack\/versions\/)/;

// The files of the candidate of a record, from the folder it names, as they were reviewed.
function recordedFiles(root, control, record) {
  const file = `proof/review/call-${record.call}.json`;
  const { candidateDir, candidateDigest } = record;
  if (typeof candidateDir !== 'string' || !isRelativePath(candidateDir) || !KEPT_AT.test(candidateDir)) {
    throw new Refusal('RECORD_INVALID', `${file}: no kept candidate folder`);
  }
  let candidate;
  try {
    candidate = readCandidate(join(root, candidateDir), { base: control.base, ...control.policy });
  } catch {
    throw new Refusal('RECORD_INVALID', `${file}: the candidate cannot be read`);
  }
  if (candidate.digest !== candidateDigest) throw new Refusal('RECORD_INVALID', `${file}: the candidate changed`);
  return candidate.files;
}

const hasFindings = record => Array.isArray(record.findings) && record.findings.length > 0;

// The recorded findings of each record, repeated now. Nothing runs when there are none.
async function reproduceRecorded(root, control, records, contained) {
  const results = new Map();
  if (!records.some(hasFindings)) return results;
  const reference = await referenceOf(root, control, contained);
  const folders = new Map();
  for (const record of records.filter(hasFindings)) {
    if (!record.findings.every(isObject)) throw new Refusal('RECORD_INVALID', `proof/review/call-${record.call}.json: a broken finding`);
    if (!folders.has(record.candidateDigest)) {
      folders.set(record.candidateDigest, (await checked(root, recordedFiles(root, control, record), contained)).folder);
    }
    results.set(record.call, reproduceAll(control, record.findings, { candidate: folders.get(record.candidateDigest), reference }, contained));
  }
  return results;
}

// --- what the records allow --------------------------------------------------------------------

// A finished call, or a started one that already holds findings: an interrupted reproduction
// must not hide them.
const heard = record => record.state === 'FINISHED' || hasFindings(record);
const standing = finding => finding?.outcome === 'CONFIRMED' || finding?.outcome === 'NOT_REPEATED';

// The bytes of a candidate, from wherever the factory keeps them, or null.
function keptFiles(root, control, digest) {
  const { editablePaths } = control.policy;
  for (const { candidateDigest, candidateDir } of readAttempts(root)) {
    if (candidateDigest !== digest || typeof candidateDir !== 'string' || !isRelativePath(candidateDir) || !KEPT_AT.test(candidateDir)) continue;
    try {
      const found = readCandidate(join(root, candidateDir), { base: control.base, ...control.policy });
      if (found.digest === digest) return found.files;
    } catch { /* a damaged folder: the next place may still hold these bytes */ }
  }
  for (const version of control.versions) {
    const files = candidateFilesOf(control, version);
    if (treeDigest(files) === digest) return files;
  }
  try { return releasedFiles(root, editablePaths, digest); } catch { /* not the released one */ }
  return snapshotOf(root, control, digest);
}

// The copy that a check of these bytes left below runs/. Where it comes from does not matter:
// it is used only when its digest is the one asked for.
function snapshotOf(root, control, digest) {
  const folders = path => existsSync(path) ? readdirSync(path, { withFileTypes: true }).filter(entry => entry.isDirectory()) : [];
  const runs = join(root, 'runs');
  for (const role of folders(runs)) {
    for (const run of folders(join(runs, role.name))) {
      try {
        const found = readCandidate(join(runs, role.name, run.name, 'candidate'), { base: control.base, ...control.policy });
        if (found.digest === digest) return found.files;
      } catch { /* a folder of another kind */ }
    }
  }
  return null;
}

// A paid call leaves a mark with its process id while it may still write its record. The mark is
// outside proof/, which holds records only.
const markFolder = root => join(root, 'runs', 'review');
const markOf = (root, number) => join(markFolder(root), `call-${number}.${process.pid}.live`);

// Reserve the ledger entry and publish its live marker without a free rewrite in between.
// The lock is only held for synchronous record operations. After an abrupt stop, leave its
// removal to the operator once they know no review command is using the checkout.
function withRecordLock(root, number, operation) {
  const folder = markFolder(root);
  const name = `call-${number}.lock`;
  const lock = join(folder, name);
  mkdirSync(folder, { recursive: true });
  try {
    mkdirSync(lock);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Refusal('RECORD_INVALID', `call-${number}.json is locked (runs/review/${name}); repeat after the other command ends`);
  }
  try {
    return operation();
  } finally {
    rmdirSync(lock);
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

function assertNotBeingPaid(root, number) {
  const folder = markFolder(root);
  for (const name of existsSync(folder) ? readdirSync(folder) : []) {
    const [, call, pid] = /^call-(\d+)\.(\d+)\.live$/.exec(name) ?? [];
    if (Number(call) === number && isAlive(Number(pid))) {
      // The mark is named: a process that reuses the id of a crashed call keeps it alive for ever.
      throw new Refusal('RECORD_INVALID',
        `call-${number}.json belongs to a paid call that still runs (mark runs/review/${name}); repeat the command after it`);
    }
  }
}

// Writes a record of a review again, unless a paid call still owns it or it changed since it was
// read: a call may have finished meanwhile, in another terminal, and its record is not replaced.
function rewrite(root, record, changes) {
  withRecordLock(root, record.call, () => {
    assertNotBeingPaid(root, record.call);
    const [folder, name] = reviewLedger(root);
    if (!isDeepStrictEqual(readJson(join(folder, `${name}-${record.call}.json`)), record)) {
      throw new Refusal('RECORD_INVALID', `call-${record.call}.json changed meanwhile and was left as it is; repeat the command`);
    }
    const write = record.state === 'FINISHED' ? finishRecord : keepStarted;
    write(folder, name, record.call, { ...record, ...changes });
  });
}

// Findings that were written and never repeated get their first outcome, so that every reader of
// the records answers as the commands do. Returns the numbers of the records written.
function settle(root, control, records, repeated) {
  const waiting = record => repeated.has(record.call) && record.findings.some(finding => finding?.outcome === 'NOT_REPEATED');
  return records.filter(waiting).map(record => {
    const found = repeated.get(record.call);
    const findings = record.findings.map((finding, index) => finding?.outcome === 'NOT_REPEATED' ? found[index] : finding);
    rewrite(root, record, { findings, settledUnder: control.controlDigest });
    return record.call;
  });
}

// A candidate refused for a defect of another one is noted on the record that holds the finding,
// so that the price and the page know of the refusal.
function noteRefuted(root, call, candidateDigest, controlDigest) {
  assertNotBeingPaid(root, call);
  const record = readReviews(root)[call - 1];
  if (refutedIn(record, candidateDigest, controlDigest)) return;
  rewrite(root, record, { refutes: [...record.refutes ?? [], { candidateDigest, controlDigest }] });
}

// What the recorded reviews say of one candidate, with every finding repeated now: the confirmed
// defects, the call that is a valid review of it or null, and whether a reviewer of this setup
// has found the known defect. With `against`, the defects recorded for any other candidate under
// this version of the requirement are tried on this one too, so that a changed byte frees nothing.
// `dropped` names the calls whose answer held findings that could not be kept: of this candidate,
// and with `against` of any candidate under this version of the requirement, because a finding
// that was not kept cannot be tried on other bytes. With `settles`,
// findings repeated for the first time are written to their records.
export async function reviewState(root, control, candidateDigest, { contained = {}, against = false, files = null, settles = false } = {}) {
  const { requirement, requirementVersion } = control.policy;
  const all = readReviews(root);
  const records = all.filter(heard);
  const ofNow = record => record.requirement === requirement && versionOf(record) === requirementVersion;
  const mine = records.filter(record => record.candidateDigest === candidateDigest);
  const dropped = all.filter(record => (against || record.candidateDigest === candidateDigest) && ofNow(record) && record.dropped > 0)
    .map(record => ({ call: record.call, count: record.dropped }));
  const defect = treeDigest(candidateFilesOf(control, defectVersion(control)));
  const known = records.filter(record => record.kind === 'known-defect' && record.candidateDigest === defect);
  const elsewhere = against ? records.filter(record => record.candidateDigest !== candidateDigest && ofNow(record) &&
    Array.isArray(record.findings) && record.findings.some(standing)) : [];
  const noted = all.filter(record => refutedIn(record, candidateDigest, control.controlDigest));
  if (mine.length === 0 && known.length === 0 && elsewhere.length === 0 && noted.length === 0) {
    return { confirmed: [], disputed: [], risks: [], dropped, valid: null, validCalls: [], qualified: false, qualifiedCall: null };
  }

  const reviewer = reviewerDigestOf(buildReviewArgs(control));
  const target = targetDigestOf(control);
  const current = record => record.targetDigest === target && record.reviewerDigest === reviewer && record.requirement === requirement;
  const own = [...mine, ...known.filter(current).filter(record => !mine.includes(record))];
  const repeated = await reproduceRecorded(root, control, own, contained);
  if (settles) settle(root, control, own, repeated);
  const findingsOf = record => repeated.get(record.call) ?? [];

  const confirmed = [];
  for (const record of mine) {
    const now = findingsOf(record).filter(finding => finding.outcome === 'CONFIRMED');
    confirmed.push(...now.map(finding => ({ call: record.call, finding, how: 'holds a confirmed defect of this candidate' })));
    // A defect confirmed under these rules does not go away because it did not show this time.
    // After a new approval of the control package the repetition of now stands.
    if (now.length === 0 && ofNow(record) && confirmedUnder(record, control.controlDigest)) {
      confirmed.push({ call: record.call, finding: null, how: 'holds a defect recorded as confirmed, not repeated now' });
    }
  }
  if (elsewhere.length) {
    const bytes = files ?? keptFiles(root, control, candidateDigest);
    if (!bytes) throw new Refusal('CANDIDATE_MISSING', 'the files of the candidate are not kept, so recorded defects cannot be tried on it');
    const reference = await referenceOf(root, control, contained);
    const folder = (await checked(root, bytes, contained)).folder;
    for (const record of elsewhere) {
      const found = reproduceAll(control, record.findings.filter(standing), { candidate: folder, reference }, contained);
      const now = found.filter(finding => finding.outcome === 'CONFIRMED');
      confirmed.push(...now.map(finding => ({ call: record.call, finding, how: 'holds a defect of another candidate that this candidate has too' })));
      if (now.length) noteRefuted(root, record.call, candidateDigest, control.controlDigest);
    }
  }
  // A refusal noted under these rules stands, also when the defect did not show this time.
  for (const { call } of noted) {
    if (!confirmed.some(found => found.call === call)) {
      confirmed.push({ call, finding: null, how: 'holds a defect recorded against this candidate, not repeated now' });
    }
  }
  const qualifying = known.filter(current).find(record => record.result === 'QUALIFIED' &&
    findingsOf(record).some(finding => finding.outcome === 'CONFIRMED' && finding.asExpected));
  const reviews = mine.filter(record => record.state === 'FINISHED' && record.kind === 'candidate' &&
    record.result === 'NO_CONFIRMED_DEFECT' && current(record));
  const validCalls = qualifying ? reviews.map(record => record.call) : [];
  return {
    confirmed,
    disputed: mine.flatMap(record => findingsOf(record).filter(finding => finding.outcome === 'DISPUTED')),
    risks: mine.flatMap(record => Array.isArray(record.risks) ? record.risks : []),
    dropped,
    valid: validCalls.at(-1) ?? null,
    validCalls,
    qualified: qualifying !== undefined,
    qualifiedCall: qualifying?.call ?? null
  };
}

const defectRefusal = ([first]) => new Refusal('REVIEW_FOUND_DEFECT', `review call ${first.call} ${first.how}`);

// A finding that was not kept was not tried, so nobody can know that it is no defect.
export const droppedRefusal = ([first]) =>
  new Refusal('REVIEW_INVALID', `review call ${first.call}, findings not kept: ${first.count}; no waiver: run a review of this candidate`);

// For a release: no confirmed defect, and the review or the decision that the permission names.
export async function assertReviewed(root, control, candidateDigest, review, { contained = {}, files = null } = {}) {
  const found = await reviewState(root, control, candidateDigest, { contained, against: true, files });
  if (found.confirmed.length) throw defectRefusal(found.confirmed);
  if (review.waived !== undefined) {
    if (found.dropped.length) throw droppedRefusal(found.dropped);
    return;
  }
  const record = readReviews(root)[review.call - 1];
  if (record?.state !== 'FINISHED' || record.kind !== 'candidate' || record.candidateDigest !== candidateDigest ||
    record.requirement !== control.policy.requirement) {
    throw new Refusal('TRACE_BROKEN', `review call ${review.call} is not a review of this candidate`);
  }
  if (!found.validCalls.includes(review.call)) {
    throw new Refusal('REVIEW_MISSING', `review call ${review.call} is not a valid review with these files`);
  }
}

// --- a paid call -------------------------------------------------------------------------------

// Every end of a line that a reader may see as one, so that no text of a file looks unnumbered.
const linesOf = bytes => bytes.toString('utf8').replace(/(\r\n|[\n\r\u2028\u2029])$/, '').split(/\r\n|[\n\r\u0085\u2028\u2029]/);

// The text the reviewer reads: three parts and no fourth.
function packetOf(control, files, group) {
  const numbered = [...files].map(([path, bytes]) => {
    const lines = linesOf(bytes);
    return `## ${path}\n${lines.map((line, index) => `${index + 1}: ${line}`).join('\n')}`;
  });
  return ['# Requirement', control.base.get('task.md').toString('utf8'), '# Candidate files', ...numbered,
    '# Public examples', `The candidate passed ${group.passed} of ${group.total} public examples.`, ''].join('\n\n');
}

const CLAIM_LINE = 20;

// The comments and the documentation strings of a file, which is where an author speaks.
const commentsOf = text => (text.match(/\/\*[\s\S]*?(?:\*\/|$)|\/\/.*|#.*|"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)/g) ?? []).join('\n');

// The author's own words must not reach the reviewer through a comment in the code. A claim that
// quotes its code, in a fence or in one line, is not such a comment. Only the part of the claim
// that the record keeps is compared.
function assertNoClaim(root, control, files) {
  const task = control.base.get('task.md').toString('utf8');
  const comments = [...files.values()].map(bytes => commentsOf(linesOf(bytes).join('\n'))).join('\n');
  for (const record of readAttempts(root)) {
    const claim = typeof record.executor?.claim === 'string' ? record.executor.claim : '';
    const leaked = claim.split(/```[\s\S]*?(?:```|$)/).join('\n').split('\n')
      .map(line => line.trim().replace(/^(?:\/\/|#|\/\*+|\*)\s*/, ''))
      .find(line => line.length > CLAIM_LINE && !task.includes(line) && comments.includes(line));
    if (leaked !== undefined) {
      throw new Refusal('REVIEW_CONTEXT_LEAK', `a comment of the candidate holds a line of the claim of attempt ${record.attempt}`);
    }
  }
}

const cost = record => Number.isFinite(record.reviewer?.costUsd) && record.reviewer.costUsd > 0;

// Why a call may not start, or null. A new approval lifts an unknown cost, never the count.
function startRefusal(records, limits, approval) {
  if (records.some(record => !(record.startedAt < approval.approvedAt) && (record.state === 'STARTED' || !cost(record)))) {
    return new Refusal('COST_UNKNOWN', 'a review call did not finish or did not report its cost');
  }
  // The amount is compared as well, so that no other reason of a record can hide it.
  if (records.some(record => !(record.startedAt < approval.approvedAt) &&
    (record.reason === 'BUDGET_EXCEEDED' || record.reviewer?.costUsd > limits.maxUsdPerCall))) {
    return new Refusal('BUDGET_EXCEEDED', 'a review call went over its limit; handed to the human');
  }
  if (records.length >= limits.maxCalls) {
    return new Refusal('ATTEMPTS_EXHAUSTED', `${records.length} of ${limits.maxCalls} review calls used; handed to the human`);
  }
  return null;
}

const MAX_INPUT = 4096;
const isShortValue = value => value !== undefined && JSON.stringify(value).length <= MAX_INPUT;
const FINDING = {
  input: isShortValue,
  rule: value => typeof value === 'string' && value.length > 0 && value.length <= 20,
  line: value => Number.isInteger(value) && value >= 0,
  expected: isShortValue,
  why: value => typeof value === 'string'
};

// Text that may be committed as it is: cleaning it would change nothing, apart from tabs and
// carriage returns, which a record holds as escapes.
const untouched = value => typeof value === 'string' ? cleanText(value, Infinity) === value.replace(/[\t\r]/g, ' ')
  : value === null || typeof value !== 'object' || Object.entries(value).every(([name, item]) => untouched(name) && untouched(item));

const UNSEEN = /(?![\t\n\r])[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
// The words of the reviewer, cleaned: they are no part of the counterexample.
const wording = (text, max) => cleanText(text, max).replace(UNSEEN, '');

const MAX_KEPT = 20;
// In the kept answer a hidden character is shown, so that the reader sees why a finding was lost.
const HIDDEN = /(?![\t\n\r])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;
const marked = character => `⟨U+${character.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}⟩`;

// The answer of the reviewer: whatever findings and risks can be read, and `problem` when the
// answer is not of the asked form. Each finding is kept or dropped by itself, and `dropped`
// counts those that were listed and not kept. `text` is the answer as it may be written to a
// file, or null.
function readAnswer(events, maxFindings) {
  let text = null;
  let value;
  // Hidden characters are marked; a credential or a path keeps the whole text out.
  const keepable = () => text === null || findUnsafe(text.replace(HIDDEN, '')).length ? null
    : cleanText(text.replace(HIDDEN, marked), 20000);
  try {
    text = resultEvent(events).result.trim();
    value = JSON.parse(/^```(?:json)?\n([\s\S]*)\n```$/.exec(text)?.[1] ?? text);
  } catch {
    return { findings: [], risks: [], dropped: 0, problem: 'the answer is not one JSON object', text: keepable() };
  }
  const listed = Array.isArray(value?.findings) ? value.findings : [];
  const formed = listed.filter(finding => matches(finding, FINDING));
  // The input, the rule and the answer are written to a committed record and to the page as they
  // came, so a finding that holds text which must not be kept is not kept at all.
  const findings = formed.map(finding => ({ ...finding, why: wording(finding.why, 500) }))
    .filter(finding => untouched(finding.input) && untouched(finding.rule) && untouched(finding.expected) &&
      findUnsafe(JSON.stringify(finding)).length === 0)
    .slice(0, MAX_KEPT);
  const risks = (Array.isArray(value?.risks) ? value.risks : []).filter(risk => typeof risk === 'string');
  // A risk is free words: one that holds such content is left out, and the answer is not valid.
  const safe = risks.filter(risk => findUnsafe(risk).length === 0);
  const dropped = listed.length - findings.length;
  const problem = !matches(value, { findings: Array.isArray, risks: Array.isArray }) || formed.length !== listed.length ||
    risks.length !== value.risks.length ? 'the answer is not {findings, risks} of the asked form'
    : listed.length > maxFindings ? `more than ${maxFindings} findings`
      : dropped ? 'a finding holds text that must not be kept'
        : safe.length !== risks.length ? 'a risk holds content that must not be kept' : null;
  return {
    findings, dropped, problem, text: keepable(),
    risks: safe.slice(0, 10).map(risk => wording(risk, 300))
  };
}

// The result of a call by its findings.
function resultOf(kind, findings) {
  const confirmed = findings.filter(finding => finding.outcome === 'CONFIRMED');
  if (kind === 'candidate') return confirmed.length ? 'REVIEW_FOUND_DEFECT' : 'NO_CONFIRMED_DEFECT';
  // For the known defect the reviewer must also show that it understood the requirement.
  if (confirmed.some(finding => finding.asExpected)) return 'QUALIFIED';
  return findings.length ? 'FINDING_NOT_REPRODUCED' : 'REVIEWER_NOT_QUALIFIED';
}
const PASSED = ['QUALIFIED', 'NO_CONFIRMED_DEFECT'];

// One command, one call. `report` names the report or the attempt record of an accepted
// candidate; `knownDefect` reviews the prepared defective version instead. Every refusal before
// the call costs nothing; after it the record is written, whatever happens.
export async function runReview({ root, report, knownDefect = false, command = DEFAULT_COMMAND, contained = {} }) {
  assertNotStopped(root);
  const control = await loadControl(root);
  const limits = control.policy.review;
  const args = buildReviewArgs(control);
  runGates('review', { root, control, role: 'reviewer', args });

  let candidate;
  if (!knownDefect) {
    const found = readReport(isAbsolute(report) ? report : resolve(report), control);
    if (found.verdict !== 'ACCEPTED') throw new Refusal('NOT_ACCEPTED', `the report says ${found.verdict}`);
    if (!KEPT_AT.test(found.candidateDir)) {
      throw new Refusal('REPORT_INVALID', 'only a candidate kept in the records is reviewed: give the record of its attempt');
    }
    candidate = { ...candidateOf(root, found, control), dir: found.candidateDir };
    // A candidate that `allow` would refuse anyway is not sent to a paid call.
    // The repeat may note the refusal on a record before it refuses: the page follows.
    const state = await reviewState(root, control, candidate.digest, { contained, against: true, files: candidate.files })
      .catch(async error => { await refreshPage(root); throw error; });
    if (state.confirmed.length) {
      await refreshPage(root);
      throw defectRefusal(state.confirmed);
    }
    if (!state.qualified) {
      throw new Refusal('REVIEWER_NOT_QUALIFIED', 'no review of this setup has found the known defect; run: review --paid --known-defect');
    }
    if (state.valid !== null) throw new Refusal('REVIEW_NOT_NEEDED', `call ${state.valid} is already a valid review of this candidate`);
  } else {
    const version = defectVersion(control);
    const files = candidateFilesOf(control, version);
    candidate = { files, digest: treeDigest(files), dir: `pack/versions/${version.name}` };
    const { qualifiedCall } = await reviewState(root, control, candidate.digest, { contained });
    if (qualifiedCall !== null) throw new Refusal('REVIEW_NOT_NEEDED', `call ${qualifiedCall} has already found the known defect`);
  }
  const records = readReviews(root);
  const refusal = startRefusal(records, limits, control.approval);
  if (refusal) throw refusal;

  // Both run before any money is spent, so that a finding can be repeated after it.
  const reference = await referenceOf(root, control, contained);
  const run = await checked(root, candidate.files, contained);
  const wanted = knownDefect ? defectVersion(control).expect : { verdict: 'ACCEPTED', reason: null };
  if (run.report.verdict !== wanted.verdict || run.report.reason !== wanted.reason) {
    throw new Refusal(knownDefect ? 'QUALIFICATION_FAILED' : 'NOT_ACCEPTED', `the check of the candidate now says ${run.report.verdict}`);
  }
  const packet = packetOf(control, candidate.files, run.report.groups[0]);
  assertNoClaim(root, control, candidate.files);
  const env = launchEnv();
  const version = preflight({ command, env, minimumVersion: control.policy.executor.minimumVersion });
  assertNotStopped(root);

  const number = records.length + 1;
  const runId = randomUUID();
  const kind = knownDefect ? 'known-defect' : 'candidate';
  const record = {
    schema: 1, call: number, kind, requirement: control.policy.requirement,
    requirementVersion: control.policy.requirementVersion, controlDigest: control.controlDigest,
    targetDigest: targetDigestOf(control), candidateDigest: candidate.digest, candidateDir: candidate.dir,
    reviewerDigest: reviewerDigestOf(args), packetDigest: sha256(packet), startedAt: new Date().toISOString(), finishedAt: null,
    reviewer: {
      kind: command.length === 1 && command[0] === DEFAULT_COMMAND[0] ? 'claude-code' : 'stand-in',
      version, model: limits.model, modelsUsed: [], effort: limits.effort, costUsd: null, exit: null
    },
    findings: [], risks: [], dropped: 0, result: null, reason: null, stages: []
  };
  const marker = markOf(root, number);
  let ownsMarker = false;
  let folder = null;
  try {
    withRecordLock(root, number, () => {
      assertNotBeingPaid(root, number);
      try {
        startRecord(...reviewLedger(root), number, record);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        throw new Refusal('RECORD_INVALID', `call-${number}.json was reserved by another review; repeat the command`);
      }
      writeBytes(marker, '', { flag: 'wx' });
      ownsMarker = true;
    });
    let open = { stage: 'review', role: 'reviewer', startedAt: record.startedAt };
    const end = (status = 'passed') => {
      record.stages.push(stageRecord(runId, open.stage, open.role, status, open.startedAt));
      open = null;
    };
    let stderr = '';
    let problem = null;
    try {
      folder = mkdtempSync(join(realpathSync(tmpdir()), 'factory-review-'));
      const raw = launch({ command, args, input: packet, cwd: folder, env, timeoutMs: limits.timeoutMs });
      stderr = cleanText(raw.stderr.slice(-500));
      const events = eventsOf(raw.stdout);
      const { reason, costUsd, exit, modelsUsed } = readResult(raw, { maxUsdPerAttempt: limits.maxUsdPerCall });
      Object.assign(record.reviewer, { costUsd, exit, modelsUsed });
      // A cost that cannot be read is never zero: the call counts at its sealed maximum.
      if (!(costUsd > 0)) Object.assign(record.reviewer, { costReadable: false, countedUsd: limits.maxUsdPerCall });
      const answer = readAnswer(events, limits.maxFindings);
      record.findings = answer.findings.map(finding => ({ ...finding, outcome: 'NOT_REPEATED' }));
      record.risks = answer.risks;
      record.dropped = answer.dropped;
      // Why the call cannot be a valid review. What the reviewer found is kept and repeated anyway.
      problem = reason ? new Refusal(['COST_UNKNOWN', 'BUDGET_EXCEEDED'].includes(reason) ? reason : 'REVIEW_FAILED',
        ['COST_UNKNOWN', 'BUDGET_EXCEEDED'].includes(reason) ? '' : reason)
        // It was given no tool, so it can have used none and written nothing.
        : walk(folder).length ? new Refusal('REVIEW_FAILED', 'the folder of the reviewer is not empty')
          : usedTool(events) ? new Refusal('REVIEW_FAILED', 'the reviewer used a tool')
            : answer.problem ? new Refusal('REVIEW_INVALID', answer.problem) : null;
      // Written before anything is repeated: a stop, a lost container or a kill must not lose it.
      keepStarted(...reviewLedger(root), number, record);
      if (problem && answer.text) {
        const kept = `runs/review/${runId}-answer.txt`;
        writeBytes(join(root, kept), answer.text, { flag: 'wx' });
        record.answerFile = kept;
      }
      if (!problem) end();
      else end('failed');
      open = { stage: 'reproduction', role: 'controller', startedAt: new Date().toISOString() };
      if (answer.findings.length) {
        record.findings = reproduceAll(control, answer.findings, { candidate: run.folder, reference }, contained);
      }
      if (problem) {
        end('failed');
        throw problem;
      }
      record.result = resultOf(kind, record.findings);
      record.reason = PASSED.includes(record.result) ? null : record.result;
      if (record.result === 'FINDING_NOT_REPRODUCED' && record.findings.some(finding => finding.outcome === 'CONFIRMED')) {
        record.detail = 'reproduced, but the expected answer or the rule is wrong';
      }
      end(record.reason ? 'failed' : 'passed');
    } catch (error) {
      const refused = toRefusal(error);
      // What was wrong with the call itself, an exceeded limit above all, is not replaced by what
      // went wrong after it.
      record.reason = (problem ?? refused).reason;
      record.detail = problem && problem !== refused ? `${refused.reason} ${refused.detail}` : refused.detail;
      if (open) end('failed');
    }
    record.finishedAt = new Date().toISOString();
    finishRecord(...reviewLedger(root), number, record);
    return { number, record: { ...record, state: 'FINISHED' }, stderr };
  } finally {
    try {
      if (ownsMarker) rmSync(marker, { force: true });
    } finally {
      try {
        if (folder) rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
      } catch {
        console.warn('warning: the folder of the reviewer could not be removed from the temporary folder');
      }
    }
  }
}

// --- without a model ---------------------------------------------------------------------------

// Repeats the recorded reproductions of the current requirement version in host processes: no
// model, no network, no container. Records of older versions, and of a known defect that is no
// longer the prepared one, are counted apart and left alone. A finding that was never repeated
// has no outcome to compare with: it gets its first one, which is written to its record.
export async function replay(root) {
  assertNotStopped(root);
  const control = await loadControl(root);
  const { requirement, requirementVersion } = control.policy;
  const records = readReviews(root);
  const defect = treeDigest(candidateFilesOf(control, defectVersion(control)));
  const current = records.filter(record => heard(record) && record.requirement === requirement &&
    versionOf(record) === requirementVersion && (record.kind !== 'known-defect' || record.candidateDigest === defect));
  if (current.length === 0) throw new Refusal('REVIEW_MISSING', `no recorded review of version ${requirementVersion} of the requirement`);
  for (const record of current) recordedFiles(root, control, record);
  const repeated = await reproduceRecorded(root, control, current, null);
  const calls = current.map(record => {
    const findings = repeated.get(record.call) ?? [];
    const recorded = record.findings ?? [];
    const first = recorded.filter(finding => finding?.outcome === 'NOT_REPEATED').length;
    const same = recorded.every((finding, index) => finding.outcome === 'NOT_REPEATED' || finding.outcome === findings[index]?.outcome) &&
      (first > 0 || record.result === null || resultOf(record.kind, findings) === record.result);
    return { call: record.call, kind: record.kind, result: record.result, reason: record.reason, findings, first, same };
  });
  const settled = settle(root, control, current, repeated);
  const first = calls.reduce((total, call) => total + call.first, 0);
  return {
    calls, apart: records.filter(record => !current.includes(record)).length, settled, first,
    repeated: calls.reduce((total, call) => total + call.findings.length, 0) - first, same: calls.every(call => call.same)
  };
}

// The chain of one requirement: its text, rules and cases, the released candidate, the verdicts,
// the review or the waiver, the permission and the release. `missing` names the links that are
// not there, `broken` those that contradict each other; with either, the chain is not complete.
export async function trace(root, requirement) {
  const control = await loadControl(root);
  const { policy } = control;
  if (requirement !== policy.requirement) throw new Refusal('TRACE_BROKEN', 'this factory holds no such requirement');
  const lines = [];
  const missing = [];
  const broken = [];
  // Every value of a record is printed cleaned and on one line, so that none poses as a line.
  const shown = value => oneLine(value ?? '-').slice(0, 200);
  const short = digest => shown(digest).slice(0, 12);
  const version = policy.requirementVersion;
  lines.push(`requirement  ${requirement} version ${version}`);
  lines.push(`text         task.md ${short(sha256(control.base.get('task.md')))}  control ${short(control.controlDigest)}`);
  const coverage = await control.checker.coverage();
  for (const rule of control.rules) {
    const checks = rule === policy.contentRule ? ['the content scan of the engine'] : coverage[rule] ?? [];
    if (!checks.length) missing.push(`a case of rule ${rule}`);
    lines.push(`rule         ${rule}  ${checks.join(' ') || 'NO CASE'}`);
  }

  const ledger = readLedger(join(root, 'released'), 'release');
  const released = ledger.filter(record => record.state === 'FINISHED').at(-1);
  const records = [...readAttempts(root), ...readLedger(join(root, 'proof', 'released'), 'check')].filter(record => record.state === 'FINISHED');
  if (!released) {
    missing.push('a release');
  } else {
    // The number of the ledger, which names the file, also after an interrupted release.
    const number = ledger.indexOf(released) + 1;
    const digest = released.candidateDigest;
    const mine = records.filter(record => record.candidateDigest === digest);
    lines.push(`candidate    ${short(digest)}  (release ${number}, version ${shown(versionOf(released))})`);
    if (versionOf(released) !== version) missing.push(`a release under version ${version}`);
    for (const record of mine) {
      const what = record.attempt !== undefined ? `attempt ${shown(record.attempt)}` : `check ${shown(record.check)} of the released code`;
      lines.push(`verdict      ${shown(record.verdict)}${record.reason ? ` ${shown(record.reason)}` : ''}  ${what}, version ${
        shown(versionOf(record))}, control ${short(record.controlDigest)}`);
    }
    if (released.recheck?.verdict !== 'ACCEPTED') broken.push('the release record holds no accepted check');
    else lines.push(`verdict      ACCEPTED  repeated at the release, control ${short(released.controlDigest)}`);
    // A release of an earlier version that the current rules refuse is not a contradiction: the
    // chain of this version has not reached a release yet.
    const current = mine.filter(record => record.controlDigest === control.controlDigest);
    const refused = current.some(record => record.verdict !== 'ACCEPTED');
    if (refused && versionOf(released) === version) broken.push('the current rules refuse the released candidate');
    else if (refused) lines.push('note         the current rules refuse the released candidate');
    else if (released.controlDigest !== control.controlDigest && current.length === 0) missing.push('a verdict under the current rules');

    const reviews = readReviews(root);
    // Every record of this candidate is looked at, not only the one that the release names.
    for (const record of reviews.filter(found => found.candidateDigest === digest && versionOf(found) === versionOf(released) && heard(found))) {
      if (!Array.isArray(record.findings)) continue;
      if (confirmedUnder(record, released.controlDigest) || confirmedUnder(record, control.controlDigest)) {
        broken.push(`review call ${shown(record.call)} holds a defect of the released candidate, confirmed`);
      } else if (confirmedIn(record)) {
        lines.push(`note         review call ${shown(record.call)}: confirmed under another control package, not repeated at the release`);
      }
      if (record.findings.some(finding => finding?.outcome === 'NOT_REPEATED')) {
        broken.push(`review call ${shown(record.call)} holds a finding of the released candidate that was not repeated; run: review --replay`);
      }
    }
    // A candidate can be refused through a note on the record of another one.
    for (const record of reviews) {
      if (refutedIn(record, digest, released.controlDigest) || refutedIn(record, digest, control.controlDigest)) {
        broken.push(`review call ${shown(record.call)} records a refusal of the released candidate`);
      } else if (record.refutes?.some(one => one.candidateDigest === digest)) {
        lines.push(`note         review call ${shown(record.call)}: refused under another control package`);
      }
    }
    const review = released.review;
    if (review?.waived !== undefined) {
      lines.push(`review       waived by the human: ${shown(review.waived)}`);
    } else if (review?.call !== undefined) {
      const record = reviews[review.call - 1];
      const qualified = record && reviews.some(found => found.state === 'FINISHED' && found.kind === 'known-defect' &&
        found.result === 'QUALIFIED' && found.reviewerDigest === record.reviewerDigest);
      if (record?.state !== 'FINISHED' || record.kind !== 'candidate' || record.candidateDigest !== digest ||
        versionOf(record) !== versionOf(released)) {
        broken.push(`review call ${shown(review.call)} is not a review of the released candidate`);
      } else {
        lines.push(`review       call ${shown(review.call)}  ${shown(record.result ?? record.reason)}  ${record.findings.length} findings`);
        if (record.result !== 'NO_CONFIRMED_DEFECT') broken.push(`review call ${shown(review.call)} is not a review without a confirmed defect`);
        if (!qualified) broken.push('no call shows that this reviewer found the known defect');
      }
    } else {
      missing.push('a review or a waiver');
    }

    const file = join(root, 'permits', 'release.json');
    let permission = null;
    try { permission = readJson(file); } catch (error) {
      if (error.code !== 'ENOENT') broken.push('permits/release.json cannot be read');
    }
    if (permission?.candidateDigest === digest && permission.review?.call !== undefined &&
      reviews[permission.review.call - 1]?.candidateDigest !== digest) {
      broken.push('the permission names a review of another candidate');
    }
    if (typeof released.allowedBy !== 'string') missing.push('a permission');
    else lines.push(`permission   allowed by a human, named in released/release-${number}.json`);
    try {
      releasedFiles(root, policy.editablePaths, digest);
    } catch {
      broken.push('the files in released/ differ from the release record');
    }
    lines.push(`release      ${number}  ${shown(released.releasedAt)}`);
  }
  const status = broken.length ? 'BROKEN' : missing.length ? 'INCOMPLETE' : 'COMPLETE';
  return { lines, status, missing, broken };
}
