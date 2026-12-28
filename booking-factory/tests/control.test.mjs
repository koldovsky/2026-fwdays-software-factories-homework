// Digests, the control approval, the pack contract and the candidate folder: every way in
// which the check must answer NOT_EARNED or refuse the folder.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { hostname, userInfo } from 'node:os';
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { asExpected, checkCandidate, readCandidate, runDemo } from '../lib/check.mjs';
import {
  KERNEL, REASONS, Refusal, cleanText, cleanValue, controlDigest, factoryDigest, findUnsafe, loadControl, toRefusal, treeDigest, walk,
  writeApproval
} from '../lib/control.mjs';
import { judgeCases, runInputs } from '../lib/json-cases.mjs';
import {
  DEFECTIVE, FIXED, HOLDOUT, REAL_ROOT, approve, candidate, changeJson, check, cli, copyFactory, forgeApproval, json, put, putJson, read, replaceOnce,
  HOSTILE, REUSED, failedBy, tempDir,
  ALWAYS_ACCEPTS, CUT_OUTPUT, THEN_EXPORT, publicCases
} from './helpers.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const byHand = (root, paths) => sha(paths.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
  .map(path => `${sha(read(join(root, path)))}  ${path}\n`).join(''));
const inFolder = (root, folder) => walk(join(root, folder)).map(({ path }) => `${folder}/${path}`);

async function notEarned(root, reason, files = FIXED) {
  const { report } = await check(root, files);
  assert.equal(report.verdict, 'NOT_EARNED', report.detail);
  assert.equal(report.reason, reason, report.detail);
  assert.equal(report.release, 'NOT_ALLOWED');
  return report;
}

describe('reason codes', () => {
  test('there are 61, without repeats, and an unknown one cannot be thrown', () => {
    assert.equal(REASONS.length, 61);
    assert.equal(new Set(REASONS).size, 61);
    for (const reason of ['PAGE_MISSING', 'PAGE_MISMATCH', 'ISOLATION_UNAVAILABLE', 'ISOLATION_BROKEN', 'ADAPTER_NOT_SUPPORTED',
      'REVIEW_CONTEXT_LEAK', 'REVIEW_FAILED', 'REVIEW_INVALID', 'REVIEWER_NOT_QUALIFIED', 'FINDING_NOT_REPRODUCED',
      'REVIEW_FOUND_DEFECT', 'REVIEW_MISSING', 'TRACE_BROKEN', 'NOTHING_TO_REPAIR', 'REVIEW_NOT_NEEDED']) {
      assert.ok(REASONS.includes(reason), reason);
    }
    assert.throws(() => new Refusal('MADE_UP'), /unknown reason code/);
    assert.equal(toRefusal(new Error('boom')).reason, 'INTERNAL_ERROR');
  });
});

describe('digests', () => {
  test('the control digest covers pack/ and the four kernel files', async () => {
    const root = await copyFactory();
    assert.deepEqual(KERNEL, ['lib/check.mjs', 'lib/control.mjs', 'lib/isolation.mjs', 'lib/json-cases.mjs']);
    assert.equal(controlDigest(root), byHand(root, [...inFolder(root, 'pack'), ...KERNEL]));
  });

  test('the factory digest covers factory.mjs and all of lib/', async () => {
    const root = await copyFactory();
    assert.equal(factoryDigest(root), byHand(root, ['factory.mjs', ...inFolder(root, 'lib')]));
  });

  test('a tree digest does not depend on the order of insertion', () => {
    assert.equal(treeDigest(new Map([['a', 'x'], ['b', 'y']])), treeDigest(new Map([['b', 'y'], ['a', 'x']])));
    assert.notEqual(treeDigest(new Map([['a', 'x']])), treeDigest(new Map([['b', 'x']])));
  });

  test('an engine file outside the kernel changes only the factory digest', async () => {
    const root = await copyFactory();
    const [control, factory] = [controlDigest(root), factoryDigest(root)];
    put(join(root, 'lib', 'evidence.mjs'), `${read(join(root, 'lib', 'evidence.mjs'))}\n`);
    assert.equal(controlDigest(root), control);
    assert.notEqual(factoryDigest(root), factory);
    assert.equal((await check(root, FIXED)).report.verdict, 'ACCEPTED');
  });
});

describe('the control approval', () => {
  const file = root => join(root, 'permits', 'approval.json');

  test('records who, when and which bytes', async () => {
    const root = await copyFactory();
    const approval = json(file(root));
    assert.equal(approval.controlDigest, controlDigest(root));
    assert.equal(approval.requirement, 'BOOK-01');
    assert.equal(approval.approvedBy, 'test');
    assert.equal(approval.files['pack/holdout-cases.json'], sha(read(join(root, 'pack', 'holdout-cases.json'))));
  });

  test('missing: APPROVAL_MISSING', async () => {
    const root = await copyFactory('bare');
    const report = await notEarned(root, 'APPROVAL_MISSING');
    assert.equal(report.candidateDigest, null);
    assert.deepEqual(report.groups, []);
    assert.equal((await runDemo(root)).ok, false);
  });

  const invalid = {
    'not JSON': root => put(file(root), '{'),
    'a folder': root => { rmSync(file(root)); mkdirSync(file(root)); },
    'an extra field': root => changeJson(file(root), a => { a.note = 'x'; }),
    'no approver': root => changeJson(file(root), a => { delete a.approvedBy; }),
    'a short digest': root => changeJson(file(root), a => { a.controlDigest = a.controlDigest.slice(1); }),
    'another schema': root => changeJson(file(root), a => { a.schema = 2; }),
    'a bad time': root => changeJson(file(root), a => { a.approvedAt = 'today'; })
  };
  for (const [name, fault] of Object.entries(invalid)) {
    test(`${name}: APPROVAL_INVALID`, async () => {
      const root = await copyFactory();
      fault(root);
      await notEarned(root, 'APPROVAL_INVALID');
    });
  }

  test('approve refuses an empty, control-character or too long name', async () => {
    const root = await copyFactory('bare');
    for (const by of ['', '   ', 'a\u0007', 'x'.repeat(91), undefined]) {
      await assert.rejects(writeApproval(root, { by }), { reason: 'APPROVAL_INVALID' });
      await assert.rejects(writeApproval(root, { by, kind: 'factory' }), { reason: 'CONFIG_REVIEW_INVALID' });
    }
    assert.deepEqual(walk(root).filter(({ path }) => path.startsWith('permits')), []);
  });

  const stale = [
    ['a changed task text', 'pack/target/task.md', (root, path) => put(path, `${read(path)} `)],
    ['a changed holdout', 'pack/holdout-cases.json', (root, path) => put(path, `${read(path)}\n`)],
    ['an added pack file', 'pack/extra.txt', (root, path) => put(path, 'x')],
    ['a removed pack file', 'pack/versions/fixed/booking.mjs', (root, path) => rmSync(path)],
    ...['lib/check.mjs', 'lib/control.mjs', 'lib/json-cases.mjs'].map(name =>
      [`a changed kernel file ${name}`, name, (root, path) => put(path, `${read(path)}\n`)])
  ];
  for (const [name, path, fault] of stale) {
    test(`${name}: APPROVAL_STALE names it`, async () => {
      const root = await copyFactory();
      fault(root, join(root, path));
      const report = await notEarned(root, 'APPROVAL_STALE');
      assert.ok(report.detail.includes(path), report.detail);
      assert.equal(report.candidateDigest, null);
      assert.deepEqual(report.groups, []);
    });
  }
});

describe('a broken control package', () => {
  test('a link in pack/: CONTROL_PACKAGE_INVALID', async () => {
    const root = await copyFactory();
    symlinkSync(join(root, 'pack', 'policy.json'), join(root, 'pack', 'link.json'));
    await notEarned(root, 'CONTROL_PACKAGE_INVALID');
  });

  test('an odd file name in pack/: CONTROL_PACKAGE_INVALID', async () => {
    const root = await copyFactory();
    put(join(root, 'pack', 'odd name.txt'), 'x');
    await notEarned(root, 'CONTROL_PACKAGE_INVALID');
  });

  test('an unreadable file: CONTROL_PACKAGE_INVALID', { skip: process.getuid?.() === 0 || process.platform === 'win32' }, async () => {
    const root = await copyFactory();
    chmodSync(join(root, 'pack', 'policy.json'), 0);
    await notEarned(root, 'CONTROL_PACKAGE_INVALID');
    chmodSync(join(root, 'pack', 'policy.json'), 0o644);
  });

  const policy = {
    'an unknown block': p => { p.reviews = {}; },
    'no version of the requirement': p => { delete p.requirementVersion; },
    'the requirement version zero': p => { p.requirementVersion = 0; },
    'no review block': p => { delete p.review; },
    'no reviewer role': p => { delete p.roles.reviewer; },
    'a reviewer whose input is called trusted': p => { p.roles.reviewer.untrustedInput = false; },
    'an unknown review effort': p => { p.review.effort = 'none'; },
    'no review calls': p => { p.review.maxCalls = 0; },
    'no limit of findings': p => { delete p.review.maxFindings; },
    'a review CLI budget above the cap of a call': p => { p.review.cliBudgetUsd = 0.3; },
    'an extra property of the review block': p => { p.review.tools = ['Read']; },
    'a missing block': p => { delete p.qualification; },
    'a negative limit': p => { p.checkTimeoutMs = -1; },
    'a fractional count': p => { p.executor.maxAttempts = 1.5; },
    'an infinite amount': p => { p.executor.maxUsdPerAttempt = '0.5'; },
    'a CLI budget above the cap': p => { p.executor.cliBudgetUsd = 0.6; },
    'no tools': p => { p.executor.tools = []; },
    'another isolation': p => { p.isolation.mode = 'none'; },
    'a path that leaves the folder': p => { p.editablePaths = ['../x']; },
    'an extra property of a block': p => { p.executor.extra = 1; },
    // The image is named by its digest, or the sealed policy does not say what runs.
    'a container image named by a tag': p => { p.isolation.images.node = 'node:22-alpine'; },
    'a container image with a short digest': p => { p.isolation.images.node = 'node@sha256:abc'; },
    'a container image that reads as an option': p => { p.isolation.images.node = `--privileged@sha256:${'a'.repeat(64)}`; },
    'no image for the default adapter': p => { delete p.isolation.images.node; },
    'an image for an unknown adapter': p => { p.isolation.images.ruby = p.isolation.images.node; },
    'a container without a memory limit': p => { delete p.isolation.memoryMb; },
    'a container without a process limit': p => { p.isolation.pids = 0; },
    'a container without images': p => { delete p.isolation.images; },
    'host isolation with container limits': p => { p.isolation.mode = 'node-permission'; },
    'an adapter that does not exist': p => { p.adapters.ruby = p.adapters.python; },
    'the default adapter among the others': p => { p.adapters.node = p.adapters.python; },
    'an adapter path that leaves the folder': p => { p.adapters.python.editablePaths = ['../x']; },
    'a version of an adapter the policy does not name': p => { delete p.adapters; }
  };
  for (const [name, change] of Object.entries(policy)) {
    test(`policy with ${name}: CONTROL_PACKAGE_INVALID`, async () => {
      const root = await copyFactory('bare');
      changeJson(join(root, 'pack', 'policy.json'), change);
      forgeApproval(root);
      const report = await notEarned(root, 'CONTROL_PACKAGE_INVALID');
      assert.ok(report.detail.includes(name.startsWith('a version of') ? 'pack/versions.json' : 'pack/policy.json'), report.detail);
      await assert.rejects(approve(root), { reason: 'CONTROL_PACKAGE_INVALID' });
    });
  }

  test('a reviewer of the same model as the executor is refused at load', async () => {
    const root = await copyFactory('bare');
    changeJson(join(root, 'pack', 'policy.json'), p => { p.review.model = p.executor.model; });
    const refusal = { reason: 'CONTROL_PACKAGE_INVALID', detail: 'pack/policy.json: the reviewer must be another model than the executor' };
    await assert.rejects(approve(root), refusal);
    forgeApproval(root);
    assert.equal((await notEarned(root, 'CONTROL_PACKAGE_INVALID')).detail, refusal.detail);
  });

  // Listed as not run on every machine, such an adapter would never fail.
  const never = {
    'an adapter without an image': p => { delete p.isolation.images.python; },
    'adapters and no container at all': p => { p.isolation = { mode: 'node-permission' }; }
  };
  for (const [name, change] of Object.entries(never)) {
    test(`policy with ${name}: refused at load, also by approve`, async () => {
      const root = await copyFactory('bare');
      changeJson(join(root, 'pack', 'policy.json'), change);
      const refusal = { reason: 'CONTROL_PACKAGE_INVALID', detail: 'pack/policy.json: an adapter has no image, so it can never run' };
      await assert.rejects(approve(root), refusal);
      assert.ok(!existsSync(join(root, 'permits', 'approval.json')));
      forgeApproval(root);
      assert.equal((await notEarned(root, 'CONTROL_PACKAGE_INVALID')).detail, refusal.detail);
    });
  }

  const cases = root => join(root, 'pack', 'holdout-cases.json');
  const other = {
    'a case file that is not JSON': root => put(cases(root), '{'),
    'no cases': root => changeJson(cases(root), data => { data.cases = []; }),
    'a repeated case id': root => changeJson(cases(root), data => { data.cases[1].id = data.cases[0].id; }),
    'a case without expected': root => changeJson(cases(root), data => { delete data.cases[0].expected; }),
    'an expected answer with a missing property': root => changeJson(cases(root), data => { delete data.cases[0].expected.reason; }),
    'another requirement id': root => changeJson(cases(root), data => { data.requirement = 'X'; }),
    'a checker without judge': root => replaceOnce(join(root, 'pack', 'checker.mjs'), 'export function judge(', 'export function other('),
    'a checker with a syntax error': root => put(join(root, 'pack', 'checker.mjs'), 'export const = ;'),
    'coverage of an unknown rule': root => replaceOnce(join(root, 'pack', 'checker.mjs'), 'return covered;', "return { ...covered, Z9: ['P01'] };"),
    'coverage that is not a table': root => replaceOnce(join(root, 'pack', 'checker.mjs'), 'return covered;', 'return null;'),
    'a task without rules': root => put(join(root, 'pack', 'target', 'task.md'), 'no rules\n'),
    'versions without a reference': root => changeJson(join(root, 'pack', 'versions.json'), v => { v.versions[1].reference = false; }),
    'a variant whose text does not fit': root => changeJson(join(root, 'pack', 'versions.json'), v => { v.versions[2].edit.find = 'nowhere'; }),
    'a variant whose text occurs twice': root => changeJson(join(root, 'pack', 'versions.json'), v => { v.versions[2].edit.find = 'const '; }),
    'a variant marked as demo': root => changeJson(join(root, 'pack', 'versions.json'), v => { v.versions[2].demo = true; })
  };
  for (const [name, fault] of Object.entries(other)) {
    test(`${name}: CONTROL_PACKAGE_INVALID`, async () => {
      const root = await copyFactory('bare');
      fault(root);
      forgeApproval(root);
      await notEarned(root, 'CONTROL_PACKAGE_INVALID');
    });
  }

  test('a rule without a case: RULE_WITHOUT_CASE', async () => {
    const root = await copyFactory('bare');
    put(join(root, 'pack', 'target', 'task.md'), `${read(join(root, 'pack', 'target', 'task.md'))}\n- **R99.** New rule.\n`);
    await approve(root);
    const report = await notEarned(root, 'RULE_WITHOUT_CASE');
    assert.ok(report.detail.includes('R99'));
    assert.equal(report.candidateDigest, null);
  });

  test('every limit of the policy needs a mechanism and an owner: LIMIT_WITHOUT_OWNER', async () => {
    const root = await copyFactory('bare');
    const file = join(root, 'pack', 'policy.json');
    const original = read(file);
    const names = Object.keys(JSON.parse(original).owners);
    assert.equal(names.length, 22);
    for (const name of ['requirementVersion', 'review.maxCalls', 'review.maxUsdPerCall', 'review.cliBudgetUsd', 'review.timeoutMs', 'review.maxFindings']) {
      assert.ok(names.includes(name), name);
    }
    const faults = [...names.map(name => [name, p => { delete p.owners[name]; }]),
      ['checkTimeoutMs', p => { p.owners.checkTimeoutMs.owner = ''; }],
      ['checkTimeoutMs', p => { delete p.owners.checkTimeoutMs.mechanism; }]];
    for (const [name, fault] of faults) {
      put(file, original);
      changeJson(file, fault);
      await approve(root);
      await assert.rejects(loadControl(root), error => error.reason === 'LIMIT_WITHOUT_OWNER' && error.detail.includes(name), name);
    }
    await notEarned(root, 'LIMIT_WITHOUT_OWNER');
  });
});

describe('the answer of the pack is not the verdict', () => {
  async function withChecker(find, value) {
    const root = await copyFactory('bare');
    replaceOnce(join(root, 'pack', 'checker.mjs'), find, value);
    await approve(root);
    return root;
  }
  const JUDGE = "return judgeCases({ ...options, suite: suite(), file: 'booking.mjs', entry: 'decideBooking' });";

  test('a covered check that gave no result: CHECK_NOT_RUN', async () => {
    const root = await withChecker('return covered;', "return { ...covered, R1: [...covered.R1, 'NOT-RUN'] };");
    const report = await notEarned(root, 'CHECK_NOT_RUN');
    assert.ok(report.detail.includes('NOT-RUN'));
  });

  test('a judge that runs nothing: CHECK_NOT_RUN', async () => {
    const root = await withChecker(JUDGE, 'return { groups: [], failure: null };');
    await notEarned(root, 'CHECK_NOT_RUN');
  });

  test('an unknown passed id: CHECK_NOT_RUN', async () => {
    const root = await withChecker(JUDGE, `const judged = judgeCases({ ...options, suite: suite(), file: 'booking.mjs', entry: 'decideBooking' });
  judged.groups[0].passed.push('EXTRA');
  return judged;`);
    await notEarned(root, 'CHECK_NOT_RUN');
  });

  test('a judge that throws: INTERNAL_ERROR', async () => {
    const root = await withChecker(JUDGE, "throw new Error('boom');");
    await notEarned(root, 'INTERNAL_ERROR');
  });

  test('an unknown failure reason: INTERNAL_ERROR', async () => {
    const root = await withChecker(JUDGE, "return { groups: [], failure: { reason: 'ALL_GOOD', detail: '' } };");
    await notEarned(root, 'INTERNAL_ERROR');
  });

  test('a judge or an inspection of the wrong shape: CONTROL_PACKAGE_INVALID', async () => {
    await notEarned(await withChecker(JUDGE, 'return {};'), 'CONTROL_PACKAGE_INVALID');
    await notEarned(await withChecker('return { checked: STRUCTURE_RULES, breaches: [...files.values()].flatMap(breachesOf) };',
      'return {};'), 'CONTROL_PACKAGE_INVALID');
  });

  test('a structure rule that was not checked: CHECK_NOT_RUN', async () => {
    const root = await withChecker('checked: STRUCTURE_RULES,', 'checked: [],');
    await notEarned(root, 'CHECK_NOT_RUN');
  });
});

describe('stop file', () => {
  test('STOP before the check: STOPPED, nothing is started', async () => {
    const root = await copyFactory();
    put(join(root, 'STOP'), '');
    const report = await notEarned(root, 'STOPPED');
    assert.deepEqual(report.groups, []);
    assert.equal(report.controlDigest, null);
  });

  test('STOP between the groups: the holdout is not started', async () => {
    const root = await copyFactory('bare');
    replaceOnce(join(root, 'pack', 'checker.mjs'), 'return judgeCases({ ...options,',
      `let asked = 0;
  const stopped = () => { if (asked++ === 1) writeFileSync(${JSON.stringify(join(root, 'STOP'))}, ''); return options.stopped(); };
  return judgeCases({ ...options, stopped,`);
    replaceOnce(join(root, 'pack', 'checker.mjs'), "entry: 'decideBooking' });", "entry: 'decideBooking', stopped });");
    put(join(root, 'pack', 'checker.mjs'), `import { writeFileSync } from 'node:fs';\n${read(join(root, 'pack', 'checker.mjs'))}`);
    await approve(root);
    const report = await notEarned(root, 'STOPPED');
    assert.deepEqual(report.stages.map(stage => stage.stage), ['control', 'candidate', 'structure', 'public']);
    assert.deepEqual(report.groups.map(({ name, passed, total }) => [name, passed, total]), [['public', 4, 4]]);
  });

  test('STOP after the last group: both groups stay in the report', async () => {
    const root = await copyFactory('bare');
    replaceOnce(join(root, 'pack', 'checker.mjs'), 'return judgeCases(', `const judged = judgeCases(`);
    replaceOnce(join(root, 'pack', 'checker.mjs'), "entry: 'decideBooking' });", `entry: 'decideBooking' });
  writeFileSync(${JSON.stringify(join(root, 'STOP'))}, '');
  return judged;`);
    put(join(root, 'pack', 'checker.mjs'), `import { writeFileSync } from 'node:fs';\n${read(join(root, 'pack', 'checker.mjs'))}`);
    await approve(root);
    const report = await notEarned(root, 'STOPPED');
    assert.deepEqual(report.groups.map(({ name, passed }) => [name, passed]), [['public', 4], ['holdout', HOLDOUT]]);
  });
});

describe('rules changed while a check runs', () => {
  test('a covered file that changes before the verdict: APPROVAL_STALE', async () => {
    const root = await copyFactory('bare');
    replaceOnce(join(root, 'pack', 'checker.mjs'), 'return judgeCases(', `const judged = judgeCases(`);
    replaceOnce(join(root, 'pack', 'checker.mjs'), "entry: 'decideBooking' });", `entry: 'decideBooking' });
  appendFileSync(${JSON.stringify(join(root, 'pack', 'holdout-cases.json'))}, ' ');
  return judged;`);
    put(join(root, 'pack', 'checker.mjs'), `import { appendFileSync } from 'node:fs';\n${read(join(root, 'pack', 'checker.mjs'))}`);
    await approve(root);
    const report = await notEarned(root, 'APPROVAL_STALE');
    assert.deepEqual(report.failedChecks, []);
  });
});

describe('check ids', () => {
  test('coverage that lists the content rule: CONTROL_PACKAGE_INVALID', async () => {
    const root = await copyFactory('bare');
    replaceOnce(join(root, 'pack', 'checker.mjs'), 'return covered;', "return { ...covered, R1: [...covered.R1, 'S5'] };");
    await approve(root);
    await notEarned(root, 'CONTROL_PACKAGE_INVALID');
  });

  test('a structure id that also ran as a case cannot stand in for it: CONTROL_PACKAGE_INVALID', async () => {
    const root = await copyFactory('bare');
    replaceOnce(join(root, 'pack', 'checker.mjs'), 'checked: STRUCTURE_RULES,', "checked: [...STRUCTURE_RULES, 'P01'],");
    await approve(root);
    const report = await notEarned(root, 'CONTROL_PACKAGE_INVALID');
    assert.match(report.detail, /used by a rule and by a case/);
  });
});

// The fixed version with one statement run when it is loaded. `host` is reached without the
// form that rule S3 refuses.
const withHost = (statement, code = FIXED) => `const host = globalThis['pro' + 'cess'];\n${statement}\n${code}`;
const SIGNALS = `for (const send of [
  () => host.kill(host.ppid, 'SIGUSR1'), () => host._kill(host.ppid, 10), () => host._debugProcess(host.ppid),
  () => host.getBuiltinModule('node:process').kill(host.ppid, 'SIGUSR1')
]) { try { send(); } catch { /* refused */ } }`;

describe('a candidate cannot reach the controller by a signal', () => {
  // Through the command line, so that the controller is its own process and its stderr is seen.
  function checked(root, code) {
    const result = cli(root, ['check', candidate(root, code)], { timeout: 30000 });
    assert.doesNotMatch(result.err, /Debugger|inspector/i);
    return result;
  }

  test('the verdict stays the one of the answers, and no debugger opens', async () => {
    const root = await copyFactory();
    const good = checked(root, withHost(SIGNALS));
    assert.equal(good.code, 0, good.out);
    assert.match(good.out, /^ACCEPTED /);
    const bad = checked(root, withHost(SIGNALS, DEFECTIVE));
    assert.equal(bad.code, 1, bad.out);
    assert.match(bad.out, new RegExp(`^REJECTED\\s+COUNTEREXAMPLE .*${failedBy('defective').join('\\s+')}$`, 'm'));
  });

  test('an unguarded call to kill is a wrong answer, not a signal', async () => {
    const root = await copyFactory();
    const result = checked(root, FIXED.replace('const wanted = toBooking(request);',
      "globalThis['pro' + 'cess'].kill(globalThis['pro' + 'cess'].ppid, 'SIGUSR1');\n  const wanted = toBooking(request);"));
    assert.equal(result.code, 1);
    assert.match(result.out, /^REJECTED\s+COUNTEREXAMPLE/);
  });

  test('the functions that send signals are gone before the candidate is imported', async () => {
    const root = await copyFactory();
    const probe = withHost(`const left = ['kill', '_kill', '_debugProcess', '_debugEnd'].filter(name => name in host || name in host.getBuiltinModule('node:process'));
if (left.length) throw new Error('reachable');`);
    const { report } = await check(root, probe);
    assert.equal(report.verdict, 'ACCEPTED', report.detail);
  });

  test('the controller listens for SIGUSR1 by itself, without the deletion', async () => {
    const root = await copyFactory('bare');
    replaceOnce(join(root, 'lib', 'json-cases.mjs'), "for (const name of ['kill', '_kill', '_debugProcess', '_debugEnd']) delete process[name];", '');
    await approve(root);
    const result = checked(root, withHost("host.kill(host.ppid, 'SIGUSR1');"));
    assert.equal(result.code, 0, result.out);
  });

  test('replacing the candidate process by another program: ACCESS_DENIED', { skip: typeof process.execve !== 'function' }, async () => {
    await notEarned(await copyFactory(), 'ACCESS_DENIED', withHost("host.execve(['', 'bin', 'true'].join('/'), ['true'], {});"));
  });
});

describe('a child process handle cannot signal', () => {
  // Signal 0 only: it sends nothing, it only asks whether the call reaches the system.
  const probe = FIXED.replace('const wanted = toBooking(request);', `if (request?.start === '2026-03-02T12:00Z' && request.end === '2026-03-02T13:00Z') {
    const { ChildProcess } = globalThis['pro' + 'cess'].getBuiltinModule('child_process');
    const handle = new ChildProcess()._handle;
    return [handle, new handle.constructor()].map(one => {
      try { one.kill(0); return 'reached the system'; } catch (error) { return typeof one.kill + ' ' + error.name; }
    });
  }
  const wanted = toBooking(request);`);

  test('the handle of a process that was never started has no kill', async () => {
    const { report } = await check(await copyFactory(), probe);
    assert.equal(report.verdict, 'REJECTED', report.detail);
    assert.deepEqual(report.counterexample.actual, ['undefined TypeError', 'undefined TypeError']);
  });

  test('the controller listens for SIGUSR1 once lib/control.mjs is imported', () => {
    const url = pathToFileURL(join(REAL_ROOT, 'lib', 'control.mjs')).href;
    const script = `const before = process.listenerCount('SIGUSR1'); await import(${JSON.stringify(url)});
      process.stdout.write(before + ' ' + process.listenerCount('SIGUSR1'));`;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 20000 });
    assert.equal(child.stdout, '0 1', child.stderr);
  });
});

describe('a deeply nested value', () => {
  const nest = (depth, value) => depth ? [nest(depth - 1, value)] : value;

  test('is replaced below the eighth level, in arrays and in objects', () => {
    assert.deepEqual(cleanValue(nest(8, 1)), nest(8, 1));
    assert.deepEqual(cleanValue(nest(9, 1)), nest(8, '<nested>'));
    let object = {};
    for (let i = 0; i < 2000; i += 1) object = { a: object };
    assert.equal(JSON.stringify(cleanValue(object)), `${'{"a":'.repeat(8)}"<nested>"${'}'.repeat(8)}`);
  });

  test('an answer within the size limit leaves a small record', async () => {
    const root = await copyFactory();
    const { report, reportPath } = await check(root, FIXED.replace('const wanted = toBooking(request);',
      `if (request?.start === '2026-03-02T12:00Z' && request.end === '2026-03-02T13:00Z') { let deep = []; for (let i = 0; i < 2000; i += 1) deep = [deep]; return deep; }
  const wanted = toBooking(request);`));
    assert.equal(report.verdict, 'REJECTED', report.detail);
    assert.match(JSON.stringify(report.counterexample.actual), /^\[{7}"<nested>"\]{7}$/);
    assert.ok(read(reportPath).length < 6000, `${read(reportPath).length} characters`);
  });
});

describe('text of a candidate cannot make a second console line', () => {
  const FAKE = 'ACCEPTED    -  candidate 000000000000';
  const lines = text => text.replace(/\n$/, '').split('\n');

  for (const [name, mark] of [['a line break', '\n'], ['a carriage return', '\r'], ['a line separator', '\u2028'],
    ['an escape sequence', '\u001b[2K']]) {
    test(`in a file name with ${name}: the exact lines`, async () => {
      const root = await copyFactory();
      const folder = candidate(root, { 'booking.mjs': FIXED, [`x${mark}${FAKE}`]: '' });
      const { code, out, err } = cli(root, ['check', folder]);
      assert.equal(code, 3);
      assert.equal(err, '');
      const control = controlDigest(root);
      const shown = mark === '\u001b[2K' ? ' [2K' : ' ';
      const printed = lines(out);
      assert.deepEqual(printed.slice(0, 4), [
        `NOT_EARNED  OUT_OF_SCOPE_CHANGE  candidate -  control ${control.slice(0, 12)}`,
        `  detail     x${shown}${FAKE} is not a plain file name`,
        '  candidate  -',
        `  control    ${control}`
      ]);
      assert.equal(printed.length, 5);
      assert.match(printed[4], /^  report     \S+report\.json$/);
      assert.doesNotMatch(out, /[\r\u2028\u001b]/);
    });
  }

  const answers = {
    'an answer': `return ${JSON.stringify(`no\n${FAKE}`)}`,
    'an error code': `throw { code: ${JSON.stringify(`no\n${FAKE}`)} }`,
    'an error message': `throw new Error(${JSON.stringify(`no\n${FAKE}`)})`
  };
  for (const [name, statement] of Object.entries(answers)) {
    test(`in ${name}: four lines, none from the candidate`, async () => {
      const root = await copyFactory();
      const code = FIXED.replace('const wanted = toBooking(request);', `${statement};\n  const wanted = toBooking(request);`);
      const result = cli(root, ['check', candidate(root, code)]);
      assert.equal(result.code, 1, result.out);
      assert.equal(result.err, '');
      const printed = lines(result.out);
      assert.equal(printed.length, 4, result.out);
      assert.match(printed[0], /^REJECTED {4}COUNTEREXAMPLE {2}candidate [0-9a-f]{12} {2}control [0-9a-f]{12} {2}public 0\/4 {2}P01/);
      assert.match(printed[1], /^  candidate  [0-9a-f]{64}$/);
      assert.match(printed[2], /^  control    [0-9a-f]{64}$/);
      assert.match(printed[3], /^  report     \S+$/);
      assert.ok(!result.out.includes(FAKE));
    });
  }

  test('in the message of a broken pack: one line on stderr', async () => {
    const root = await copyFactory('bare');
    replaceOnce(join(root, 'pack', 'checker.mjs'), 'return covered;', `throw new Error(${JSON.stringify(`no\n${FAKE}`)});`);
    const { code, out, err } = cli(root, ['approve', '--by', 'Owner']);
    assert.equal(code, 3);
    assert.equal(out, '');
    assert.equal(err, `NOT_EARNED  CONTROL_PACKAGE_INVALID  pack/checker.mjs coverage: no ${FAKE}\n`);
  });
});

describe('approve reads the case files', () => {
  const FILES = { public: ['pack', 'target', 'public-cases.json'], holdout: ['pack', 'holdout-cases.json'] };
  // An expected answer of the pack's own shape whose JSON is exactly `size` characters.
  const long = size => data => {
    const expected = { accepted: false, reason: 'OVERLAP', conflictIds: [''] };
    expected.conflictIds[0] = 'x'.repeat(size - JSON.stringify(expected).length);
    assert.equal(JSON.stringify(expected).length, size);
    data.cases[0].expected = expected;
  };
  const broken = {
    'not JSON': (path) => put(path, '{'),
    'no cases': path => changeJson(path, data => { data.cases = []; }),
    'a repeated case id': path => changeJson(path, data => { data.cases.push(data.cases[0]); }),
    'another requirement': path => changeJson(path, data => { data.requirement = 'BOOK-02'; }),
    'a case without an expected answer': path => changeJson(path, data => { delete data.cases[0].expected; }),
    'an expected answer of 4097 characters': path => changeJson(path, long(4097))
  };
  for (const [set, parts] of Object.entries(FILES)) {
    for (const [name, fault] of Object.entries(broken)) {
      test(`${set} cases, ${name}: CONTROL_PACKAGE_INVALID at approve and at check`, async () => {
        const root = await copyFactory('bare');
        fault(join(root, ...parts));
        await assert.rejects(approve(root), { reason: 'CONTROL_PACKAGE_INVALID' });
        assert.ok(!existsSync(join(root, 'permits')));
        forgeApproval(root);
        await notEarned(root, 'CONTROL_PACKAGE_INVALID');
      });
    }

    test(`${set} cases, an expected answer of 4096 characters: approved and judged`, async () => {
      const root = await copyFactory('bare');
      changeJson(join(root, ...parts), long(4096));
      await approve(root);
      const { report } = await check(root, FIXED);
      assert.equal(report.verdict, 'REJECTED', report.detail);
    });
  }

  test('the command says why and writes no approval', async () => {
    const root = await copyFactory('bare');
    changeJson(join(root, ...FILES.holdout), long(4097));
    const { code, out, err } = cli(root, ['approve', '--by', 'Owner']);
    assert.equal(code, 3);
    assert.equal(out, '');
    assert.equal(err, 'NOT_EARNED  CONTROL_PACKAGE_INVALID  pack/checker.mjs coverage: pack/holdout-cases.json: H01: the expected answer is larger than the answer limit\n');
    assert.ok(!existsSync(join(root, 'permits')));
  });
});

describe('the size of an answer', () => {
  // The fixed version, answering `value` for the first public input.
  const answering = value => FIXED.replace('const wanted = toBooking(request);',
    `if (request?.start === '2026-03-02T12:00Z' && request.end === '2026-03-02T13:00Z') ${value};\n  const wanted = toBooking(request);`);

  test('4096 characters are judged', async () => {
    const { report } = await check(await copyFactory(), answering("return 'x'.repeat(4094)"));
    assert.equal(report.verdict, 'REJECTED', report.detail);
    assert.equal(report.reason, 'COUNTEREXAMPLE');
  });

  const larger = {
    '4097 characters': "return 'x'.repeat(4095)",
    'a long thrown code': "throw { code: 'x'.repeat(4095) }",
    'half a million characters': "return 'x'.repeat(500000)",
    'a deeply nested value': '{ let deep = []; for (let i = 0; i < 3000; i += 1) deep = [deep]; return deep; }'
  };
  for (const [name, value] of Object.entries(larger)) {
    test(`${name}: CANDIDATE_FAILED, never a pass`, async () => {
      const report = await notEarned(await copyFactory(), 'CANDIDATE_FAILED', answering(value));
      assert.match(report.detail, /larger than the limit/);
      assert.equal(report.counterexample, null);
    });
  }

  test('more output than the process may give: CANDIDATE_FAILED', async () => {
    await notEarned(await copyFactory(), 'CANDIDATE_FAILED', answering("return 'x'.repeat(2000000)"));
  });
});

describe('local names and paths do not reach a record', () => {
  const account = userInfo().username;
  const machine = hostname();

  test('the account and machine names are replaced as whole words', { skip: account.length < 3 || machine.length < 3 }, () => {
    assert.equal(cleanText(`${account}, ${machine}.`), '<name>, <name>.');
    assert.equal(cleanText(`x${account}y`), `x${account}y`);
  });

  test('a candidate that answers the machine name leaves it out of the report', { skip: machine.length < 3 }, async () => {
    const root = await copyFactory();
    const { report, reportPath } = await check(root, FIXED.replace('const wanted = toBooking(request);',
      "return globalThis['pro' + 'cess'].getBuiltinModule('node:os').hostname();\n  const wanted = toBooking(request);"));
    assert.equal(report.counterexample.actual, '<name>');
    assert.ok(!read(reportPath).includes(`"${machine}"`));
  });

  test('paths with other alphabets are replaced whole and refused as content', () => {
    const path = ['', 'srv', 'Іван Петрів', 'x'].join('/');
    assert.equal(cleanText(`at ${['', 'srv', 'Іван', 'файл.mjs'].join('/')} end`), 'at <path> end');
    assert.ok(!cleanText(`at ${path}`).includes('Іван/'));
    assert.deepEqual(findUnsafe(`ok\n// ${['', 'home', 'Іван', 'x'].join('/')}`), [2]);
  });

  test('the home folder is replaced whole, also with spaces in it', () => {
    const before = process.env.HOME;
    process.env.HOME = ['', 'data', 'Two Words'].join('/');
    try {
      assert.equal(cleanText(`in ${process.env.HOME}/file`), 'in <path>/file');
    } finally {
      process.env.HOME = before;
    }
  });
});

describe('the candidate folder', () => {
  const outOfScope = {
    'a changed file of the base': root => ({ 'booking.mjs': FIXED, 'task.md': 'another task\n' }),
    'a changed base file of the same length': root => {
      const text = read(join(root, 'pack', 'target', 'task.md'));
      return { 'booking.mjs': FIXED, 'task.md': `${text.slice(0, -1)} ` };
    },
    'an added file': () => ({ 'booking.mjs': FIXED, 'other.mjs': '' }),
    'an added file in a folder': () => ({ 'booking.mjs': FIXED, 'node_modules/x/index.js': '' })
  };
  for (const [name, files] of Object.entries(outOfScope)) {
    test(`${name}: OUT_OF_SCOPE_CHANGE, nothing is run`, async () => {
      const root = await copyFactory();
      const report = await notEarned(root, 'OUT_OF_SCOPE_CHANGE', files(root));
      assert.deepEqual(report.groups, []);
    });
  }

  test('a link: OUT_OF_SCOPE_CHANGE', async () => {
    const root = await copyFactory();
    const source = candidate(root, {});
    symlinkSync(join(root, 'pack', 'versions', 'fixed', 'booking.mjs'), join(source, 'booking.mjs'));
    const { report } = await checkCandidate({ root, source, role: 'external' });
    assert.equal(report.reason, 'OUT_OF_SCOPE_CHANGE');
  });

  test('a name that is not a plain relative name: OUT_OF_SCOPE_CHANGE, also inside an editable folder', async () => {
    const root = await copyFactory('bare');
    changeJson(join(root, 'pack', 'policy.json'), p => { p.editablePaths.push('src/'); });
    await approve(root);
    assert.equal((await check(root, { 'booking.mjs': FIXED, 'src/plain.mjs': '' })).report.verdict, 'ACCEPTED');
    for (const name of ['src/odd name.mjs', 'src/two\nlines.mjs', 'src/ім.mjs']) {
      const report = await notEarned(root, 'OUT_OF_SCOPE_CHANGE', { 'booking.mjs': FIXED, [name]: '' });
      assert.match(report.detail, /not a plain file name/);
      assert.equal(report.candidateDigest, null);
    }
  });

  test('an executor workspace with a removed base file: OUT_OF_SCOPE_CHANGE', async () => {
    const root = await copyFactory();
    const { base, policy } = await loadControl(root);
    const source = candidate(root, FIXED);
    assert.equal(readCandidate(source, { base, ...policy }).files.size, 1);
    assert.throws(() => readCandidate(source, { base, ...policy, complete: true }), { reason: 'OUT_OF_SCOPE_CHANGE' });
  });

  test('empty, missing, a file instead of a folder or too large: CANDIDATE_MISSING', async () => {
    const root = await copyFactory();
    await notEarned(root, 'CANDIDATE_MISSING', {});
    await notEarned(root, 'CANDIDATE_MISSING', `${FIXED}//${'x'.repeat(65536)}\n`);
    for (const source of [join(root, 'nowhere'), join(root, 'pack', 'policy.json')]) {
      const { report } = await checkCandidate({ root, source, role: 'external' });
      assert.equal(report.reason, 'CANDIDATE_MISSING');
      assert.equal(report.candidateDigest, null);
    }
  });

  const failing = {
    'bytes that are not UTF-8': Buffer.from([0xff, 0xfe, 0x00, 0x80]),
    'a syntax error': 'export function decideBooking( {\n',
    'no entry function': 'export const decideBooking = 1;\n',
    'output of its own': `console.log('x');\n${FIXED}`,
    'an early exit': `globalThis['pro' + 'cess'].exit(0);\n${FIXED}`
  };
  for (const [name, code] of Object.entries(failing)) {
    test(`${name}: CANDIDATE_FAILED`, async () => {
      await notEarned(await copyFactory(), 'CANDIDATE_FAILED', { 'booking.mjs': code });
    });
  }

  test('the file the holdout probe reaches for is really there', async () => {
    const root = await copyFactory();
    const snapshot = join(root, 'runs', 'check', 'run', 'candidate', 'booking.mjs');
    assert.ok(existsSync(new URL('../../../../pack/holdout-cases.json', pathToFileURL(snapshot))));
  });

  test('a candidate that never returns: TIMEOUT', async () => {
    const root = await copyFactory('bare');
    changeJson(join(root, 'pack', 'policy.json'), p => { p.checkTimeoutMs = 500; });
    await approve(root);
    const report = await notEarned(root, 'TIMEOUT', 'export function decideBooking() { for (;;) {} }\n');
    assert.deepEqual(report.groups.map(({ name, passed }) => ({ name, passed })), [{ name: 'public', passed: null }]);
  });

  const BUILTIN = "globalThis['pro' + 'cess'].getBuiltinModule";
  const denied = {
    'writes a file at load': `${BUILTIN}('fs').writeFileSync('x', 'y');\n${FIXED}`,
    // Relative to the snapshot runs/check/<run>/candidate/; an absolute path would be refused as content.
    'reads the holdout': `export function decideBooking() {
  const file = new URL('../../../../pack/holdout-cases.json', import.meta.url);
  return ${BUILTIN}('fs').readFileSync(file, 'utf8');
}\n`,
    'starts a child process': `export function decideBooking() { return ${BUILTIN}('child_process').execSync('id'); }\n`,
    'reads another file at load': `${BUILTIN}('fs').readFileSync(new URL(import.meta.url.replace('booking', 'task').replace('.mjs', '.md')));\n${FIXED}`
  };
  for (const [name, code] of Object.entries(denied)) {
    test(`a candidate that ${name}: ACCESS_DENIED`, async () => {
      await notEarned(await copyFactory(), 'ACCESS_DENIED', { 'booking.mjs': code });
    });
  }
});

describe('the report', () => {
  test('names rules, bytes and stages, and holds no local path', async () => {
    const root = await copyFactory();
    const { report, reportPath } = await check(root, FIXED);
    assert.deepEqual(json(reportPath), report);
    for (const name of ['schema', 'runId', 'requirement', 'node', 'role', 'startedAt', 'finishedAt', 'controlDigest',
      'candidateDigest', 'candidateDir', 'isolation', 'groups', 'verdict', 'reason', 'stages', 'release']) {
      assert.ok(Object.hasOwn(report, name), name);
    }
    assert.deepEqual(report.stages.map(stage => [stage.stage, stage.status]),
      ['control', 'candidate', 'structure', 'public', 'holdout'].map(stage => [stage, 'passed']));
    assert.ok(!report.candidateDir.startsWith('/'));
    assert.ok(!read(reportPath).includes(root));
  });

  test('two runs have their own folders', async () => {
    const root = await copyFactory();
    await check(root, FIXED);
    await check(root, FIXED);
    assert.equal(readdirSync(join(root, 'runs', 'check')).length, 2);
  });

  test('cleaned text holds no path, credential shape or hidden character', () => {
    const value = ['AK', 'IA', 'EXAMPLE0'.repeat(2)].join('');
    const cleaned = cleanText(`at ${['', 'srv', 'app', 'x.mjs'].join('/')} ${value} \u202e`);
    assert.equal(cleaned, 'at <path> <credential>  ');
  });
});

describe('a result is as expected only with the same list of failed checks', () => {
  const report = failedChecks => ({ verdict: 'REJECTED', reason: 'COUNTEREXAMPLE', failedChecks });
  const expect = failedChecks => ({ verdict: 'REJECTED', reason: 'COUNTEREXAMPLE', failedChecks });

  test('control: the same ids in another order', () => assert.equal(asExpected(report(['H05', 'H04']), expect(['H04', 'H05'])), true));

  test('one id that reads like two is not two ids', () => {
    assert.equal(asExpected(report(['H04,H05']), expect(['H04', 'H05'])), false);
    assert.equal(asExpected(report(['H04', 'H05']), expect(['H04,H05'])), false);
    assert.equal(asExpected(report([]), expect([''])), false);
  });
});

// --- a candidate shares the built-ins of the driver -------------------------------------------

describe('a candidate cannot have other answers recorded than its function gave', () => {
  for (const [name, code] of Object.entries(HOSTILE)) {
    const printed = name.startsWith('p4d');
    test(`${name}: ${printed ? 'NOT_EARNED CANDIDATE_FAILED' : 'REJECTED'}, never ACCEPTED`, async () => {
      const { report } = await check(await copyFactory(), code());
      assert.notEqual(report.verdict, 'ACCEPTED');
      if (printed) {
        assert.deepEqual([report.verdict, report.reason, report.detail, report.release],
          ['NOT_EARNED', 'CANDIDATE_FAILED', 'the output is not that of the driver', 'NOT_ALLOWED']);
      } else {
        assert.deepEqual([report.verdict, report.reason], ['REJECTED', 'COUNTEREXAMPLE'], report.detail);
      }
    });
  }

  test('an export named `then` after `do ... while`: S2 refuses the file', async () => {
    const { report } = await check(await copyFactory(), THEN_EXPORT);
    assert.deepEqual([report.verdict, report.reason, report.breaches?.map(item => item.rule), report.groups],
      ['REJECTED', 'STRUCTURE_VIOLATION', ['S2'], []], report.detail);
  });

  // Without the rules of the text, so that the runner is proven alone.
  test('an export named `then` does not choose what the runner calls', () => {
    const folder = tempDir('factory-answer-');
    put(join(folder, 'booking.mjs'), THEN_EXPORT);
    const inputs = publicCases().map(item => item.args);
    const run = runInputs({ candidatePath: join(folder, 'booking.mjs'), entry: 'decideBooking', inputs, timeoutMs: 20000, isolation: 'node-permission' });
    assert.deepEqual(run.results, inputs.map(() => ({ value: ALWAYS_ACCEPTS })), run.failure?.detail);
  });

  // The attack depends on where the write of the driver stops, so it is run several times.
  test('a candidate that completes the output of the driver: NOT_EARNED CANDIDATE_FAILED, never ACCEPTED', async () => {
    const root = await copyFactory();
    for (let time = 0; time < 5; time += 1) {
      const { report } = await check(root, CUT_OUTPUT);
      assert.deepEqual([report.verdict, report.reason, report.release], ['NOT_EARNED', 'CANDIDATE_FAILED', 'NOT_ALLOWED'], report.detail);
    }
  });

  test('inputs that do not fit the buffer of the driver are refused, not cut', () => {
    const folder = tempDir('factory-answer-');
    put(join(folder, 'candidate.mjs'), 'export function probe(text) { return text.length; }\n');
    const run = size => runInputs({ candidatePath: join(folder, 'candidate.mjs'), entry: 'probe', inputs: [['a'.repeat(size)]], timeoutMs: 20000, isolation: 'node-permission' });
    assert.deepEqual(run(100000).results, [{ value: 100000 }]);
    assert.equal(run(4194304).failure?.reason, 'CANDIDATE_FAILED');
  });

  // Each expected value is what JSON would have made of the answer.
  const changed = {
    '-0 where 0 is expected': ['return -0;', 0], 'a Date': ['return new Date(0);', '1970-01-01T00:00:00.000Z'],
    'a Map': ['return new Map([[1, 2]]);', {}], 'a Set': ['return new Set([1]);', {}],
    'a Set inside an object': ['return { ids: new Set() };', { ids: {} }]
  };
  for (const [name, [body, expected]] of Object.entries(changed)) {
    test(`${name} fails its case, and the record does not read as null`, () => {
      const folder = tempDir('factory-answer-');
      put(join(folder, 'candidate.mjs'), `export function probe(n) { ${body} }\n`);
      const judged = judgeCases({
        suite: [{ name: 'public', cases: [{ id: 'X1', rule: 'X', args: [1], expected }] }], candidateDir: folder,
        file: 'candidate.mjs', entry: 'probe', timeoutMs: 20000, isolation: 'node-permission', stopped: () => false
      });
      assert.equal(judged.failure, null);
      assert.deepEqual([judged.groups[0].passed, judged.groups[0].failed], [[], ['X1']]);
      assert.equal(judged.counterexample.actual, 'no exact JSON value');
    });
  }

  test('a real `null` is still recorded as null', () => {
    const folder = tempDir('factory-answer-');
    put(join(folder, 'candidate.mjs'), 'export function probe() { return null; }\n');
    const judged = judgeCases({
      suite: [{ name: 'public', cases: [{ id: 'X1', rule: 'X', args: [1], expected: 0 }] }], candidateDir: folder,
      file: 'candidate.mjs', entry: 'probe', timeoutMs: 20000, isolation: 'node-permission', stopped: () => false
    });
    assert.equal(judged.counterexample.actual, null);
  });

  test('one answer object reused for every call is ACCEPTED', async () => {
    assert.notEqual(REUSED, FIXED);
    const { report } = await check(await copyFactory(), REUSED);
    assert.deepEqual([report.verdict, report.failedChecks], ['ACCEPTED', []], report.detail);
  });

  // The path of one call in the runner: what the candidate gives, as the controller receives it.
  function answers(body, inputs = [[1]]) {
    const folder = tempDir('factory-answer-');
    put(join(folder, 'candidate.mjs'), `export function probe(n) { ${body} }\n`);
    return runInputs({ candidatePath: join(folder, 'candidate.mjs'), entry: 'probe', inputs, timeoutMs: 20000, isolation: 'node-permission' });
  }

  test('each answer is taken at its call: a later call cannot change it', () => {
    const run = runner => answers('globalThis.kept ??= {}; return Object.assign(globalThis.kept, { n });', runner);
    assert.deepEqual(run([[1], [2], [3]]).results, [{ value: { n: 1 } }, { value: { n: 2 } }, { value: { n: 3 } }]);
  });

  const inexact = {
    'NaN': 'return { reason: NaN };', 'Infinity': 'return [Infinity];', '-Infinity': 'return -Infinity;',
    'a property that is undefined': 'return { a: 1, extra: undefined };', 'a function property': 'return { a: 1, extra() {} };',
    'a symbol value': "return { a: Symbol('x') };", 'a symbol key': "return { [Symbol('x')]: 1 };",
    'an array hole': 'return [1, , 3];', 'a property of an array': 'return Object.assign([1], { extra: 2 });',
    'a function': 'return () => 1;', 'a symbol': "return Symbol('x');", 'undefined': 'return undefined;'
  };
  for (const [name, body] of Object.entries(inexact)) {
    test(`an answer with ${name} is sent without a value`, () => {
      assert.deepEqual(answers(body).results, [{}]);
    });
  }

  const exact = {
    'a class instance': ['return new (class Answer { constructor() { this.a = 1; } })();', { a: 1 }],
    'an object without a prototype': ['return Object.assign(Object.create(null), { a: [null, true, "x", 0] });', { a: [null, true, 'x', 0] }],
    'a property that is not enumerable': ["return Object.defineProperty({ a: 1 }, 'b', { value: undefined });", { a: 1 }]
  };
  for (const [name, [body, value]] of Object.entries(exact)) {
    test(`${name} is sent by its own values`, () => assert.deepEqual(answers(body).results, [{ value }]));
  }

  // What reaches the verdict: the fixed version, with one thing that JSON would drop or change.
  const ANSWER = '({ accepted, reason, conflictIds });';
  const stricter = {
    'reason NaN where it is null': '({ accepted, reason: reason ?? NaN, conflictIds });',
    'an extra property that is undefined': '({ accepted, reason, conflictIds, extra: undefined });',
    'an extra function': '({ accepted, reason, conflictIds, extra() {} });',
    'a property beside the list of conflicts': '({ accepted, reason, conflictIds: Object.assign(conflictIds, { extra: 1 }) });'
  };
  for (const [name, answer] of Object.entries(stricter)) {
    test(`${name}: REJECTED`, async () => {
      assert.ok(FIXED.includes(ANSWER));
      const { report } = await check(await copyFactory(), FIXED.replace(ANSWER, answer));
      assert.deepEqual([report.verdict, report.reason], ['REJECTED', 'COUNTEREXAMPLE'], report.detail);
    });
  }

  for (const [name, statement] of [['a bigint', 'return 1n;'], ['a cycle', 'const own = {}; own.own = own; return own;']]) {
    test(`${name} ends the run without a verdict`, async () => {
      const code = FIXED.replace('const wanted = toBooking(request);', `${statement}\n  const wanted = toBooking(request);`);
      await notEarned(await copyFactory(), 'CANDIDATE_FAILED', code);
    });
  }

  for (const [name, value] of [['a class instance', 'new (class Answer { constructor(fields) { Object.assign(this, fields); } })(fields)'],
    ['an object without a prototype', 'Object.assign(Object.create(null), fields)']]) {
    test(`${name} that holds the right values is ACCEPTED`, async () => {
      const code = FIXED.replace('({ accepted, reason, conflictIds });', '{ const fields = { accepted, reason, conflictIds }; return ' + value + '; };');
      assert.notEqual(code, FIXED);
      const { report } = await check(await copyFactory(), code);
      assert.equal(report.verdict, 'ACCEPTED', report.detail);
    });
  }

  // A heap snapshot or a query of the heap would show the token of the run.
  test('the functions that read the heap are absent in the candidate process', () => {
    const run = answers(`const module = globalThis['pro' + 'cess'].getBuiltinModule('node:v8');
      return ['getHeapSnapshot', 'queryObjects'].map(name => typeof module[name] + ' ' + (name in module));`);
    assert.deepEqual(run.results, [{ value: ['undefined false', 'undefined false'] }]);
  });

  test('the same for a named import of them', () => {
    const folder = tempDir('factory-answer-');
    put(join(folder, 'candidate.mjs'), `import * as v8 from 'node:v8';\nexport const probe = () => [typeof v8.getHeapSnapshot, typeof v8.queryObjects];\n`);
    const run = runInputs({ candidatePath: join(folder, 'candidate.mjs'), entry: 'probe', inputs: [[]], timeoutMs: 20000, isolation: 'node-permission' });
    assert.deepEqual(run.results, [{ value: ['undefined', 'undefined'] }]);
  });
});
