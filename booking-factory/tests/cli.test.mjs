// The command line of a throw-away copy: exit codes, usage, the drills and the evidence.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { controlDigest, factoryDigest } from '../lib/control.mjs';
import { DEFECTIVE, FIXED, approve, candidate, check, cli, copyFactory, json, put, read, replaceOnce, renew } from './helpers.mjs';

const DRILL_IDS = ['BASE', 'D01', 'D02', 'D03', 'D04', 'D05a', 'D05b', 'D06', 'D07a', 'D07b', 'D08', 'D09', 'D10', 'D11',
  'D12', 'D13', 'D14', 'D15', 'D16', 'D17', 'D18', 'D19', 'D22', 'D23', 'D30', 'D34', 'D35', 'D37', 'D38', 'D39',
  'D41a', 'D41b', 'D41c', 'D51', 'D52', 'D54'];

describe('usage', () => {
  const wrong = [
    [], ['nonsense'], ['toString'], ['__proto__'], ['approve'], ['approve', '--by'], ['approve', 'Name'],
    ['approve', '--by', 'A', 'B'], ['approve', '--factory'], ['check'], ['check', 'a', 'b'], ['demo', 'x'], ['drills', 'x'],
    ['qualify', 'x'], ['evidence', 'x'], ['price', 'x'], ['execute'], ['execute', '--now'], ['allow'], ['allow', 'abc', '--by', 'A'],
    ['allow', 'a'.repeat(64)], ['release'], ['release', 'a', 'b']
  ];
  test('a wrong command line prints the usage, exits 2 and writes nothing', async () => {
    const root = await copyFactory('bare');
    for (const args of wrong) {
      const { code, err } = cli(root, args);
      assert.equal(code, 2, args.join(' '));
      assert.match(err, /^usage: node factory\.mjs <command>/, args.join(' '));
    }
    assert.deepEqual(readdirSync(root).sort(), ['factory.mjs', 'lib', 'pack']);
  });
});

describe('verdicts and exit codes', () => {
  test('demo: 1 without an approval, 0 with both verdicts', async () => {
    const root = await copyFactory('bare');
    const before = cli(root, ['demo']);
    assert.equal(before.code, 1);
    assert.equal(before.out.match(/NOT_EARNED\s+APPROVAL_MISSING/g).length, 2);
    assert.equal(cli(root, ['approve', '--by', 'Owner']).code, 0);
    assert.equal(json(join(root, 'permits', 'approval.json')).approvedBy, 'Owner');
    const after = cli(root, ['demo']);
    assert.equal(after.code, 0, after.out);
    assert.match(after.out, /^REJECTED\s+COUNTEREXAMPLE\s+candidate [0-9a-f]{12}\s+control [0-9a-f]{12}\s+public 4\/4\s+holdout 23\/24\s+H04$/m);
    assert.match(after.out, /^ACCEPTED\s+-\s+candidate [0-9a-f]{12}\s+control [0-9a-f]{12}\s+public 4\/4\s+holdout 24\/24$/m);
    assert.ok(after.out.includes(controlDigest(root)));
  });

  test('check: 0 accepted, 1 rejected, 3 not earned', async () => {
    const root = await copyFactory();
    assert.equal(cli(root, ['check', candidate(root, FIXED)]).code, 0);
    assert.equal(cli(root, ['check', candidate(root, DEFECTIVE)]).code, 1);
    const missing = cli(root, ['check', join(root, 'nowhere')]);
    assert.equal(missing.code, 3);
    assert.match(missing.out, /NOT_EARNED\s+CANDIDATE_MISSING/);
  });

  test('approve --factory, allow and release: 0, and a second release is refused with 3', async () => {
    const root = await copyFactory('ready');
    assert.equal(cli(root, ['approve', '--factory', '--by', 'Owner']).code, 0);
    assert.equal(json(join(root, 'permits', 'factory-approval.json')).factoryDigest, factoryDigest(root));
    const { report, reportPath } = await check(root, FIXED);
    assert.equal(cli(root, ['allow', report.candidateDigest, '--by', 'Owner']).code, 0);
    const done = cli(root, ['release', reportPath]);
    assert.equal(done.code, 0, done.err);
    assert.match(done.out, new RegExp(`RELEASED\\s+candidate ${report.candidateDigest}`));
    const again = cli(root, ['release', reportPath]);
    assert.equal(again.code, 3);
    assert.match(again.err, /NOT_EARNED\s+ALREADY_RELEASED/);
  });

  test('a refusal before any report: exit 3 with its code', async () => {
    const root = await copyFactory('bare');
    const refused = cli(root, ['qualify']);
    assert.equal(refused.code, 3);
    assert.match(refused.err, /NOT_EARNED\s+APPROVAL_MISSING/);
    put(join(root, 'STOP'), '');
    const stopped = cli(root, ['drills']);
    assert.equal(stopped.code, 3);
    assert.match(stopped.err, /STOPPED/);
  });

  test('price prints "не визначено" with the reason', async () => {
    const root = await copyFactory('bare');
    const { code, out } = cli(root, ['price']);
    assert.equal(code, 0);
    assert.match(out, /не визначено {2}NO_ACCEPTED_CHANGES/);
  });

  test('qualify: 0 passed, 1 failed', async () => {
    const root = await copyFactory();
    assert.equal(cli(root, ['qualify']).code, 0);
    replaceOnce(join(root, 'pack', 'versions.json'), '"failedChecks": ["H08"]', '"failedChecks": ["H04"]');
    assert.equal(cli(root, ['approve', '--by', 'Owner']).code, 0);
    const failed = cli(root, ['qualify']);
    assert.equal(failed.code, 1);
    assert.match(failed.out, /QUALIFICATION_FAILED/);
  });
});

describe('drills and evidence', () => {
  test('evidence writes proof/ and every drill passes, all in a throw-away copy', async () => {
    const root = await copyFactory();
    const { code, out, err } = cli(root, ['evidence']);
    assert.equal(code, 0, out + err);
    assert.match(out, /passed 36 of 36, not run here 0/);
    assert.deepEqual(readdirSync(join(root, 'proof')).sort(),
      ['demo-defective.json', 'demo-fixed.json', 'drills.json', 'qualification.json']);
    const drills = json(join(root, 'proof', 'drills.json'));
    assert.equal(Object.keys(drills)[0], 'summary');
    assert.deepEqual(drills.drills.map(drill => drill.id), DRILL_IDS);
    assert.deepEqual(drills.drills.filter(drill => drill.status !== 'pass'), []);
    assert.equal(new Set(drills.drills.map(drill => drill.id.replace(/[a-z]$/, '')).filter(id => id !== 'BASE')).size, 31);
    // D54's control: with the recount call removed, the same page is allowed.
    assert.deepEqual(drills.drills.find(drill => drill.id === 'D54').without, { observed: 'ALLOWED' });
    assert.ok(JSON.stringify(drills.summary).length < 2000);
    assert.equal(drills.controlDigest, controlDigest(root));
    assert.equal(drills.factoryDigest, factoryDigest(root));

    // A stop keeps the results; a run that then fails at the clean copy takes them away.
    put(join(root, 'STOP'), '');
    assert.equal(cli(root, ['evidence']).code, 3);
    assert.equal(readdirSync(join(root, 'proof')).length, 4);
    rmSync(join(root, 'STOP'));
    rmSync(join(root, 'permits', 'approval.json'));
    assert.match(cli(root, ['evidence']).err, /CLEAN_COPY_FAILED/);
    assert.deepEqual(readdirSync(join(root, 'proof')), ['qualification.json']);
    assert.equal(cli(root, ['approve', '--by', 'Owner']).code, 0);
    for (const name of readdirSync(join(root, 'proof'))) assert.ok(!read(join(root, 'proof', name)).includes(root), name);
  });

  // D37 passes only when the comparison of the clean copy's demo refuses (detail "differs").
  // Without that comparison nothing refuses there, and the drill line reads "fail".
  test('a drill whose mechanism is gone fails the run: D13 and D37, exit 1', async () => {
    const root = await copyFactory('bare');
    // Without the digest comparison a permission releases any accepted candidate: D13 must fail.
    replaceOnce(join(root, 'lib', 'release.mjs'),
      "if (permission.candidateDigest !== candidateDigest) throw new Refusal('RELEASE_DIGEST_MISMATCH', 'the permission is for another candidate');", '');
    replaceOnce(join(root, 'lib', 'evidence.mjs'),
      "if (clean.code !== (demo.ok ? 0 : 1) || clean.outcomes.join() !== demo.results.map(result => outcome(result.report)).sort().join()) {",
      'if (!clean) {');
    const { code, out } = cli(root, ['drills']);
    assert.equal(code, 1);
    assert.match(out, /^D13 .*fail/m);
    assert.match(out, /^D37 +2\.1 +expected CLEAN_COPY_FAILED +observed (?!CLEAN_COPY_FAILED)\S+ +fail/m);
  });

  test('the clean copy alone lacks a file the pack needs: CLEAN_COPY_FAILED, "differs"', async () => {
    const root = await copyFactory('bare');
    put(join(root, 'extra.mjs'), '');
    put(join(root, 'pack', 'checker.mjs'), `${read(join(root, 'pack', 'checker.mjs'))}import '../extra.mjs';\n`);
    await approve(root);
    assert.equal(cli(root, ['demo']).code, 0);
    const { code, err } = cli(root, ['evidence']);
    assert.equal(code, 3);
    assert.match(err, /CLEAN_COPY_FAILED {2}the demo of the clean copy differs/);
  });

  test('evidence publishes nothing without a clean copy: CLEAN_COPY_FAILED', async () => {
    const root = await copyFactory('bare');
    const { code, err } = cli(root, ['evidence']);
    assert.equal(code, 3);
    assert.match(err, /CLEAN_COPY_FAILED/);
    assert.ok(!existsSync(join(root, 'proof')));
  });

  test('evidence publishes nothing when the demo is not as expected: exit 1', async () => {
    const root = await copyFactory('bare');
    replaceOnce(join(root, 'pack', 'versions.json'), '"failedChecks": ["H04"]', '"failedChecks": ["H03"]');
    await renew(root);
    // Older passing results must not survive the failed run.
    for (const name of ['demo-defective.json', 'demo-fixed.json', 'drills.json']) put(join(root, 'proof', name), '{}');
    const { code, out } = cli(root, ['evidence']);
    assert.equal(code, 1);
    assert.match(out, /NOT PUBLISHED/);
    assert.ok(!existsSync(join(root, 'proof', 'demo-fixed.json')));
    assert.ok(!existsSync(join(root, 'proof', 'drills.json')));
    assert.ok(!existsSync(join(root, 'proof', 'demo-defective.json')));
  });
});
