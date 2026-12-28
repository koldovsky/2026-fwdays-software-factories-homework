// The command line of a throw-away copy: exit codes, usage, the drills and the evidence.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, test } from 'node:test';
import { runDemo } from '../lib/check.mjs';
import { controlDigest, factoryDigest } from '../lib/control.mjs';
import {
  DEFECTIVE, FIXED, HOLDOUT, failedBy, WAIVE, allowPaged, approve, candidate, changeJson, check, cli, copyFactory, dockerEnv, dockerSkip, json, put, putJson,
  read, releaseHost, replaceOnce, renew
} from './helpers.mjs';

const DRILL_IDS = ['BASE', 'D01', 'D02', 'D03', 'D04', 'D05a', 'D05b', 'D06', 'D07a', 'D07b', 'D08', 'D09', 'D10', 'D11',
  'D12', 'D13', 'D14', 'D15', 'D16', 'D17', 'D18', 'D19', 'D22', 'D23', 'D24', 'D25', 'D26', 'D27', 'D29', 'D30', 'D34', 'D35',
  'D37', 'D38', 'D39', 'D41a', 'D41b', 'D41c', 'D50', 'D51', 'D52', 'D54', 'D53', 'BASE-C', 'D43', 'D44', 'D45', 'D46', 'D47'];

describe('usage', () => {
  const wrong = [
    [], ['nonsense'], ['toString'], ['__proto__'], ['approve'], ['approve', '--by'], ['approve', 'Name'],
    ['approve', '--by', 'A', 'B'], ['approve', '--factory'], ['check'], ['check', 'a', 'b'], ['demo', 'x'], ['drills', 'x'],
    ['qualify', 'x'], ['evidence', 'x'], ['price', 'x'], ['execute'], ['execute', '--now'], ['allow'], ['allow', 'abc', '--by', 'A'],
    ['allow', 'a'.repeat(64)], ['release'], ['release', 'a', 'b'], ['check', '--adapter'], ['check', '--adapter', 'python'],
    ['check', '--adapter', 'python', 'a', 'b']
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
    assert.match(after.out, new RegExp(`^REJECTED\\s+COUNTEREXAMPLE\\s+candidate [0-9a-f]{12}\\s+control [0-9a-f]{12}\\s+public 4/4\\s+holdout ${HOLDOUT - failedBy('defective').length}/${HOLDOUT}\\s+${failedBy('defective').join('\\s+')}$`, 'm'));
    assert.match(after.out, new RegExp(`^ACCEPTED\\s+-\\s+candidate [0-9a-f]{12}\\s+control [0-9a-f]{12}\\s+public 4/4\\s+holdout ${HOLDOUT}/${HOLDOUT}$`, 'm'));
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

  async function permitted() {
    const root = await copyFactory('ready');
    assert.equal(cli(root, ['approve', '--factory', '--by', 'Owner']).code, 0);
    assert.equal(json(join(root, 'permits', 'factory-approval.json')).factoryDigest, factoryDigest(root));
    const { report, reportPath } = await check(root, FIXED);
    assert.equal(cli(root, ['allow', report.candidateDigest, '--by', 'Owner', ...WAIVE]).code, 0);
    return { root, report, reportPath };
  }

  test('without Docker the command release refuses ISOLATION_UNAVAILABLE and releases nothing', async () => {
    const { root, reportPath } = await permitted();
    const refused = cli(root, ['release', reportPath]);
    assert.equal(refused.code, 3);
    assert.match(refused.err, /^NOT_EARNED  ISOLATION_UNAVAILABLE  /);
    assert.ok(!existsSync(join(root, 'released')));
  });

  test('with Docker: approve --factory, allow and release: 0, and a second release is refused with 3',
    { skip: dockerSkip }, async () => {
      const { root, report, reportPath } = await permitted();
      const done = cli(root, ['release', reportPath], { env: dockerEnv() });
      assert.equal(done.code, 0, done.err);
      assert.match(done.out, new RegExp(`RELEASED\\s+candidate ${report.candidateDigest}`));
      assert.equal(json(join(root, 'released', 'release-1.json')).recheck.isolation, 'container');
      const again = cli(root, ['release', reportPath], { env: dockerEnv() });
      assert.equal(again.code, 3);
      assert.match(again.err, /NOT_EARNED\s+ALREADY_RELEASED/);
    });

  test('check --adapter: its wrong forms and its refusals', async () => {
    const root = await copyFactory('ready');
    const source = join(root, 'pack', 'versions', 'fixed-py');
    // No qualification shows Python here, so the gate refuses before anything runs.
    const unshown = cli(root, ['check', '--adapter', 'python', source]);
    assert.equal(unshown.code, 3);
    assert.match(unshown.err, /^NOT_EARNED  ADAPTER_NOT_SUPPORTED  /);
    const unknown = cli(root, ['check', '--adapter', 'ruby', source]);
    assert.equal(unknown.code, 3);
    assert.match(unknown.err, /^NOT_EARNED  ADAPTER_NOT_SUPPORTED  /);
    assert.ok(!existsSync(join(root, 'runs', 'check')));
    // The default adapter, named, is the plain check.
    const named = cli(root, ['check', '--adapter', 'node', join(root, 'pack', 'versions', 'fixed')]);
    assert.equal(named.code, 0, named.out + named.err);
    assert.match(named.out, /^ACCEPTED /);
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
    replaceOnce(join(root, 'pack', 'versions.json'), JSON.stringify(failedBy('wrong-order')).replaceAll(',', ', '), '["H04"]');
    assert.equal(cli(root, ['approve', '--by', 'Owner']).code, 0);
    const failed = cli(root, ['qualify']);
    assert.equal(failed.code, 1);
    assert.match(failed.out, /QUALIFICATION_FAILED/);
  });
});

describe('drills and evidence', () => {
  const proofFiles = root => Object.fromEntries(readdirSync(join(root, 'proof'), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile()).map(entry => [relative(root, join(entry.parentPath, entry.name)), read(join(entry.parentPath, entry.name))]));
  const PUBLISHED = ['demo-defective.json', 'demo-fixed.json', 'drills.json', 'qualification.json'];
  const NOT_HERE = 'not run here: BASE-C, D43, D44, D46, D47, version defective-py, version fixed-py';

  test('with Docker: evidence writes proof/ and every drill passes; without it the same files are kept',
    { skip: dockerSkip }, async () => {
      const root = await copyFactory();
      // Every drill and repeat in a container: minutes on a loaded machine, so the helper's limit is raised.
      const { code, out, err } = cli(root, ['evidence'], { env: dockerEnv(), timeout: 600000 });
      assert.equal(code, 0, out + err);
      assert.match(out, /passed 49 of 49, not run here 0/);
      assert.match(out, /^defective-py \(python\) +expected COUNTEREXAMPLE +observed COUNTEREXAMPLE +repeats 3, differing 0$/m);
      assert.match(out, /^fixed-py \(python\) +expected ACCEPTED +observed ACCEPTED +repeats 3, differing 0$/m);
      assert.deepEqual(readdirSync(join(root, 'proof')).sort(), PUBLISHED);
      const drills = json(join(root, 'proof', 'drills.json'));
      assert.equal(Object.keys(drills)[0], 'summary');
      assert.deepEqual(drills.drills.map(drill => drill.id), DRILL_IDS);
      assert.deepEqual(drills.drills.filter(drill => drill.status !== 'pass'), []);
      assert.equal(new Set(drills.drills.map(drill => drill.id.replace(/[a-z]$/, '')).filter(id => !id.startsWith('BASE'))).size, 43);
      // D54's control: with the recount call removed, the same page is allowed.
      assert.deepEqual(drills.drills.find(drill => drill.id === 'D54').without, { observed: 'ALLOWED' });
      assert.ok(JSON.stringify(drills.summary).length < 2000);
      assert.equal(drills.controlDigest, controlDigest(root));
      assert.equal(drills.factoryDigest, factoryDigest(root));
      for (const name of PUBLISHED) assert.ok(!read(join(root, 'proof', name)).includes(root), name);

      const published = proofFiles(root);
      const without = cli(root, ['evidence']);
      assert.equal(without.code, 0, without.out + without.err);
      assert.match(without.out, /passed 44 of 49, not run here 5/);
      assert.ok(without.out.includes(`\n${NOT_HERE}\nKEPT: the published results of these files\n`), without.out);
      assert.deepEqual(proofFiles(root), published);
    });

  test('without Docker and nothing published: NOT PUBLISHED, exit 1, and the unrun lines are not passes', async () => {
    const root = await copyFactory();
    for (const name of PUBLISHED) put(join(root, 'proof', name), '{}');
    const { code, out, err } = cli(root, ['evidence']);
    assert.equal(code, 1, out + err);
    assert.match(out, /passed 44 of 49, not run here 5/);
    for (const id of ['BASE-C', 'D43', 'D44', 'D46', 'D47']) assert.match(out, new RegExp(`^${id} .* observed ISOLATION_UNAVAILABLE  NOT RUN HERE$`, 'm'));
    assert.match(out, /^D45 .*ISOLATION_UNAVAILABLE  pass$/m);
    assert.match(out, /^defective-py \(python\) +expected COUNTEREXAMPLE +NOT RUN HERE$/m);
    assert.match(out, /^qualification passed  \(2 versions NOT RUN HERE\)$/m);
    assert.ok(out.includes(`\n${NOT_HERE}\nNOT PUBLISHED: something could not run here`), out);
    assert.deepEqual(readdirSync(join(root, 'proof')), ['qualification.json']);
  });

  // What a run on a machine with Docker leaves, as far as the rule of keeping reads it.
  async function published(prepare = async () => {}) {
    const root = await copyFactory('ready');
    // Before the records are written: a release needs the page, and the page reads them.
    await prepare(root);
    const proof = join(root, 'proof');
    const { results } = await runDemo(root);
    for (const result of results) putJson(join(proof, `demo-${result.version}.json`), result.report);
    putJson(join(proof, 'drills.json'), {
      controlDigest: controlDigest(root), factoryDigest: factoryDigest(root), passed: 49, failed: 0, notRun: 0, total: 49,
      drills: DRILL_IDS.map(id => ({ id, principles: [], fault: 'f', expected: 'ACCEPTED', observed: 'ACCEPTED', status: 'pass', without: null }))
    });
    changeJson(join(proof, 'qualification.json'), record => {
      for (const item of record.versions.filter(version => version.status === 'not-run-here')) {
        delete item.status;
        const { verdict, reason, failedChecks } = item.expected;
        item.observed = Array.from({ length: record.repeats }, () => ({ verdict, reason, failedChecks }));
      }
    });
    return root;
  }

  test('without Docker, the published results of these files are kept, also with a release; STOP and a failed clean copy', async () => {
    const root = await published(async copy => {
      const { report, reportPath } = await check(copy, FIXED);
      await allowPaged(copy, { candidateDigest: report.candidateDigest, by: 'Owner' });
      await releaseHost(copy, reportPath);
    });
    const before = proofFiles(root);
    const { code, out, err } = cli(root, ['evidence']);
    assert.equal(code, 0, out + err);
    assert.match(out, /^NOT RUN HERE  ISOLATION_UNAVAILABLE /m);
    assert.ok(out.includes(`\n${NOT_HERE}, the released code\nKEPT: the published results of these files\n`), out);
    assert.deepEqual(proofFiles(root), before);

    // A stop keeps the results; a run that then fails at the clean copy takes them away.
    put(join(root, 'STOP'), '');
    assert.equal(cli(root, ['evidence']).code, 3);
    assert.deepEqual(proofFiles(root), before);
    rmSync(join(root, 'STOP'));
    rmSync(join(root, 'permits', 'approval.json'));
    assert.match(cli(root, ['evidence']).err, /CLEAN_COPY_FAILED/);
    assert.deepEqual(readdirSync(join(root, 'proof')), ['qualification.json']);
  });

  const notKept = {
    'the published drills are of another engine': root => changeJson(join(root, 'proof', 'drills.json'), r => { r.factoryDigest = '0'.repeat(64); }),
    'the qualification does not hold the versions that cannot run here': root => changeJson(join(root, 'proof', 'qualification.json'), r => {
      Object.assign(r.versions.find(version => version.name === 'fixed-py'), { status: 'not-run-here', observed: [] });
    })
  };
  for (const [name, fault] of Object.entries(notKept)) {
    test(`without Docker, ${name}: the published results are removed, exit 1`, async () => {
      const root = await published();
      fault(root);
      const { code, out } = cli(root, ['evidence']);
      assert.equal(code, 1, out);
      assert.match(out, /NOT PUBLISHED/);
      assert.deepEqual(readdirSync(join(root, 'proof')), ['qualification.json']);
    });
  }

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
    changeJson(join(root, 'pack', 'versions.json'), list => {
      list.versions.find(version => version.name === 'defective').expect.failedChecks = ['H03'];
    });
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
