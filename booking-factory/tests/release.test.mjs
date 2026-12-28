// Release: a human permission for one digest, an accepted report and a repeated check. Every
// refusal leaves released/ as it was. Then resume, and the qualification it depends on.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { join, sep } from 'node:path';
import { describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { controlDigest, factoryDigest } from '../lib/control.mjs';
import { rehearse } from '../lib/executor.mjs';
import { releasedDiffers } from '../lib/page.mjs';
import { qualify } from '../lib/qualify.mjs';
import { allowRelease } from '../lib/release.mjs';
import {
  DEFECTIVE, FIXED, HOLDOUT, WAIVED, failedBy, approve, changeJson, check, copyFactory, json, put, putJson, read, renew, replaceOnce, tempDir, forgeApproval, launchOf, series, standIn, allowPaged, releaseHost, checkReleasedHost
} from './helpers.mjs';

const permit = root => join(root, 'permits', 'release.json');
const released = (root, name = 'booking.mjs') => join(root, 'released', name);
const record = (root, number = 1) => join(root, 'released', `release-${number}.json`);
const SECOND = `${FIXED}\n`;

// An accepted report of the fixed version and a permission for its digest.
async function allowed(code = FIXED) {
  const root = await copyFactory('ready');
  const checked = await check(root, code);
  assert.equal(checked.report.verdict, 'ACCEPTED', checked.report.detail);
  await allowPaged(root, { candidateDigest: checked.report.candidateDigest, by: 'Owner' });
  return { root, ...checked };
}

async function refused(root, reportPath, reason) {
  const before = existsSync(join(root, 'released')) ? readdirSync(join(root, 'released')).sort().join() : null;
  await assert.rejects(releaseHost(root, reportPath), error => {
    assert.equal(error.reason, reason, error.message);
    return true;
  });
  assert.equal(existsSync(join(root, 'released')) ? readdirSync(join(root, 'released')).sort().join() : null, before);
}

describe('a release', () => {
  test('writes exactly the accepted bytes and one finished record', async () => {
    const { root, report, reportPath } = await allowed();
    const result = await releaseHost(root, reportPath);
    assert.equal(result.number, 1);
    assert.equal(read(released(root)), FIXED);
    const saved = json(record(root));
    assert.equal(saved.state, 'FINISHED');
    assert.equal(saved.candidateDigest, report.candidateDigest);
    assert.equal(saved.controlDigest, controlDigest(root));
    assert.equal(saved.report, report.runId);
    assert.equal(saved.allowedBy, 'Owner');
    assert.equal(saved.recheck.verdict, 'ACCEPTED');
    assert.deepEqual(saved.recheck.groups.map(group => [group.name, group.passed]), [['public', 4], ['holdout', HOLDOUT]]);
    assert.equal(saved.stages.at(-1).stage, 'release');
    assert.ok(saved.releasedAt >= saved.startedAt);
  });

  test('the same candidate again: ALREADY_RELEASED', async () => {
    const { root, reportPath } = await allowed();
    await releaseHost(root, reportPath);
    await refused(root, reportPath, 'ALREADY_RELEASED');
  });

  test('without a report: REPORT_MISSING', async () => {
    const { root, reportPath } = await allowed();
    rmSync(reportPath);
    await refused(root, reportPath, 'REPORT_MISSING');
  });

  const broken = {
    'is not JSON': path => put(path, '{'),
    'is a folder': path => { rmSync(path); mkdirSync(path); },
    'is null': path => put(path, 'null'),
    'has no candidateDir': path => changeJson(path, r => { delete r.candidateDir; }),
    'points outside with ..': path => changeJson(path, r => { r.candidateDir = '../elsewhere'; }),
    'has no run id': path => changeJson(path, r => { delete r.runId; }),
    'names another requirement': path => changeJson(path, r => { r.requirement = 'X'; }),
    'has another control digest': path => changeJson(path, r => { r.controlDigest = '0'.repeat(64); }),
    'has no candidate digest': path => changeJson(path, r => { r.candidateDigest = null; })
  };
  for (const [name, fault] of Object.entries(broken)) {
    test(`a report that ${name}: REPORT_INVALID`, async () => {
      const { root, reportPath } = await allowed();
      fault(reportPath);
      await refused(root, reportPath, 'REPORT_INVALID');
    });
  }

  const stages = {
    'loses a role': r => { delete r.stages[0].role; },
    'loses a status': r => { delete r.stages[1].status; },
    'holds a failed stage': r => { r.stages[2].status = 'failed'; },
    'has no holdout stage': r => { r.stages.pop(); },
    'has no stages': r => { delete r.stages; },
    'has no groups': r => { r.groups = []; }
  };
  for (const [name, fault] of Object.entries(stages)) {
    test(`an accepted report that ${name}: RECORD_INVALID`, async () => {
      const { root, reportPath } = await allowed();
      changeJson(reportPath, fault);
      await refused(root, reportPath, 'RECORD_INVALID');
    });
  }

  test('a run id that is not a UUID: REPORT_INVALID', async () => {
    const { root, reportPath } = await allowed();
    for (const runId of ['any text', '../x', `${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)} and more`, 7]) {
      changeJson(reportPath, r => { r.runId = runId; });
      await refused(root, reportPath, 'REPORT_INVALID');
    }
  });

  test('released/ that is a link: RECORD_INVALID, the target is untouched', async () => {
    const { root, reportPath } = await allowed();
    const target = tempDir();
    put(join(target, 'booking.mjs'), 'untouched\n');
    symlinkSync(target, join(root, 'released'));
    await assert.rejects(releaseHost(root, reportPath), { reason: 'RECORD_INVALID' });
    assert.deepEqual(readdirSync(target), ['booking.mjs']);
    assert.equal(read(join(target, 'booking.mjs')), 'untouched\n');
  });

  test('a link inside released/: RECORD_INVALID, the target is untouched', async () => {
    const { root, reportPath } = await allowed();
    const target = join(tempDir(), 'outside.mjs');
    put(target, 'untouched\n');
    mkdirSync(join(root, 'released'));
    symlinkSync(target, released(root));
    await assert.rejects(releaseHost(root, reportPath), { reason: 'RECORD_INVALID' });
    assert.equal(read(target), 'untouched\n');
    assert.deepEqual(readdirSync(join(root, 'released')), ['booking.mjs']);
  });

  test('a rejected report: NOT_ACCEPTED', async () => {
    const root = await copyFactory('ready');
    const { report, reportPath } = await check(root, DEFECTIVE);
    await allowPaged(root, { candidateDigest: report.candidateDigest, by: 'Owner' });
    await refused(root, reportPath, 'NOT_ACCEPTED');
  });

  test('a rejected report edited to ACCEPTED cannot release the defective candidate', async () => {
    const root = await copyFactory('ready');
    const { report, reportPath } = await check(root, DEFECTIVE);
    await allowPaged(root, { candidateDigest: report.candidateDigest, by: 'Owner' });
    changeJson(reportPath, r => {
      r.verdict = 'ACCEPTED';
      r.reason = null;
      r.failedChecks = [];
      r.groups[1].passed = 24;
      for (const stage of r.stages) stage.status = 'passed';
    });
    await refused(root, reportPath, 'NOT_ACCEPTED');
    assert.ok(!existsSync(join(root, 'released')));
  });

  test('an accepted report pointed at other bytes: CANDIDATE_DIGEST_MISMATCH', async () => {
    const { root, reportPath } = await allowed();
    changeJson(reportPath, r => { r.candidateDir = 'pack/versions/defective'; });
    await refused(root, reportPath, 'CANDIDATE_DIGEST_MISMATCH');
  });

  test('a candidate changed after its report: CANDIDATE_DIGEST_MISMATCH', async () => {
    const { root, report, reportPath } = await allowed();
    put(join(root, report.candidateDir, 'booking.mjs'), DEFECTIVE);
    await refused(root, reportPath, 'CANDIDATE_DIGEST_MISMATCH');
  });

  test('a removed candidate: CANDIDATE_MISSING', async () => {
    const { root, report, reportPath } = await allowed();
    rmSync(join(root, report.candidateDir), { recursive: true });
    await refused(root, reportPath, 'CANDIDATE_MISSING');
  });

  test('without a permission: PERMISSION_MISSING', async () => {
    const { root, reportPath } = await allowed();
    rmSync(permit(root));
    await refused(root, reportPath, 'PERMISSION_MISSING');
  });

  const permissions = {
    'is not JSON': path => put(path, '{'),
    'has an extra field': path => changeJson(path, p => { p.all = true; }),
    'has no name': path => changeJson(path, p => { delete p.allowedBy; }),
    'is for another control package': path => changeJson(path, p => { p.controlDigest = '0'.repeat(64); })
  };
  for (const [name, fault] of Object.entries(permissions)) {
    test(`a permission that ${name}: PERMISSION_INVALID`, async () => {
      const { root, reportPath } = await allowed();
      fault(permit(root));
      await refused(root, reportPath, 'PERMISSION_INVALID');
    });
  }

  test('allow refuses a short digest or an empty name', async () => {
    const root = await copyFactory();
    for (const [candidateDigest, by] of [['abc', 'Owner'], ['a'.repeat(64), ''], [undefined, 'Owner']]) {
      await assert.rejects(allowRelease(root, { candidateDigest, by, waived: WAIVED }), { reason: 'PERMISSION_INVALID' });
    }
    assert.ok(!existsSync(permit(root)));
  });

  test('a permission for another accepted digest: RELEASE_DIGEST_MISMATCH', async () => {
    const { root } = await allowed();
    const second = await check(root, SECOND);
    assert.equal(second.report.verdict, 'ACCEPTED');
    await refused(root, second.reportPath, 'RELEASE_DIGEST_MISMATCH');
  });

  test('a changed control package: APPROVAL_STALE; approved anew, the old report is REPORT_INVALID', async () => {
    const { root, reportPath } = await allowed();
    put(join(root, 'pack', 'holdout-cases.json'), `${read(join(root, 'pack', 'holdout-cases.json'))}\n`);
    await refused(root, reportPath, 'APPROVAL_STALE');
    await renew(root);
    await refused(root, reportPath, 'REPORT_INVALID');
  });

  test('a changed engine file: CONFIG_REVIEW_STALE', async () => {
    const { root, reportPath } = await allowed();
    put(join(root, 'lib', 'release.mjs'), `${read(join(root, 'lib', 'release.mjs'))}\n`);
    await refused(root, reportPath, 'CONFIG_REVIEW_STALE');
  });

  test('without a factory approval or a qualification', async () => {
    const { root, reportPath } = await allowed();
    rmSync(join(root, 'proof', 'qualification.json'));
    await refused(root, reportPath, 'QUALIFICATION_STALE');
    rmSync(join(root, 'permits', 'factory-approval.json'));
    await refused(root, reportPath, 'CONFIG_REVIEW_MISSING');
  });

  test('STOP: STOPPED', async () => {
    const { root, reportPath } = await allowed();
    put(join(root, 'STOP'), '');
    await refused(root, reportPath, 'STOPPED');
    await assert.rejects(allowRelease(root, { candidateDigest: 'a'.repeat(64), by: 'Owner', waived: WAIVED }), { reason: 'STOPPED' });
  });

  // Right answers where it is first checked, another behaviour under runs/release/.
  const atRecheck = wrong => FIXED.replace('const wanted = toBooking(request);',
    `if (new Error().stack.includes('/release/')) ${wrong};\n  const wanted = toBooking(request);`);

  test('the repeated check rejects: NOT_ACCEPTED', async () => {
    const { root, reportPath } = await allowed(atRecheck('return null'));
    await refused(root, reportPath, 'NOT_ACCEPTED');
  });

  test('the repeated check earns no verdict: its code', async () => {
    const root = await copyFactory('bare');
    changeJson(join(root, 'pack', 'policy.json'), p => { p.checkTimeoutMs = 1000; });
    await renew(root);
    const checked = await check(root, atRecheck('for (;;) {}'));
    await allowPaged(root, { candidateDigest: checked.report.candidateDigest, by: 'Owner' });
    await refused(root, checked.reportPath, 'TIMEOUT');
  });
});

describe('resume', () => {
  // A folder where the released file belongs makes the write fail after the record is opened.
  async function interrupted() {
    const world = await allowed();
    mkdirSync(released(world.root), { recursive: true });
    await assert.rejects(releaseHost(world.root, world.reportPath));
    assert.equal(json(record(world.root)).state, 'STARTED');
    rmSync(released(world.root), { recursive: true });
    return world;
  }
  const stageOf = root => {
    const { candidateDigest, controlDigest } = json(record(root));
    return join(root, 'runs', 'release-staging', `release-1.${controlDigest}.${candidateDigest}.tmp`);
  };

  test('finishes the same record, once', async () => {
    const { root, reportPath } = await interrupted();
    const { startedAt } = json(record(root));
    const result = await releaseHost(root, reportPath);
    assert.equal(result.number, 1);
    assert.equal(json(record(root)).state, 'FINISHED');
    assert.equal(json(record(root)).startedAt, startedAt);
    assert.ok(!existsSync(record(root, 2)));
    await refused(root, reportPath, 'ALREADY_RELEASED');
  });

  test('factory recovery: an interrupted release reuses only its own staged file', async () => {
    const { root, reportPath } = await interrupted();
    const { candidateDigest, startedAt } = json(record(root));
    const stage = stageOf(root);
    assert.ok(existsSync(stage), 'the interrupted write is staged outside released/');
    const unknown = join(root, 'runs', 'release-staging', 'other.tmp');
    const legacy = released(root, 'booking.mjs.12345678-1234-4234-8234-123456789abc.tmp');
    put(stage, 'partial write');
    put(unknown, 'another operation');
    put(legacy, 'legacy orphan');
    assert.equal((await releaseHost(root, reportPath)).number, 1);
    assert.deepEqual([json(record(root)).state, json(record(root)).startedAt], ['FINISHED', startedAt]);
    assert.equal(read(released(root)), FIXED);
    assert.equal(existsSync(stage), false);
    assert.equal(read(unknown), 'another operation');
    assert.equal(read(legacy), 'legacy orphan');
    assert.equal(releasedDiffers(root, candidateDigest, ['booking.mjs']), true);
    rmSync(legacy);
    assert.equal(releasedDiffers(root, candidateDigest, ['booking.mjs']), false);
  });

  test('factory recovery: a staging symlink is refused and left untouched', async () => {
    const { root, reportPath } = await interrupted();
    const stage = stageOf(root);
    const unrelated = join(tempDir(), 'unrelated.txt');
    put(unrelated, 'keep');
    if (existsSync(stage)) rmSync(stage);
    mkdirSync(join(root, 'runs', 'release-staging'), { recursive: true });
    symlinkSync(unrelated, stage);
    await refused(root, reportPath, 'RECORD_INVALID');
    assert.equal(json(record(root)).state, 'STARTED');
    assert.equal(read(stage), 'keep');
    assert.equal(read(unrelated), 'keep');
  });

  test('factory recovery: an existing release lock stays in place until the operator removes it', async () => {
    const { root, report, reportPath } = await allowed();
    const lock = join(root, 'runs', 'release.lock');
    const before = read(permit(root));
    mkdirSync(lock, { recursive: true });
    await refused(root, reportPath, 'RELEASE_INCOMPLETE');
    await assert.rejects(allowPaged(root, { candidateDigest: report.candidateDigest, by: 'Other operator' }),
      { reason: 'RELEASE_INCOMPLETE' });
    assert.equal(read(permit(root)), before);
    assert.deepEqual(readdirSync(lock), []);
    rmSync(lock, { recursive: true });
    assert.equal((await releaseHost(root, reportPath)).number, 1);
  });

  test('release staging refuses a different device before opening a ledger entry', async () => {
    const root = await copyFactory('bare');
    const module = join(root, 'lib', 'release.mjs');
    replaceOnce(module, 'assertReleaseDevice(directory.dev, destination, paths);',
      'assertReleaseDevice(directory.dev + 1, destination, paths);');
    await renew(root);
    const { report, reportPath } = await check(root, FIXED);
    await allowPaged(root, { candidateDigest: report.candidateDigest, by: 'Owner' });
    const { release } = await import(pathToFileURL(module).href);
    await assert.rejects(release(root, reportPath, { contained: null }),
      error => error.reason === 'RECORD_INVALID' && /must share a filesystem/.test(error.message));
    assert.equal(existsSync(record(root)), false);
    assert.equal(existsSync(released(root)), false);
    assert.equal(existsSync(join(root, 'runs', 'release.lock')), false);
  });

  test('allow of another candidate while one is unfinished: RELEASE_INCOMPLETE, the permission stays', async () => {
    const { root, reportPath } = await interrupted();
    const second = await check(root, SECOND);
    const before = read(permit(root));
    await assert.rejects(allowPaged(root, { candidateDigest: second.report.candidateDigest, by: 'Owner' }), { reason: 'RELEASE_INCOMPLETE' });
    assert.equal(read(permit(root)), before);
    assert.equal((await releaseHost(root, reportPath)).number, 1);
  });

  // Also a permission for it, written some other way, releases nothing.
  test('release of another candidate while one is unfinished: RELEASE_INCOMPLETE', async () => {
    const { root } = await interrupted();
    const second = await check(root, SECOND);
    changeJson(permit(root), p => { p.candidateDigest = second.report.candidateDigest; });
    await refused(root, second.reportPath, 'RELEASE_INCOMPLETE');
  });

  test('the unfinished candidate itself can be allowed again', async () => {
    const { root, report, reportPath } = await interrupted();
    await allowPaged(root, { candidateDigest: report.candidateDigest, by: 'Owner' });
    assert.equal((await releaseHost(root, reportPath)).number, 1);
  });

  test('an unfinished release of older rules does not refuse allow', async () => {
    const { root } = await interrupted();
    changeJson(record(root), r => { r.controlDigest = '0'.repeat(64); });
    const second = await check(root, SECOND);
    await allowPaged(root, { candidateDigest: second.report.candidateDigest, by: 'Owner' });
    assert.equal(json(permit(root)).candidateDigest, second.report.candidateDigest);
  });

  test('an unfinished record of older rules stays and does not block', async () => {
    const { root, reportPath } = await interrupted();
    changeJson(record(root), r => { r.controlDigest = '0'.repeat(64); });
    assert.equal((await releaseHost(root, reportPath)).number, 2);
    assert.equal(json(record(root)).state, 'STARTED');
  });

  test('a second release after a finished one gets the next number', async () => {
    const { root, reportPath } = await allowed();
    await releaseHost(root, reportPath);
    const second = await check(root, SECOND);
    await allowPaged(root, { candidateDigest: second.report.candidateDigest, by: 'Owner' });
    assert.equal((await releaseHost(root, second.reportPath)).number, 2);
    assert.equal(read(released(root)), SECOND);
  });

  const ledgerFaults = {
    'a record without a digest': root => putJson(record(root), { state: 'FINISHED' }),
    'a gap': root => putJson(record(root, 2), { state: 'FINISHED' }),
    'a record that is not JSON': root => put(record(root), '{')
  };
  for (const [name, fault] of Object.entries(ledgerFaults)) {
    test(`${name} in released/: RECORD_INVALID`, async () => {
      const { root, reportPath } = await allowed();
      fault(root);
      await refused(root, reportPath, 'RECORD_INVALID');
      assert.ok(!existsSync(released(root)));
    });
  }
});

test('factory recovery: the release recheck holds its permit and detects a changed permit before writing', async () => {
  const root = await copyFactory('bare');
  const scratch = tempDir('factory-release-overlap-');
  const trigger = join(scratch, 'trigger.json');
  const resultFile = join(scratch, 'result.json');
  const child = join(scratch, 'allow.mjs');
  const fromCopy = name => JSON.stringify(pathToFileURL(join(root, 'lib', name)).href);
  put(child, `
import { writeFileSync } from 'node:fs';
import { writePage } from ${fromCopy('page.mjs')};
import { allowRelease } from ${fromCopy('release.mjs')};
const [root, digest, resultFile] = process.argv.slice(2);
await writePage(root);
try {
  await allowRelease(root, { candidateDigest: digest, by: 'Other operator', waived: ${JSON.stringify(WAIVED)} }, { contained: null });
  writeFileSync(resultFile, JSON.stringify({ changed: true }));
} catch (error) {
  writeFileSync(resultFile, JSON.stringify({ changed: false, reason: error.reason, detail: error.message }));
}
`);
  // The controller starts the second process while the first is inside the recheck. No timing
  // delay is needed, and the checker still runs the full original judgment afterward.
  replaceOnce(join(root, 'pack', 'checker.mjs'), 'export function judge(options) {', `export function judge(options) {
  const fs = process.getBuiltinModule('node:fs');
  const trigger = ${JSON.stringify(trigger)};
  if (options.candidateDir.startsWith(${JSON.stringify(join(root, 'runs', 'release') + sep)}) && fs.existsSync(trigger)) {
    const change = JSON.parse(fs.readFileSync(trigger, 'utf8'));
    fs.unlinkSync(trigger);
    if (change.digest) {
      const run = process.getBuiltinModule('node:child_process').spawnSync(process.execPath, [
        ${JSON.stringify(child)}, ${JSON.stringify(root)}, change.digest, ${JSON.stringify(resultFile)}
      ], { encoding: 'utf8', timeout: 15000 });
      if (run.status !== 0) throw new Error(run.stderr || String(run.error));
    } else {
      const file = ${JSON.stringify(permit(root))};
      const approval = JSON.parse(fs.readFileSync(file, 'utf8'));
      fs.writeFileSync(file, JSON.stringify({ ...approval, allowedBy: change.allowedBy }));
    }
  }`);
  await renew(root);
  const first = await check(root, FIXED);
  const second = await check(root, SECOND);
  assert.equal(first.report.verdict, 'ACCEPTED');
  assert.equal(second.report.verdict, 'ACCEPTED');
  await allowPaged(root, { candidateDigest: first.report.candidateDigest, by: 'Owner' });
  putJson(trigger, { digest: second.report.candidateDigest });
  assert.equal((await releaseHost(root, first.reportPath)).number, 1);
  const result = json(resultFile);
  assert.equal(result.changed, false, JSON.stringify(result));
  assert.equal(result.reason, 'RELEASE_INCOMPLETE');
  assert.equal(json(permit(root)).candidateDigest, first.report.candidateDigest);
  assert.equal(json(record(root)).candidateDigest, first.report.candidateDigest);
  await allowPaged(root, { candidateDigest: second.report.candidateDigest, by: 'Other operator' });
  putJson(trigger, { allowedBy: 'Replacement operator' });
  await refused(root, second.reportPath, 'PERMISSION_INVALID');
  assert.equal(read(released(root)), FIXED);
  assert.equal(json(permit(root)).allowedBy, 'Replacement operator');
  await allowPaged(root, { candidateDigest: second.report.candidateDigest, by: 'Other operator' });
  assert.equal((await releaseHost(root, second.reportPath)).number, 2);
});

describe('qualification', () => {
  const qualification = root => join(root, 'proof', 'qualification.json');

  test('records every version, its expected and observed verdict and the repeats', async () => {
    const root = await copyFactory('ready');
    const saved = json(qualification(root));
    assert.equal(saved.passed, true);
    assert.equal(saved.repeats, 3);
    assert.equal(saved.controlDigest, controlDigest(root));
    assert.equal(saved.factoryDigest, factoryDigest(root));
    // Without Docker the versions of the second adapter are listed as not run, never as observed.
    assert.deepEqual(saved.versions.map(v => [v.name, v.observed.length, v.observed[0]?.reason, v.observed[0]?.failedChecks, v.differing, v.status]), [
      ['defective', 3, 'COUNTEREXAMPLE', failedBy('defective'), 0, undefined], ['fixed', 3, null, [], 0, undefined],
      ['wrong-order', 3, 'COUNTEREXAMPLE', failedBy('wrong-order'), 0, undefined], ['added-import', 3, 'STRUCTURE_VIOLATION', [], 0, undefined],
      ['first-release', 3, 'COUNTEREXAMPLE', failedBy('first-release'), 0, undefined],
      ['defective-py', 0, undefined, undefined, 0, 'not-run-here'], ['fixed-py', 0, undefined, undefined, 0, 'not-run-here']
    ]);
  });

  const edited = {
    'an observed verdict edited': r => { r.versions[1].observed[0].verdict = 'REJECTED'; },
    'an observed reason edited': r => { r.versions[0].observed[2].reason = null; },
    'other failed checks': r => { r.versions[0].observed[0].failedChecks = []; },
    'a repeat missing': r => { r.versions[2].observed.pop(); },
    'a version missing': r => { r.versions.pop(); },
    'another version name': r => { r.versions[3].name = 'other'; },
    'no versions': r => { delete r.versions; }
  };
  for (const [name, fault] of Object.entries(edited)) {
    test(`a record that says passed with ${name}: QUALIFICATION_FAILED`, async () => {
      const { root, reportPath } = await allowed();
      changeJson(qualification(root), fault);
      assert.equal(json(qualification(root)).passed, true);
      await refused(root, reportPath, 'QUALIFICATION_FAILED');
    });
  }

  async function fails(root) {
    assert.equal((await qualify(root)).passed, false);
    assert.equal(json(qualification(root)).passed, false);
  }

  // A candidate runs from a snapshot with a random run id and cannot tell the repeats apart, so
  // the instability is put into the pack's judge: its fifth call is the second check of `fixed`.
  test('a repeat that differs fails it, and nothing is released: QUALIFICATION_FAILED', async () => {
    const root = await copyFactory('bare');
    replaceOnce(join(root, 'pack', 'checker.mjs'), 'export function judge(options) {\n  return judgeCases(',
      `let calls = 0;
export function judge(options) {
  const judged = judged_(options);
  if (calls++ === 4) judged.groups[1].failed.push(judged.groups[1].passed.pop());
  return judged;
}
function judged_(options) {
  return judgeCases(`);
    await renew(root);
    const saved = json(qualification(root));
    assert.equal(saved.passed, false);
    assert.deepEqual(saved.versions.map(v => [v.name, v.differing]),
      [['defective', 0], ['fixed', 1], ['wrong-order', 0], ['added-import', 0], ['first-release', 0], ['defective-py', 0], ['fixed-py', 0]]);
    const fresh = await check(root, FIXED);
    await allowPaged(root, { candidateDigest: fresh.report.candidateDigest, by: 'Owner' });
    await refused(root, fresh.reportPath, 'QUALIFICATION_FAILED');
  });

  // The same verdict and the same failed checks, in another order, is still a differing repeat.
  test('repeats that fail the same checks in another order are counted as differing', async () => {
    const root = await copyFactory('bare');
    changeJson(join(root, 'pack', 'versions.json'), list => {
      list.versions.push({
        name: 'extra-ids', demo: false, reference: false,
        expect: { verdict: 'REJECTED', reason: 'COUNTEREXAMPLE', failedChecks: ['P01', 'P03', 'P04'] },
        from: 'fixed', edit: { path: 'booking.mjs', find: 'conflictIds = [])', replace: "conflictIds = ['z'])" }
      });
    });
    // Four versions reach the judge first (the added import does not, and Python does not run without
    // Docker): call 13, counted from zero, is the second check of the new one.
    replaceOnce(join(root, 'pack', 'checker.mjs'), 'export function judge(options) {\n  return judgeCases(',
      `let calls = 0;
export function judge(options) {
  const judged = judged_(options);
  if (calls++ === 13) judged.groups[0].failed.reverse();
  return judged;
}
function judged_(options) {
  return judgeCases(`);
    await renew(root);
    const saved = json(qualification(root));
    assert.deepEqual(saved.versions.map(v => v.differing), [0, 0, 0, 0, 0, 0, 0, 1]);
    assert.equal(saved.passed, false);
  });

  test('a wrong expected verdict fails it', async () => {
    const root = await copyFactory('bare');
    replaceOnce(join(root, 'pack', 'versions.json'), JSON.stringify(failedBy('wrong-order')).replaceAll(',', ', '), '["H04"]');
    await approve(root);
    await fails(root);
  });

  test('without an approval nothing is qualified', async () => {
    const root = await copyFactory('bare');
    await assert.rejects(qualify(root), { reason: 'APPROVAL_MISSING' });
    assert.ok(!existsSync(qualification(root)));
  });

  test('a weakened checker, approved, does not qualify', async () => {
    const root = await copyFactory('bare');
    replaceOnce(join(root, 'pack', 'checker.mjs'), "entry: 'decideBooking' });", "entry: 'decideBooking', compare: () => true });");
    await approve(root);
    await fails(root);
  });
});

describe('the policy takes only untrustedInput: true', () => {
  const labels = {
    false: executor => { executor.untrustedInput = false; },
    missing: executor => { delete executor.untrustedInput; },
    'the text "true"': executor => { executor.untrustedInput = 'true'; },
    'the number 1': executor => { executor.untrustedInput = 1; }
  };
  for (const [name, change] of Object.entries(labels)) {
    test(`${name}: CONTROL_PACKAGE_INVALID at approve and at every command that loads the policy`, async () => {
      const { root, report, reportPath } = await allowed();
      const before = read(join(root, 'permits', 'approval.json'));
      changeJson(join(root, 'pack', 'policy.json'), p => change(p.roles.executor));
      const expected = { reason: 'CONTROL_PACKAGE_INVALID' };
      await assert.rejects(approve(root), expected);
      assert.equal(read(join(root, 'permits', 'approval.json')), before);

      // An approval of these bytes, written by hand: the commands refuse the pack by themselves.
      forgeApproval(root);
      const checked = await check(root, FIXED);
      assert.equal(checked.report.verdict, 'NOT_EARNED');
      assert.equal(checked.report.reason, 'CONTROL_PACKAGE_INVALID');
      await assert.rejects(qualify(root), expected);
      await assert.rejects(allowRelease(root, { candidateDigest: report.candidateDigest, by: 'Owner', waived: WAIVED }), expected);
      await assert.rejects(releaseHost(root, reportPath), expected);
      const paid = await series(root, [launchOf(FIXED)]);
      assert.equal(paid.refusal?.reason, 'CONTROL_PACKAGE_INVALID');
      assert.equal(paid.log.length, 0);
      const stand = standIn(root, { launches: [launchOf(FIXED)] });
      assert.equal((await rehearse({ root, command: stand.command })).reason, 'CONTROL_PACKAGE_INVALID');
      assert.equal(stand.log().length, 0);
      assert.ok(!existsSync(join(root, 'released')));
    });
  }
});

describe('one check of the released code for each code and rules', () => {
  test('releases A, B, A: the third check is the first record, and two records stay', async () => {
    const { root, report, reportPath } = await allowed();
    await releaseHost(root, reportPath);
    const first = await checkReleasedHost(root);
    const second = await check(root, SECOND);
    await allowPaged(root, { candidateDigest: second.report.candidateDigest, by: 'Owner' });
    await releaseHost(root, second.reportPath);
    assert.equal((await checkReleasedHost(root)).written, true);
    await allowPaged(root, { candidateDigest: report.candidateDigest, by: 'Owner' });
    assert.equal((await releaseHost(root, reportPath)).number, 3);
    const third = await checkReleasedHost(root);
    assert.deepEqual([third.check, third.runId, third.written], [1, first.runId, undefined]);
    assert.deepEqual(readdirSync(join(root, 'proof', 'released')).filter(name => name.endsWith('.json')).sort(), ['check-1.json', 'check-2.json']);
  });
});
