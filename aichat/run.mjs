import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const home = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(home, '../..');
const engine = join(root, 'engine/bin/factory.mjs');
const store = join(root, 'runs');
const control = join(home, 'control');
const policy = '7bc3bc7913002688a210489312d59b03c83fba17da16331e7a729faeb5447f1c';
function cli(args, exit = 0) {
  const result = spawnSync(process.execPath, [engine, ...args], { encoding: 'utf8', timeout: 40000 });
  if (result.error) throw result.error;
  assert.equal(result.status, exit, result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}

const version = process.argv[2];
assert.ok(['broken', 'fixed'].includes(version), 'Choose broken or fixed');
const id = 'files-' + version + '-' + Date.now();
if (existsSync(join(home, 'STOP'))) {
  console.error('STOP · no run started');
  process.exit(2);
}
console.log('FILES-01 · ' + id + ' · policy ' + policy);
const location = ['--store', store, '--run-id', id];
const negative = version === 'broken';
cli(['run', ...location, '--control', control, '--candidate', join(home, version),
  '--policy-digest', policy, '--agent', 'manual'], negative ? 1 : 0);
const run = cli(['inspect', ...location]);
const {report} = run;
assert.equal(run.policyDigest, policy);
assert.equal(run.releaseAuthorized, false);
assert.equal(run.state, negative ? 'failed' : 'passed');
assert.equal(report.status, run.state);
assert.equal(report.checks[0].status, 'passed');
const checks = report.checks.flatMap(c => c.cases);
assert.equal(checks.length, 8);
console.table(checks);
assert.deepEqual(checks.filter(c => c.status === 'failed').map(c => c.id), negative ? ['largest', 'smallest'] : []);
console.log(run.state.toUpperCase(), report.candidateDigest, 'releaseAuthorized=false');
