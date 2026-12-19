import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyControl } from '../../engine/src/control.mjs';
import { inspectRun, runFactory } from '../../engine/src/runner.mjs';
import { treeManifest } from '../../engine/src/files.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const temp = mkdtempSync(join(tmpdir(), 'files-01-'));
const policy = '7bc3bc7913002688a210489312d59b03c83fba17da16331e7a729faeb5447f1c';
try {
  const control = join(temp, 'control');
  cpSync(join(here, 'control'), control, {recursive: true});
  const taskPath = join(control, 'task.json');
  const task = verifyControl(control, policy).task;
  writeFileSync(taskPath, JSON.stringify({...task, intent: 'changed'}));
  assert.throws(() => verifyControl(control, policy), /integrity mismatch/);
  console.log('PASS changed intent invalidates seal');
  task.requirements[0].checkIds = ['missing'];
  writeFileSync(taskPath, JSON.stringify(task));
  assert.throws(() => verifyControl(control, policy), /unknown check/);
  console.log('PASS unknown check prevents admission');

  cpSync(join(here, 'run.mjs'), join(temp, 'run.mjs'));
  writeFileSync(join(temp, 'STOP'), '');
  const stop = spawnSync(process.execPath, [join(temp, 'run.mjs'), 'fixed'], {encoding:'utf8'});
  assert.equal(stop.status, 2);
  assert.match(stop.stderr, /no run started/);
  console.log('PASS STOP prevents a new run');

  const candidate = join(temp, 'candidate');
  cpSync(join(here, 'fixed'), candidate, {recursive:true});
  writeFileSync(join(candidate, 'extra.txt'), 'done');
  const result = await runFactory({candidate, control: join(here, 'control'), policyDigest: policy,
    store: join(temp, 'runs'), runId: 'scope-probe', agent: 'manual'});
  assert.equal(result.state, 'failed');
  assert.deepEqual(inspectRun(join(temp, 'runs/scope-probe')).report.checks.map(c => c.status), ['failed', 'blocked']);
  console.log('PASS extra file rejected, order check blocked');

  for (const version of ['broken', 'fixed']) {
    const report = JSON.parse(readFileSync(join(here, 'proof', version + '.json')));
    assert.equal(report.candidateDigest, treeManifest(join(here, version)).digest);
    assert.equal(report.policyDigest, policy);
    assert.equal(report.releaseAuthorized, false);
    assert.equal(report.status, version === 'fixed' ? 'passed' : 'failed');
    console.log('PASS ' + version + ' source and policy match archived evidence');
  }
  const runPath = join(here, 'proof', 'accepted-run');
  const inspected = inspectRun(runPath);
  assert.equal(inspected.state, 'passed');
  assert.deepEqual(inspected.report, JSON.parse(readFileSync(join(here, 'proof/fixed.json'))));
  const copy = join(temp, 'missing');
  cpSync(runPath, copy, {recursive:true});
  unlinkSync(join(copy, 'attempt-1/evidence.json'));
  assert.throws(() => inspectRun(copy), /ENOENT/);
  console.log('PASS missing evidence prevents inspection of a passed run');
} finally {
  rmSync(temp, {recursive:true, force:true});
}
