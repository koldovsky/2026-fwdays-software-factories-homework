// Order of checks for one candidate. Every step stops at its first failure and a report is
// written in any case, with a record of each stage: control, candidate, structure, each group.
//   1. stop file                          STOPPED
//   2. covered files are readable         CONTROL_PACKAGE_INVALID
//   3. approval of the control digest     APPROVAL_MISSING, APPROVAL_INVALID, APPROVAL_STALE
//   4. pack is valid, every limit owned,  CONTROL_PACKAGE_INVALID, LIMIT_WITHOUT_OWNER,
//      every rule checked                 RULE_WITHOUT_CASE
//   5. read the candidate folder once     CANDIDATE_MISSING, CANDIDATE_FAILED, OUT_OF_SCOPE_CHANGE
//   6. content scan                       REJECTED UNSAFE_CONTENT, nothing is copied
//      then write the snapshot that is checked
//   7. structure rules, nothing runs yet  REJECTED STRUCTURE_VIOLATION
//   8. the pack judges the snapshot       TIMEOUT, ACCESS_DENIED, CANDIDATE_FAILED, STOPPED
//   9. the engine alone sets the verdict  REJECTED COUNTEREXAMPLE, CHECK_NOT_RUN, ACCEPTED
import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import {
  Refusal, assertNotStopped, cleanText, cleanValue, controlDigest, findUnsafe, isObject, isRelativePath, isText, isTime,
  matches, loadControl, oneLine, readVersions, toRefusal, treeDigest, walk, writeBytes, writeJson
} from './control.mjs';

export const editable = (editablePaths, path) =>
  editablePaths.some(entry => entry.endsWith('/') ? path.startsWith(entry) : path === entry);

// The path relative to root with "/", or null when it is not inside root.
export function insideRoot(root, path) {
  const inner = relative(realpathSync(root), realpathSync(path));
  return inner === '' || inner.split(sep)[0] === '..' || isAbsolute(inner) ? null : inner.split(sep).join('/');
}

// The candidate is the files inside editablePaths. Any other file must equal the sealed base;
// with `complete` (an executor's workspace) a missing base file is a change too.
export function readCandidate(source, { base, editablePaths, maxCandidateBytes, complete = false }) {
  let entries;
  try {
    if (!lstatSync(source).isDirectory()) throw new Error('not a folder');
    entries = walk(source);
  } catch {
    throw new Refusal('CANDIDATE_MISSING', 'the candidate folder cannot be read');
  }
  const files = new Map();
  let size = 0;
  for (const { path, regular } of entries) {
    // The digest lists one path per line, so a name may hold nothing but plain characters.
    if (!isRelativePath(path)) throw new Refusal('OUT_OF_SCOPE_CHANGE', `${path} is not a plain file name`);
    if (!regular) throw new Refusal('OUT_OF_SCOPE_CHANGE', `${path} is not a regular file`);
    const inScope = editable(editablePaths, path);
    const length = lstatSync(join(source, path)).size;
    if (!inScope && base.get(path)?.length !== length) throw new Refusal('OUT_OF_SCOPE_CHANGE', path);
    if (inScope && (size += length) > maxCandidateBytes) throw new Refusal('CANDIDATE_MISSING', 'the candidate is larger than the limit');
    const bytes = readFileSync(join(source, path));
    if (inScope) files.set(path, bytes);
    else if (!bytes.equals(base.get(path))) throw new Refusal('OUT_OF_SCOPE_CHANGE', path);
  }
  if (complete) {
    const present = new Set(entries.map(entry => entry.path));
    const removed = [...base.keys()].filter(path => !editable(editablePaths, path) && !present.has(path));
    if (removed.length) throw new Refusal('OUT_OF_SCOPE_CHANGE', `removed: ${removed.join(', ')}`);
  }
  if (files.size === 0) throw new Refusal('CANDIDATE_MISSING', 'no candidate file');
  try {
    for (const bytes of files.values()) new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Refusal('CANDIDATE_FAILED', 'a candidate file is not UTF-8 text');
  }
  return { files, digest: treeDigest(files) };
}

const STAGE = {
  runId: isText, stage: isText, role: isText, startedAt: isTime, finishedAt: isTime,
  status: value => value === 'passed' || value === 'failed'
};

export const stageRecord = (runId, stage, role, status, startedAt, finishedAt = new Date().toISOString()) =>
  ({ runId, stage, role, startedAt, finishedAt, status });

// Why the stage records of a report cannot be trusted, or null. An accepted report needs every
// stage of an accepted check, each one passed.
export function stageProblem(report) {
  const { stages, groups, verdict } = report;
  if (!Array.isArray(stages) || !stages.every(item => matches(item, STAGE))) return 'a stage record is incomplete';
  if (verdict !== 'ACCEPTED') return null;
  if (!Array.isArray(groups) || groups.length === 0) return 'no check group is recorded';
  const passed = new Set(stages.filter(item => item.status === 'passed').map(item => item.stage));
  const missing = ['control', 'candidate', 'structure', ...groups.map(group => group?.name)].filter(name => !passed.has(name));
  return missing.length || passed.size < stages.length ? `no passed stage record for: ${missing.join(', ') || 'a failed stage'}` : null;
}

export function newReport({ role, runId = randomUUID() }) {
  return {
    schema: 1, runId, requirement: null, node: process.version, role,
    startedAt: new Date().toISOString(), finishedAt: null,
    controlDigest: null, candidateDigest: null, candidateDir: null, isolation: null,
    groups: [], failedChecks: [], counterexample: null, breaches: [], stages: [],
    verdict: 'NOT_EARNED', reason: 'INTERNAL_ERROR', detail: '', release: 'NOT_ALLOWED'
  };
}

export function conclude(report, verdict, reason, detail = '') {
  return Object.assign(report, {
    finishedAt: new Date().toISOString(), verdict, reason, detail: oneLine(detail),
    release: verdict === 'ACCEPTED' ? 'WAIT_FOR_HUMAN' : 'NOT_ALLOWED'
  });
}

const RUNNER_REASONS = ['TIMEOUT', 'ACCESS_DENIED', 'CANDIDATE_FAILED', 'STOPPED'];
const isIds = value => Array.isArray(value) && value.every(isText);
const broken = part => new Refusal('CONTROL_PACKAGE_INVALID', `pack/checker.mjs ${part}`);

function assertInspection(found) {
  if (!isObject(found) || !isIds(found.checked) || !Array.isArray(found.breaches) ||
    !found.breaches.every(item => isObject(item) && isText(item.rule) && Number.isInteger(item.line))) throw broken('inspect');
}

// A group without valid answers has passed: null and the number of checks in `total`.
function assertJudged(judged) {
  const group = item => isObject(item) && isText(item.name) && Number.isFinite(item.ms) && isIds(item.failed) &&
    (item.passed === null ? Number.isInteger(item.total) : isIds(item.passed));
  if (!isObject(judged) || !Array.isArray(judged.groups) || !judged.groups.every(group) ||
    !(judged.failure === null || isObject(judged.failure))) throw broken('judge');
}

const groupCounts = groups => groups.map(({ name, passed, failed, total, ms }) =>
  ({ name, passed: passed === null ? null : passed.length, total: passed === null ? total : passed.length + failed.length, ms }));

function decide(report, control, inspection, judged) {
  if (judged.failure) {
    const { reason, detail } = judged.failure;
    return RUNNER_REASONS.includes(reason)
      ? conclude(report, 'NOT_EARNED', reason, detail)
      : conclude(report, 'NOT_EARNED', 'INTERNAL_ERROR', `unknown failure of the check: ${reason}`);
  }
  const failed = judged.groups.flatMap(group => group.failed);
  if (failed.length) {
    report.failedChecks = failed;
    report.counterexample = cleanValue(judged.counterexample ?? null);
    return conclude(report, 'REJECTED', 'COUNTEREXAMPLE');
  }
  const ran = judged.groups.flatMap(group => group.passed ?? []);
  if (inspection.checked.some(id => ran.includes(id))) {
    return conclude(report, 'NOT_EARNED', 'CONTROL_PACKAGE_INVALID', 'pack/checker.mjs: a check id is used by a rule and by a case');
  }
  const passed = new Set([control.policy.contentRule, ...inspection.checked, ...ran]);
  const missing = control.checkIds.filter(id => !passed.has(id));
  if (missing.length || passed.size !== control.checkIds.length) {
    return conclude(report, 'NOT_EARNED', 'CHECK_NOT_RUN', `no result for: ${missing.join(', ') || 'an unknown check id was reported'}`);
  }
  return conclude(report, 'ACCEPTED', null);
}

// `dir` is the kind of run folder: runs/<dir>/<runId>/. `feedback` is returned, not reported.
export async function checkCandidate({ root, source, role, dir = 'check' }) {
  const report = newReport({ role });
  const runDir = join(root, 'runs', dir, report.runId);
  let feedback = '';
  let open = null;
  const begin = stage => { open = { stage, startedAt: new Date().toISOString() }; };
  const end = (status = 'passed') => {
    report.stages.push(stageRecord(report.runId, open.stage, 'controller', status, open.startedAt));
    open = null;
  };
  try {
    begin('control');
    assertNotStopped(root);
    report.controlDigest = controlDigest(root);
    const control = await loadControl(root);
    const { policy, base } = control;
    Object.assign(report, { requirement: policy.requirement, controlDigest: control.controlDigest, isolation: policy.isolation.mode });
    end();

    begin('candidate');
    const candidate = readCandidate(source, { base, ...policy });
    report.candidateDigest = candidate.digest;
    end();

    begin('structure');

    const texts = new Map([...candidate.files].map(([path, bytes]) => [path, bytes.toString('utf8')]));
    const unsafe = [...texts.values()].flatMap(findUnsafe);
    if (unsafe.length) {
      // No snapshot and no candidate folder: unsafe content never reaches the records.
      report.breaches = unsafe.map(line => ({ rule: policy.contentRule, line }));
      end('failed');
      conclude(report, 'REJECTED', 'UNSAFE_CONTENT');
    } else {
      const snapshot = join(runDir, 'candidate');
      const sealed = [...base].filter(([path]) => !editable(policy.editablePaths, path));
      for (const [path, bytes] of [...sealed, ...candidate.files]) writeBytes(join(snapshot, path), bytes, { flag: 'wx' });
      report.candidateDir = insideRoot(root, source) ?? insideRoot(root, snapshot);

      const inspection = await control.checker.inspect(texts);
      assertInspection(inspection);
      if (inspection.breaches.length) {
        report.breaches = inspection.breaches.map(({ rule, line }) => ({ rule: cleanText(rule, 20), line }));
        end('failed');
        conclude(report, 'REJECTED', 'STRUCTURE_VIOLATION');
      } else {
        end();
        assertNotStopped(root);
        const judging = Date.now();
        const judged = await control.checker.judge({
          candidateDir: snapshot, timeoutMs: policy.checkTimeoutMs, isolation: policy.isolation.mode,
          stopped: () => { try { assertNotStopped(root); return false; } catch { return true; } }
        });
        assertJudged(judged);
        // The pack reports how long each group took; the groups run one after another.
        let at = judging;
        for (const { name, passed, failed, ms } of judged.groups) {
          report.stages.push(stageRecord(report.runId, name, 'controller', passed !== null && failed.length === 0 ? 'passed' : 'failed',
            new Date(at).toISOString(), new Date(at += ms).toISOString()));
        }
        // Recorded before anything else can stop the check: these groups did run.
        report.groups = groupCounts(judged.groups);
        assertNotStopped(root);
        // The pack reads its case files again, so the covered files must still be the approved ones.
        if (controlDigest(root) !== control.controlDigest) {
          throw new Refusal('APPROVAL_STALE', 'a covered file changed during the check');
        }
        feedback = typeof judged.feedback === 'string' ? cleanText(judged.feedback, 4000) : '';
        decide(report, control, inspection, judged);
      }
    }
  } catch (error) {
    const refusal = toRefusal(error);
    if (open) end('failed');
    conclude(report, 'NOT_EARNED', refusal.reason, refusal.detail);
  }
  const reportPath = join(runDir, 'report.json');
  writeJson(reportPath, report, { flag: 'wx' });
  return { report, reportPath, feedback };
}

export function asExpected(report, expect) {
  return report.verdict === expect.verdict && report.reason === expect.reason &&
    [...report.failedChecks].sort().join() === [...expect.failedChecks].sort().join();
}

// Both demo versions, checked by the same rules.
export async function runDemo(root) {
  const results = [];
  for (const version of readVersions(root).filter(item => item.demo)) {
    const source = join(root, 'pack', 'versions', version.name);
    const checked = await checkCandidate({ root, source, role: 'demo', dir: 'demo' });
    results.push({ version: version.name, ...checked, expected: asExpected(checked.report, version.expect) });
  }
  const digests = new Set(results.map(result => result.report.controlDigest));
  return { results, ok: results.every(result => result.expected) && digests.size === 1 && !digests.has(null) };
}
