// The container: what is asked of the program, when the engine refuses, that nothing falls back to
// the host, and the second adapter, which runs in a container only. Most tests put a stand-in in
// the place of the container program through the `program` fault, so they run without Docker.
// The tests of real containers are skipped, with the reason, where Docker or an image is absent.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { loadControl } from '../lib/control.mjs';
import { runDrills } from '../lib/drills.mjs';
import { checkAs, runGates } from '../lib/gates.mjs';
import { assertAvailable, assertIsolation, containerOf, isolate, runContained } from '../lib/isolation.mjs';
import { runInputs } from '../lib/json-cases.mjs';
import { assertQualified, assertSupported, qualify } from '../lib/qualify.mjs';
import { checkReleased, release } from '../lib/release.mjs';
import { runSeries } from '../lib/executor.mjs';
import { checkCandidate, stageProblem } from '../lib/check.mjs';
import { inspect } from '../pack/checker.mjs';
import {
  ALWAYS_ACCEPTS, CUT_OUTPUT, DEFECTIVE, DOCKER_PATH, FIXED, HOLDOUT, HOSTILE, REUSED, THEN_EXPORT, failedBy, PLAIN_PATH, REAL_ROOT, allowPaged, approve, candidate, changeJson, check, cli, copyFactory, dockerEnv, dockerSkip,
  holdoutCases, json, launchOf, ledger, publicCases, publishAsWithDocker, put, putJson, qualifiedAsWithDocker, read, releaseHost, standIn, tempDir,
  withDocker, withoutAdapterVersions, withoutContainer
} from './helpers.mjs';

const POLICY = json(join(REAL_ROOT, 'pack', 'policy.json'));
const PY = name => read(join(REAL_ROOT, 'pack', 'versions', name, 'booking.py'));
const executable = (folder, name, text) => {
  const file = join(folder, name);
  put(file, text);
  chmodSync(file, 0o755);
  return file;
};

// A program in the place of docker. It records every call and answers as its plan says. A plan
// entry is {status, stdout, sleepMs}; `run` without a stdout answers each case as expected.
const STAND_IN = `#!${process.execPath}
const { appendFileSync, readFileSync } = require('node:fs');
const plan = JSON.parse(readFileSync(__filename + '.json', 'utf8'));
const args = process.argv.slice(2);
const line = args.join(' ');
const probe = args[0] === 'run' && line.includes('factory-probe');
const kind = args[0] === 'run' ? (probe ? 'probe' : 'run') : args[0] === 'image' ? 'image' : args[0];
appendFileSync(__filename + '.log', JSON.stringify({ kind, args, env: Object.keys(process.env).sort() }) + '\\n');
const holds = problems => JSON.stringify({ problems, limits: { memory: 268435456, pids: 64 } });
const defaults = { version: { stdout: '29.0.0\\n' }, image: { stdout: 'sha256:abc\\n' }, probe: { stdout: holds([]) } };
let entry = plan[kind] ?? defaults[kind] ?? {};
if (kind === 'image' && plan.absent && line.includes(plan.absent)) entry = { status: 1 };
// A container of one image that runs nothing right, although its self-test holds.
if (kind === 'run' && plan.broken && line.includes(plan.broken)) entry = { status: 1 };
// The faults of the drills, answered as a real container would show them.
if (kind === 'probe' && plan.answersFaults) {
  if (line.includes('--network bridge')) entry = { stdout: holds([plan.answersFaults.network]) };
  if (line.includes('dst=/extra-0')) entry = { stdout: holds([plan.answersFaults.mount]) };
}
// The driver inside a container writes this first; \`started: false\` is a container that never ran it.
if (kind === 'run' && entry.started !== false) process.stderr.write('factory-started\\n');
if (entry.stderr) process.stderr.write(entry.stderr);
let stdout = entry.stdout;
// Standard input of a driver: the token of the run, 36 characters, then the list of inputs as JSON.
const raw = kind === 'run' ? readFileSync(0, 'utf8') : null;
const sent = raw === null ? null : { token: raw.slice(0, 36), inputs: JSON.parse(raw.slice(36)) };
if (kind === 'run' && stdout === undefined && !entry.status) {
  const results = sent.inputs.map(input => ({ value: plan.answers[JSON.stringify(input)] }));
  stdout = JSON.stringify({ results: entry.drop ? results.slice(entry.drop) : results });
}
// The driver prints the token it was given with what it answers. token: false leaves it out and
// another value replaces it, as output that the driver did not write would.
if (kind === 'run' && stdout && entry.token !== false) {
  let body = null;
  try { body = JSON.parse(stdout); } catch { /* not an object: printed as it is */ }
  if (body && typeof body === 'object' && !Array.isArray(body)) stdout = JSON.stringify({ token: entry.token ?? sent.token, ...body });
}
// An output with the right token that is not the one a driver writes.
if (kind === 'run' && entry.shape) {
  const good = JSON.parse(stdout);
  const each = change => JSON.stringify({ token: good.token, results: good.results.map(change) });
  stdout = {
    'as the driver writes it': () => stdout,
    'results twice, the wrong list first': () => '{"token":' + JSON.stringify(good.token) + ',"results":[],"results":' + JSON.stringify(good.results) + '}',
    'the token twice': () => '{"token":"x",' + stdout.slice(1),
    'a line break after the object': () => stdout + '\\n',
    'another key': () => JSON.stringify({ ...good, more: 1 }),
    'results and a load error': () => JSON.stringify({ ...good, loadError: '' }),
    'no results and no load error': () => JSON.stringify({ token: good.token, more: 1 }),
    'a load error that is not text': () => JSON.stringify({ token: good.token, loadError: 1 }),
    'a value beside a throw': () => each(result => ({ ...result, threw: '' })),
    'a throw that is not text': () => each(() => ({ threw: 1 })),
    'a result with another key': () => each(() => ({ more: 1 }))
  }[entry.shape]();
}
if (entry.sleepMs) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, entry.sleepMs);
process.stdout.write(stdout ?? '');
process.exitCode = entry.status ?? 0;
`;
const ANSWERS = Object.fromEntries([...publicCases(), ...holdoutCases()].map(item => [JSON.stringify(item.args), item.expected]));

function fake(plan = {}) {
  const program = executable(tempDir('factory-docker-'), 'docker', STAND_IN);
  putJson(`${program}.json`, { answers: ANSWERS, ...plan });
  const calls = () => existsSync(`${program}.log`) ? read(`${program}.log`).split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
  return { program, calls, kinds: () => calls().map(call => call.kind) };
}
const boxOf = (program, adapter = 'node') => containerOf(POLICY, { program }, adapter);
// What a self-test that holds answers: no problem, and the limits of the sealed policy.
const LIMITS = { memory: 268435456, pids: 64 };
const answerOf = (problems, limits = LIMITS) => JSON.stringify({ problems, limits });

describe('what is asked of the container program', () => {
  test('the command line is exactly this; a folder with a comma and a quote stays one field', () => {
    const box = containerOf(POLICY, {});
    const snapshot = '/x/a, "b"';
    assert.deepEqual(isolate(box, { name: 'n1', snapshot, command: ['node', '-e', '1'] }), [
      'run', '--rm', '-i', '--name', 'n1', '--pull', 'never', '--network', 'none', '--read-only', '--ipc', 'none',
      '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--memory', '256m', '--memory-swap', '256m', '--pids-limit', '64',
      '--log-driver', 'none', '--user', '65534:65534', '--mount', 'type=bind,"src=/x/a, ""b""",dst=/candidate,readonly',
      POLICY.isolation.images.node, 'node', '-e', '1'
    ]);
  });

  test('the image is that of the adapter; no container for contained null or a host policy', () => {
    assert.equal(containerOf(POLICY, {}).image, POLICY.isolation.images.node);
    assert.equal(containerOf(POLICY, {}, 'python').image, POLICY.isolation.images.python);
    assert.equal(containerOf(POLICY, {}).program, 'docker');
    assert.equal(containerOf(POLICY, {}).network, 'none');
    assert.equal(containerOf(POLICY, null), null);
    assert.equal(containerOf({ isolation: { mode: 'node-permission' } }, {}), null);
  });

  test('the program gets only its own environment names', () => {
    const names = ['FACTORY_MARKER', 'ANTHROPIC_API_KEY', 'http_proxy'];
    const before = names.map(name => process.env[name]);
    for (const name of names) process.env[name] = 'changeme';
    try {
      const stand = fake();
      assertAvailable(boxOf(stand.program));
      const allowed = ['PATH', 'HOME', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'XDG_RUNTIME_DIR'];
      for (const call of stand.calls()) {
        assert.ok(call.env.includes('PATH'), call.kind);
        assert.deepEqual(call.env.filter(name => !allowed.includes(name)), [], call.kind);
      }
    } finally {
      names.forEach((name, i) => { if (before[i] === undefined) delete process.env[name]; else process.env[name] = before[i]; });
    }
  });
});

describe('availability: the program, the server and the image are asked before any run', () => {
  const refused = (box, detail) => assert.throws(() => assertAvailable(box), error => {
    assert.equal(error.reason, 'ISOLATION_UNAVAILABLE', error.message);
    assert.equal(error.detail, detail);
    return true;
  });

  test('all three there: no refusal, and nothing was run', () => {
    const stand = fake();
    assertAvailable(boxOf(stand.program));
    assert.deepEqual(stand.kinds(), ['version', 'image']);
  });

  test('no program', () => refused(boxOf('factory-no-such-program'), 'the container program is not installed'));

  test('an empty PATH: the current folder is not searched', () => {
    const before = process.env.PATH;
    process.env.PATH = '';
    try {
      refused(boxOf('docker'), 'the container program cannot be found: PATH is empty');
    } finally {
      process.env.PATH = before;
    }
  });

  for (const [name, answer] of [['fails', { status: 1, stdout: '29.0.0\n' }], ['says nothing', { stdout: '\n' }]]) {
    test(`a server that ${name}`, () => refused(boxOf(fake({ version: answer }).program), 'the container server does not answer'));
  }

  for (const [name, answer] of [['fails', { status: 1, stdout: 'sha256:abc' }], ['says nothing', { stdout: '' }]]) {
    test(`an image inspection that ${name}`, () => refused(boxOf(fake({ image: answer }).program), 'the image of the policy is not present'));
  }

  test('a policy without an image for the adapter', () => {
    const stand = fake();
    refused({ ...boxOf(stand.program, 'python'), image: undefined }, 'the policy names no image for the adapter python');
  });
});

describe('the self-test of the container', () => {
  const tested = (plan, adapter) => {
    const stand = fake(plan);
    const folder = tempDir();
    put(join(folder, 'booking.mjs'), FIXED);
    return { stand, run: () => assertIsolation(boxOf(stand.program, adapter), folder, 1000) };
  };

  for (const adapter of ['node', 'python']) {
    test(`${adapter}: an answer without problems holds`, () => assert.doesNotThrow(tested({}, adapter).run));
  }

  const bad = {
    'a problem it names': [{ stdout: answerOf(['an active network interface: eth0']) }, 'an active network interface: eth0'],
    'no answer': [{ stdout: '' }, 'the self-test of the container did not finish'],
    'an answer that is not JSON': [{ stdout: 'ok' }, 'the self-test of the container did not finish'],
    'an answer without a list': [{ stdout: '{"problems":""}' }, 'the self-test of the container did not finish'],
    'an empty object': [{ stdout: '{}' }, 'the self-test of the container did not finish'],
    'a clean answer and a failing exit': [{ stdout: answerOf([]), status: 1 }, 'the self-test of the container did not finish']
  };
  for (const [name, [probe, detail]] of Object.entries(bad)) {
    test(`${name}: ISOLATION_BROKEN`, () => {
      assert.throws(tested({ probe }).run, error => error.reason === 'ISOLATION_BROKEN' && error.detail === detail);
    });
  }
});

describe('after an abnormal end the container is stopped and removed by its name', () => {
  const contained = (stand, more = {}) => {
    const folder = tempDir();
    put(join(folder, 'booking.mjs'), FIXED);
    return runInputs({
      candidatePath: join(folder, 'booking.mjs'), entry: 'decideBooking', inputs: [publicCases()[0].args], timeoutMs: 700,
      isolation: { ...boxOf(stand.program), mode: 'container', snapshot: folder, startupMs: 300, ...more }
    });
  };
  const nameOf = call => call.args[call.args.indexOf('--name') + 1];
  const stopped = stand => {
    const calls = stand.calls();
    const name = nameOf(calls[0]);
    assert.match(name, /^factory-[0-9a-f-]{36}$/);
    assert.deepEqual(calls.map(call => call.kind), ['run', 'kill', 'rm', 'ps']);
    assert.deepEqual(calls.slice(1).map(call => call.args),
      [['kill', name], ['rm', '--force', name], ['ps', '--all', '--quiet', '--filter', `name=${name}`]]);
  };

  test('a run that does not end: TIMEOUT after the check time and the start time', () => {
    const stand = fake({ run: { sleepMs: 20000 } });
    const started = Date.now();
    assert.deepEqual(contained(stand).failure, { reason: 'TIMEOUT', detail: 'no answer within 1000 ms' });
    assert.ok(Date.now() - started < 15000);
    stopped(stand);
  });

  test('a run that fails: CANDIDATE_FAILED', () => {
    const stand = fake({ run: { status: 1 } });
    assert.equal(contained(stand).failure.reason, 'CANDIDATE_FAILED');
    stopped(stand);
  });

  for (const status of [125, 126, 127]) {
    test(`exit ${status}, the program did not start: ISOLATION_BROKEN, which is not retried`, () => {
      const stand = fake({ run: { status, started: false } });
      assert.equal(contained(stand).failure.reason, 'ISOLATION_BROKEN');
      stopped(stand);
    });
  }

  test('control: a run that ends well is neither killed nor removed', () => {
    const stand = fake();
    assert.equal(contained(stand).results.length, 1);
    assert.deepEqual(stand.kinds(), ['run']);
  });
});

describe('a run that exits 0 without every answer is never a pass', () => {
  async function judged(run) {
    const root = await copyFactory();
    const stand = fake({ run });
    const { report } = await checkCandidate({ root, source: candidate(root, FIXED), role: 'external', contained: { program: stand.program } });
    return { report, stand };
  }

  test('control: the same stand-in with every answer is ACCEPTED', async () => {
    const { report, stand } = await judged({});
    assert.deepEqual([report.verdict, report.isolation], ['ACCEPTED', 'container']);
    assert.deepEqual(stand.kinds(), ['version', 'image', 'probe', 'run', 'run']);
  });

  const empty = {
    'no output': { stdout: '' },
    'an empty object': { stdout: '{}' },
    'null': { stdout: 'null' },
    'an empty list of results': { stdout: '{"results":[]}' },
    'one answer fewer than the inputs': { drop: 1 },
    'answers that are not objects': { stdout: '{"results":[null,null,null,null]}' },
    'a load error': { stdout: '{"loadError":""}' },
    'every answer without the token of the run': { token: false },
    'every answer with another token': { token: '00000000-0000-0000-0000-000000000000' }
  };
  for (const [name, run] of Object.entries(empty)) {
    test(`${name}: NOT_EARNED CANDIDATE_FAILED`, async () => {
      const { report } = await judged(run);
      assert.deepEqual([report.verdict, report.reason, report.release], ['NOT_EARNED', 'CANDIDATE_FAILED', 'NOT_ALLOWED']);
      assert.deepEqual(report.groups.map(group => group.passed), [null]);
    });
  }

  test('a self-test that fails: NOT_EARNED ISOLATION_BROKEN, the candidate is not run', async () => {
    const root = await copyFactory();
    const stand = fake({ probe: { stdout: answerOf(['a proxy variable is set']) } });
    const { report } = await checkCandidate({ root, source: candidate(root, FIXED), role: 'external', contained: { program: stand.program } });
    assert.deepEqual([report.verdict, report.reason, report.groups], ['NOT_EARNED', 'ISOLATION_BROKEN', []]);
    assert.ok(!stand.kinds().includes('run'));
  });
});

describe('an output that is not exactly what the driver writes gives no results', () => {
  const inputs = [publicCases()[0].args, publicCases()[1].args];
  function answered(shape, adapter) {
    const folder = tempDir();
    const file = adapter === 'python' ? 'booking.py' : 'booking.mjs';
    put(join(folder, file), adapter === 'python' ? PY('fixed-py') : FIXED);
    const stand = fake({ run: { shape } });
    return runInputs({
      candidatePath: join(folder, file), entry: 'decideBooking', inputs, timeoutMs: 20000, adapter,
      isolation: { ...boxOf(stand.program, adapter), mode: 'container', snapshot: folder, startupMs: 1000 }
    });
  }
  const foreign = 'the output is not that of the driver';
  const short = 'the candidate did not load or did not answer every input';
  const both = {
    'another key': foreign, 'results and a load error': foreign, 'no results and no load error': foreign,
    'a load error that is not text': foreign, 'a value beside a throw': short, 'a throw that is not text': short,
    'a result with another key': short
  };
  // Python writes spaces of its own, so the exact text is asked of the Node.js driver only.
  const exact = { 'results twice, the wrong list first': foreign, 'the token twice': foreign, 'a line break after the object': foreign };
  for (const adapter of ['node', 'python']) {
    test(`control, ${adapter}: the form of the driver gives every result`, () => {
      assert.equal(answered('as the driver writes it', adapter).results?.length, inputs.length);
    });
    for (const [shape, detail] of Object.entries(adapter === 'node' ? { ...both, ...exact } : both)) {
      test(`${adapter}, ${shape}: CANDIDATE_FAILED`, () => {
        assert.deepEqual(answered(shape, adapter), { failure: { reason: 'CANDIDATE_FAILED', detail } });
      });
    }
  }
});

// The test process has no `docker` on its PATH: the machine without Docker.
describe('no silent fallback to the host when the policy asks for a container', () => {
  test('checkCandidate: NOT_EARNED ISOLATION_UNAVAILABLE before the candidate is read', async () => {
    const root = await copyFactory();
    const { report } = await checkCandidate({ root, source: candidate(root, FIXED), role: 'external', contained: {} });
    assert.deepEqual([report.verdict, report.reason, report.candidateDigest, report.groups],
      ['NOT_EARNED', 'ISOLATION_UNAVAILABLE', null, []]);
  });

  async function series(root, contained) {
    const stand = standIn(root, { launches: [launchOf(FIXED)] });
    const result = await runSeries({ root, command: stand.command, ...contained });
    return { ...result, launched: stand.log().length };
  }

  for (const [name, plan, reason] of [
    ['absent: no program', null, 'ISOLATION_UNAVAILABLE'],
    ['absent: no image', { image: { status: 1 } }, 'ISOLATION_UNAVAILABLE'],
    ['broken', { probe: { stdout: answerOf(['the route table is not empty']) } }, 'ISOLATION_BROKEN']
  ]) {
    test(`runSeries with the container ${name}: refuses before any launch, no attempt`, async () => {
      const root = await copyFactory('ready');
      // Without a fault the series is called as the command line calls it.
      const result = await series(root, plan ? { contained: { program: fake(plan).program } } : {});
      assert.equal(result.refusal?.reason, reason, result.refusal?.detail);
      assert.equal(result.launched, 0);
      assert.deepEqual(ledger(root), []);
    });
  }

  async function allowed() {
    const root = await copyFactory('ready');
    const checked = await check(root, FIXED);
    await allowPaged(root, { candidateDigest: checked.report.candidateDigest, by: 'Owner' });
    return { root, ...checked };
  }

  test('release: ISOLATION_UNAVAILABLE, nothing written', async () => {
    const { root, reportPath } = await allowed();
    await assert.rejects(release(root, reportPath), { reason: 'ISOLATION_UNAVAILABLE' });
    assert.ok(!existsSync(join(root, 'released')));
  });

  test('the check of the released code: no verdict and no record', async () => {
    const { root, reportPath } = await allowed();
    await releaseHost(root, reportPath);
    const found = await checkReleased(root);
    assert.deepEqual([found.verdict, found.reason], ['NOT_EARNED', 'ISOLATION_UNAVAILABLE']);
    assert.ok(!existsSync(join(root, 'proof', 'released')));
  });
});

describe('drills without a container program', () => {
  const NOT_HERE = ['BASE-C', 'D43', 'D44', 'D46', 'D47'];

  test('the lines that need it are NOT RUN HERE, counted apart from the passes', async () => {
    const root = await copyFactory('bare');
    const result = await runDrills(root);
    assert.deepEqual([result.passed, result.failed, result.notRun, result.total], [44, 0, 5, 49]);
    const skipped = result.drills.filter(drill => drill.status === 'not-run-here');
    assert.deepEqual(skipped.map(drill => [drill.id, drill.observed]), NOT_HERE.map(id => [id, 'ISOLATION_UNAVAILABLE']));
  });

  test('a policy without a container has none of its drills, and nothing is left unrun', async () => {
    const root = await copyFactory('bare');
    changeJson(join(root, 'pack', 'policy.json'), withoutContainer);
    changeJson(join(root, 'pack', 'versions.json'), withoutAdapterVersions);
    const result = await runDrills(root);
    assert.deepEqual([result.passed, result.failed, result.notRun, result.total], [43, 0, 0, 43]);
    const ids = result.drills.map(drill => drill.id);
    for (const id of [...NOT_HERE, 'D45']) assert.ok(!ids.includes(id), id);
  });
});

// --- the second adapter -----------------------------------------------------------------------

describe('Python never runs on the host', () => {
  // A python3 of the host that records that it was started.
  function watched() {
    const folder = tempDir('factory-python-');
    const marker = join(folder, 'started');
    executable(folder, 'python3', `#!/bin/sh\n: > '${marker}'\n`);
    return { folder, marker };
  }
  async function onPath(folder, action) {
    const before = process.env.PATH;
    process.env.PATH = folder;
    try { return await action(); } finally { process.env.PATH = before; }
  }

  for (const isolation of ['node-permission', undefined, { mode: 'host' }]) {
    test(`runInputs with isolation ${JSON.stringify(isolation) ?? 'none'}: a failure, nothing is started`, async () => {
      const root = tempDir();
      put(join(root, 'booking.py'), PY('fixed-py'));
      const host = watched();
      const run = await onPath(host.folder, () => runInputs({
        candidatePath: join(root, 'booking.py'), entry: 'decideBooking', inputs: [[1]], timeoutMs: 5000, isolation, adapter: 'python'
      }));
      assert.equal(run.results, undefined);
      assert.equal(run.failure.reason, isolation === 'node-permission' ? 'ISOLATION_UNAVAILABLE' : 'CANDIDATE_FAILED');
      assert.ok(!existsSync(host.marker));
    });
  }

  for (const [name, change, contained, reason] of [
    // Without a container the pack names no adapter at all.
    ['a policy without a container', withoutContainer, {}, 'ADAPTER_NOT_SUPPORTED'],
    ['contained null under the shipped policy', null, null, 'ISOLATION_UNAVAILABLE']
  ]) {
    test(`checkCandidate with ${name}: ${reason}`, async () => {
      const root = await copyFactory('bare');
      if (change) {
        changeJson(join(root, 'pack', 'policy.json'), change);
        changeJson(join(root, 'pack', 'versions.json'), withoutAdapterVersions);
      }
      await approve(root);
      const host = watched();
      const { report } = await onPath(host.folder, () => checkCandidate(
        { root, source: join(root, 'pack', 'versions', 'fixed-py'), role: 'external', adapter: 'python', contained }));
      assert.deepEqual([report.verdict, report.reason, report.groups], ['NOT_EARNED', reason, []]);
      assert.ok(!existsSync(host.marker));
    });
  }

  test('the candidate is mounted alone: no sealed file of the target beside it', async () => {
    const root = await copyFactory();
    const stand = fake();
    const { report } = await checkCandidate({
      root, source: join(root, 'pack', 'versions', 'fixed-py'), role: 'external', adapter: 'python', contained: { program: stand.program }
    });
    assert.deepEqual([report.verdict, report.adapter, report.isolation], ['ACCEPTED', 'python', 'container']);
    assert.ok(existsSync(join(root, report.candidateDir, 'booking.py')));
    const run = stand.calls().find(call => call.kind === 'run');
    assert.equal(run.args[run.args.indexOf(POLICY.isolation.images.python) + 1], 'python3');
    const snapshot = /src=([^"]*)/.exec(run.args[run.args.indexOf('--mount') + 1])[1];
    assert.deepEqual(spawnSync('/bin/ls', ['-A', snapshot], { encoding: 'utf8' }).stdout.trim().split('\n'), ['booking.py']);
  });

  test('a report of the other adapter is not released: REPORT_INVALID', async () => {
    const root = await copyFactory('ready');
    const { report, reportPath } = await checkCandidate({
      root, source: join(root, 'pack', 'versions', 'fixed-py'), role: 'external', adapter: 'python', contained: { program: fake().program }
    });
    assert.equal(report.verdict, 'ACCEPTED');
    await allowPaged(root, { candidateDigest: report.candidateDigest, by: 'Owner' });
    await assert.rejects(releaseHost(root, reportPath), { reason: 'REPORT_INVALID' });
    assert.ok(!existsSync(join(root, 'released')));
  });
});

describe('the other adapter is used only with a qualification that shows both verdicts', () => {
  const record = root => join(root, 'proof', 'qualification.json');
  const entry = (saved, name) => saved.versions.find(version => version.name === name);
  async function qualified() {
    const root = await copyFactory('ready');
    await qualifiedAsWithDocker(root);
    return { root, control: await loadControl(root) };
  }
  const supported = (root, control) => () => assertSupported(root, control, 'python');
  const unsupported = { reason: 'ADAPTER_NOT_SUPPORTED' };

  test('control: with both verdicts in the record the gate passes', async () => {
    const { root, control } = await qualified();
    assert.doesNotThrow(supported(root, control));
    assert.doesNotThrow(() => runGates('adapter', { root, control, adapter: 'python' }));
  });

  test('a qualification made without Docker: assertQualified accepts it, the adapter is not supported', async () => {
    const root = await copyFactory('ready');
    const control = await loadControl(root);
    assert.doesNotThrow(() => assertQualified(root, control));
    assert.throws(supported(root, control), unsupported);
  });

  const lacking = {
    'only the refused version ran': saved => { Object.assign(entry(saved, 'fixed-py'), { status: 'not-run-here', observed: [] }); },
    'only the accepted version ran': saved => { Object.assign(entry(saved, 'defective-py'), { status: 'not-run-here', observed: [] }); },
    'an observed verdict edited': saved => { entry(saved, 'fixed-py').observed[1].verdict = 'REJECTED'; },
    'a repeat missing': saved => { entry(saved, 'defective-py').observed.pop(); },
    'a failed qualification': saved => { saved.passed = false; },
    'other rules': saved => { saved.controlDigest = '0'.repeat(64); },
    'another engine': saved => { saved.factoryDigest = '0'.repeat(64); }
  };
  for (const [name, fault] of Object.entries(lacking)) {
    test(`${name}: ADAPTER_NOT_SUPPORTED`, async () => {
      const { root, control } = await qualified();
      changeJson(record(root), fault);
      assert.throws(supported(root, control), unsupported);
    });
  }

  test('the refusal names the command that cures it', async () => {
    const root = await copyFactory();
    const control = await loadControl(root);
    assert.throws(supported(root, control), error => error.detail.endsWith('; run: qualify'), 'the detail');
  });

  test('STOP is answered before the gate of the adapter', async () => {
    const root = await copyFactory();
    const control = await loadControl(root);
    const named = () => checkAs({ root, source: join(root, 'pack', 'versions', 'fixed-py'), role: 'external', adapter: 'python' });
    await assert.rejects(named(), unsupported);
    put(join(root, 'STOP'), '');
    await assert.rejects(named(), { reason: 'STOPPED' });
    const run = cli(root, ['check', '--adapter', 'python', join(root, 'pack', 'versions', 'fixed-py')]);
    assert.equal(run.code, 3, run.out + run.err);
    assert.match(run.out + run.err, /^NOT_EARNED\s+STOPPED/m);
  });

  test('no record at all: ADAPTER_NOT_SUPPORTED', async () => {
    const root = await copyFactory();
    assert.throws(supported(root, await loadControl(root)), unsupported);
  });

  test('only a version of the other adapter may be one that did not run', async () => {
    const { root, control } = await qualified();
    changeJson(record(root), saved => { Object.assign(entry(saved, 'fixed'), { status: 'not-run-here', observed: [] }); });
    assert.throws(() => assertQualified(root, control), { reason: 'QUALIFICATION_FAILED' });
  });

  test('a record that holds what cannot run here is kept; of other files it is written anew', async () => {
    const { root } = await qualified();
    const held = read(record(root));
    const kept = await qualify(root);
    assert.deepEqual([kept.passed, kept.kept], [true, true]);
    assert.equal(read(record(root)), held);

    changeJson(record(root), saved => { saved.factoryDigest = '0'.repeat(64); });
    const written = await qualify(root);
    assert.equal(written.kept, undefined);
    assert.deepEqual(json(record(root)).versions.filter(version => version.status === 'not-run-here').map(version => version.name),
      ['defective-py', 'fixed-py']);
  });
});

describe('the structure rules of the Python form', () => {
  const FIXED_PY = PY('fixed-py');
  const rules = text => [...new Set(inspect(new Map([['booking.py', text]])).breaches.map(breach => breach.rule))];

  test('control: both prepared versions breach nothing', () => {
    for (const name of ['fixed-py', 'defective-py']) assert.deepEqual(rules(PY(name)), [], name);
  });

  const breaches = [
    ['S1', 'import os'], ['S1', 'from datetime import datetime'], ['S1', '_x = 1; import os'], ['S1', 'def _f():\n    import os'],
    ['S1', '__import__("os")'], ['S2', 'def helper():\n    pass'], ['S2', 'class Booking:\n    pass'], ['S2', 'LIMIT = 3'],
    ['S2', 'limit: int = 3'], ['S2', 'async def helper():\n    pass'], ['S3', 'open("x")'], ['S3', 'eval("1")'], ['S3', 'exec("1")'],
    ['S3', '_x = os.getcwd()'], ['S3', '_t = datetime.now()'], ['S3', '_t = time.time()'], ['S3', 'sleep(1)'], ['S3', 'urlopen("x")'],
    ['S4', `${'_x = 1\n'.repeat(151)}`]
  ];
  for (const [rule, code] of breaches) {
    test(`${rule}: ${code.split('\n')[0]}`, () => assert.ok(rules(`${FIXED_PY}\n${code}\n`).includes(rule), code.slice(0, 40)));
  }

  test('control: the harmless forms beside them breach nothing', () => {
    const fine = ['_LIMIT = 3', 'def _helper():\n    open_at = 1\n    return open_at', '# import os', '_x = "important"',
      'def _f(value):\n    return value.compile_date', '_y = _x == 1'];
    for (const code of fine) assert.deepEqual(rules(`_x = 1\n${code}\n`), [], code);
  });

  test('a breach rejects before anything runs', async () => {
    const root = await copyFactory();
    const stand = fake();
    const { report } = await checkCandidate({
      root, source: candidate(root, { 'booking.py': `import os\n${FIXED_PY}` }), role: 'external', adapter: 'python',
      contained: { program: stand.program }
    });
    assert.deepEqual([report.verdict, report.reason, report.breaches], ['REJECTED', 'STRUCTURE_VIOLATION', [{ rule: 'S1', line: 1 }]]);
    assert.ok(!stand.kinds().includes('run') && !stand.kinds().includes('probe'));
  });

  test('a Python candidate may change booking.py only', async () => {
    const root = await copyFactory();
    const { report } = await checkCandidate({
      root, source: candidate(root, { 'booking.py': FIXED_PY, 'booking.mjs': FIXED }), role: 'external', adapter: 'python',
      contained: { program: fake().program }
    });
    assert.deepEqual([report.verdict, report.reason], ['NOT_EARNED', 'OUT_OF_SCOPE_CHANGE']);
  });
});

// --- real containers --------------------------------------------------------------------------

// The real program behind a wrapper that records the names of the containers and may change the
// arguments of a run, to give the container what the engine never asks for.
function wrapped(change = 'args => args') {
  const program = executable(tempDir('factory-shim-'), 'docker', `#!${process.execPath}
const { spawnSync } = require('node:child_process');
const { appendFileSync } = require('node:fs');
let args = process.argv.slice(2);
if (args[0] === 'run') {
  appendFileSync(__filename + '.log', args[args.indexOf('--name') + 1] + '\\n');
  args = (${change})(args);
}
const child = spawnSync(${JSON.stringify(join(DOCKER_PATH, 'docker'))}, args, { stdio: 'inherit' });
process.exitCode = child.status ?? 1;
`);
  return { program, names: () => existsSync(`${program}.log`) ? read(`${program}.log`).split('\n').filter(Boolean) : [] };
}
const left = names => names.filter(name => spawnSync(join(DOCKER_PATH, 'docker'),
  ['ps', '-a', '--filter', `name=${name}`, '--format', '{{.Names}}'], { encoding: 'utf8' }).stdout.trim() !== '');

describe('real containers', { skip: dockerSkip }, () => {
  const faults = {
    'a writable root': ['args => args.filter(arg => arg !== "--read-only")', /not mounted read-only: \//],
    'a writable mount': ['args => args.map(arg => arg.replace(",readonly", ""))', /not mounted read-only: \/candidate/],
    'another user': ['args => args.map((arg, i) => args[i - 1] === "--user" ? "0:0" : arg)', /another user than the one asked for/],
    'a proxy variable': ['args => [args[0], "--env", "HTTP_PROXY=x", ...args.slice(1)]', /a proxy variable is set/],
    'a network': ['args => args.map((arg, i) => args[i - 1] === "--network" ? "bridge" : arg)', /an active network interface/],
    'one more mount': ['args => [args[0], "--tmpfs", "/scratch", ...args.slice(1)]', /a mount that was not asked for: \/scratch/],
    // Each place is named in words, so that the refusal says which folder took the write.
    'shared memory to write to': ['args => args.filter((arg, i) => arg !== "--ipc" && args[i - 1] !== "--ipc")', /^writing succeeded in the shared memory folder$/],
    'no memory limit': ['args => args.filter((arg, i) => !/^--memory/.test(arg) && !/^--memory/.test(args[i - 1] ?? ""))', /the limit of memory is not the one asked for/],
    'no process limit': ['args => args.filter((arg, i) => arg !== "--pids-limit" && args[i - 1] !== "--pids-limit")', /the limit of pids is not the one asked for/],
    'capabilities kept': ['args => args.filter((arg, i) => arg !== "--cap-drop" && args[i - 1] !== "--cap-drop")', /a capability is left: CapBnd/],
    'new privileges allowed': ['args => args.filter((arg, i) => arg !== "--security-opt" && args[i - 1] !== "--security-opt")', /new privileges are not forbidden/],
    'no system call filter': ['args => [args[0], "--security-opt", "seccomp=unconfined", ...args.slice(1)]', /there is no system call filter/]
  };
  for (const adapter of ['node', 'python']) {
    const selfTest = change => {
      const shim = wrapped(change);
      const folder = tempDir();
      put(join(folder, 'file'), 'x');
      return { shim, run: () => withDocker(async () => assertIsolation(boxOf(shim.program, adapter), folder, 5000)) };
    };
    test(`${adapter}: the self-test holds for the container the engine asks for, and none is left`, async () => {
      const { shim, run } = selfTest();
      await run();
      assert.equal(shim.names().length, 1);
      assert.deepEqual(left(shim.names()), []);
    });
    for (const [name, [change, detail]] of Object.entries(faults)) {
      test(`${adapter}: ${name}: ISOLATION_BROKEN`, async () => {
        await assert.rejects(selfTest(change).run(), error => error.reason === 'ISOLATION_BROKEN' && detail.test(error.detail));
      });
    }
  }

  test('the same verdicts, counts and failed case in the container as in the host process', async () => {
    const root = await copyFactory();
    const facts = report => [report.verdict, report.reason, report.candidateDigest, report.failedChecks,
      report.groups.map(({ name, passed, total }) => [name, passed, total])];
    for (const code of [FIXED, DEFECTIVE]) {
      const source = candidate(root, code);
      const host = (await checkCandidate({ root, source, role: 'external' })).report;
      const boxed = (await withDocker(() => checkCandidate({ root, source, role: 'external', contained: {} }))).report;
      assert.deepEqual([host.isolation, boxed.isolation], ['node-permission', 'container']);
      assert.deepEqual(facts(boxed), facts(host));
    }
  });

  const ends = {
    'an endless loop': ['export function decideBooking() { for (;;) {} }\n', 'TIMEOUT'],
    'memory without end': ['export function decideBooking() { const kept = []; for (;;) kept.push(new Array(1e6).fill(1)); }\n', 'CANDIDATE_FAILED'],
    'an exit of its own': ["export function decideBooking() { globalThis['pro' + 'cess'].exit(3); }\n", 'CANDIDATE_FAILED']
  };
  for (const [name, [code, reason]] of Object.entries(ends)) {
    test(`${name}: NOT_EARNED ${reason} and no container is left`, async () => {
      const root = await copyFactory('bare');
      changeJson(join(root, 'pack', 'policy.json'), policy => { policy.checkTimeoutMs = 2000; policy.isolation.startupMs = 3000; });
      await approve(root);
      const shim = wrapped();
      const { report } = await withDocker(() => checkCandidate(
        { root, source: candidate(root, code), role: 'external', contained: { program: shim.program } }));
      assert.deepEqual([report.verdict, report.reason], ['NOT_EARNED', reason], report.detail);
      assert.ok(shim.names().length >= 2);
      assert.deepEqual(left(shim.names()), []);
    });
  }

  test('an encoding declaration cannot make Python run other text than the one that was checked', async () => {
    const root = await copyFactory();
    const judged = async text => (await withDocker(() => checkCandidate(
      { root, source: candidate(root, { 'booking.py': text }), role: 'external', adapter: 'python', contained: {} }))).report;
    const declared = `# coding: raw_unicode_escape\n${PY('fixed-py')}`;
    assert.equal((await judged(declared)).verdict, 'ACCEPTED', 'control: the declaration alone changes nothing');
    assert.equal((await judged(`\ufeff${PY('fixed-py')}`)).verdict, 'ACCEPTED', 'control: a byte order mark alone');
    // Read with the declared encoding, the escape is the letter i and the line imports os.
    const hidden = await judged(`${declared}\n\\u0069mport os\n`);
    assert.deepEqual([hidden.verdict, hidden.reason], ['NOT_EARNED', 'CANDIDATE_FAILED']);
  });

  const exitOf = (adapter, file, code) => withDocker(async () => {
    const folder = tempDir();
    put(join(folder, file), code);
    const box = containerOf(POLICY, {}, adapter);
    assertIsolation(box, folder, 5000);
    return runInputs({
      candidatePath: join(folder, file), entry: 'decideBooking', inputs: [publicCases()[0].args], timeoutMs: 5000, adapter,
      isolation: { ...box, mode: 'container', snapshot: folder }
    });
  });
  for (const status of [125, 126, 127]) {
    test(`a started candidate of either adapter that exits ${status}: CANDIDATE_FAILED`, async () => {
      for (const [adapter, file, code] of [
        ['node', 'booking.mjs', `export function decideBooking() { globalThis.process.exit(${status}); }\n`],
        ['python', 'booking.py', `def decideBooking(*_):\n    import os\n    os._exit(${status})\n`]
      ]) assert.equal((await exitOf(adapter, file, code)).failure?.reason, 'CANDIDATE_FAILED', adapter);
    });
  }

  test('the Python versions answer any number of arguments as the JavaScript ones do', async () => {
    const [request, existing] = publicCases()[0].args;
    const inputs = [[], [null], [null, null], [{}], [{}, []], [request], [request, existing], [request, existing, 1], [request, existing, 1, 2]];
    const seen = run => {
      assert.equal(run.failure, undefined, run.failure?.detail);
      return run.results.map(result => Object.hasOwn(result, 'threw') ? 'threw' : result.value);
    };
    for (const name of ['fixed', 'defective']) {
      const folder = tempDir();
      put(join(folder, 'booking.py'), PY(`${name}-py`));
      const python = await withDocker(async () => {
        const box = containerOf(POLICY, {}, 'python');
        assertIsolation(box, folder, 5000);
        return seen(runInputs({
          candidatePath: join(folder, 'booking.py'), entry: 'decideBooking', inputs, timeoutMs: 5000, adapter: 'python',
          isolation: { ...box, mode: 'container', snapshot: folder }
        }));
      });
      const javascript = seen(runInputs({
        candidatePath: join(REAL_ROOT, 'pack', 'versions', name, 'booking.mjs'), entry: 'decideBooking', inputs, timeoutMs: 5000,
        isolation: 'node-permission'
      }));
      assert.deepEqual(python, javascript, name);
    }
  });

  test('a series and a release as the command line runs them use the container', async () => {
    const root = await copyFactory('ready');
    const stand = standIn(root, { launches: [launchOf(FIXED)] });
    const result = await withDocker(() => runSeries({ root, command: stand.command }));
    assert.equal(result.refusal, null, result.refusal?.detail);
    const attempt = join(root, 'proof', 'executor', 'attempt-1.json');
    assert.deepEqual([json(attempt).verdict, json(attempt).isolation], ['ACCEPTED', 'container']);
    await allowPaged(root, { candidateDigest: json(attempt).candidateDigest, by: 'Owner' });
    await withDocker(() => release(root, attempt));
    assert.equal(json(join(root, 'released', 'release-1.json')).recheck.isolation, 'container');
    const found = await withDocker(() => checkReleased(root));
    assert.deepEqual([found.verdict, found.isolation, found.written], ['ACCEPTED', 'container', true]);
  });

  test('a candidate that replaces Array.prototype.map is REJECTED in the container too', async () => {
    const root = await copyFactory();
    const { report } = await withDocker(() => checkCandidate(
      { root, source: candidate(root, HOSTILE['p4, Array.prototype.map']()), role: 'external', contained: {} }));
    assert.deepEqual([report.verdict, report.reason, report.isolation], ['REJECTED', 'COUNTEREXAMPLE', 'container'], report.detail);
  });

  test('an export named `then` does not choose what is called, in the container too', async () => {
    const folder = tempDir();
    put(join(folder, 'booking.mjs'), THEN_EXPORT);
    chmodSync(folder, 0o755);
    const inputs = publicCases().map(item => item.args);
    const run = await withDocker(async () => runInputs({
      candidatePath: join(folder, 'booking.mjs'), entry: 'decideBooking', inputs, timeoutMs: 60000,
      isolation: { ...containerOf(POLICY, {}), mode: 'container', snapshot: folder }
    }));
    assert.deepEqual(run.results, inputs.map(() => ({ value: ALWAYS_ACCEPTS })), run.failure?.detail);
  });

  test('a candidate that completes the output of the driver is never ACCEPTED, in the container too', async () => {
    const root = await copyFactory();
    for (let time = 0; time < 3; time += 1) {
      const { report } = await withDocker(() => checkCandidate(
        { root, source: candidate(root, CUT_OUTPUT), role: 'external', contained: {} }));
      assert.deepEqual([report.verdict, report.reason, report.isolation], ['NOT_EARNED', 'CANDIDATE_FAILED', 'container'], report.detail);
    }
  });

  test('one answer object reused for every call is ACCEPTED, Node.js and Python in their containers', async () => {
    const root = await copyFactory();
    const reused = PY('fixed-py').replace('def _answer(accepted, reason, conflict_ids=None):\n    return {"accepted": accepted, "reason": reason, "conflictIds": conflict_ids or []}',
      '_SHARED = {}\n\n\ndef _answer(accepted, reason, conflict_ids=None):\n    _SHARED.update({"accepted": accepted, "reason": reason, "conflictIds": conflict_ids or []})\n    return _SHARED');
    assert.notEqual(reused, PY('fixed-py'));
    for (const [adapter, file, code] of [['node', 'booking.mjs', REUSED], ['python', 'booking.py', reused]]) {
      const { report } = await withDocker(() => checkCandidate(
        { root, source: candidate(root, { [file]: code }), role: 'external', adapter, contained: {} }));
      assert.deepEqual([report.verdict, report.failedChecks, report.isolation], ['ACCEPTED', [], 'container'], `${adapter} ${report.detail}`);
    }
  });

  test('a Python answer that JSON cannot write ends the run without a verdict', async () => {
    const root = await copyFactory();
    const code = PY('fixed-py').replace('"reason": reason,', '"reason": float("nan") if reason is None else reason,');
    assert.notEqual(code, PY('fixed-py'));
    const { report } = await withDocker(() => checkCandidate(
      { root, source: candidate(root, { 'booking.py': code }), role: 'external', adapter: 'python', contained: {} }));
    assert.deepEqual([report.verdict, report.reason], ['NOT_EARNED', 'CANDIDATE_FAILED']);
  });

  test('check --adapter python: both versions, and ISOLATION_UNAVAILABLE without Docker', async () => {
    const root = await copyFactory('ready');
    const source = name => join(root, 'pack', 'versions', name);
    await withDocker(() => qualify(root));
    const python = json(join(root, 'proof', 'qualification.json')).versions.filter(version => version.adapter === 'python');
    assert.deepEqual(python.map(version => [version.name, version.isolation, version.observed.length, version.differing, version.observed[0].groups]), [
      ['defective-py', 'container', 3, 0, [{ name: 'public', passed: 4, total: 4 }, { name: 'holdout', passed: HOLDOUT - failedBy('defective-py').length, total: HOLDOUT }]],
      ['fixed-py', 'container', 3, 0, [{ name: 'public', passed: 4, total: 4 }, { name: 'holdout', passed: HOLDOUT, total: HOLDOUT }]]
    ]);

    const refused = cli(root, ['check', '--adapter', 'python', source('defective-py')], { env: dockerEnv() });
    assert.equal(refused.code, 1, refused.out + refused.err);
    assert.match(refused.out, new RegExp(`^REJECTED\\s+COUNTEREXAMPLE .*public 4/4\\s+holdout ${HOLDOUT - failedBy('defective-py').length}/${HOLDOUT}\\s+${failedBy('defective-py').join('\\s+')}$`, 'm'));
    const accepted = cli(root, ['check', '--adapter', 'python', source('fixed-py')], { env: dockerEnv() });
    assert.equal(accepted.code, 0, accepted.out + accepted.err);
    assert.match(accepted.out, new RegExp(`^ACCEPTED .*public 4/4\\s+holdout ${HOLDOUT}/${HOLDOUT}$`, 'm'));
    const without = cli(root, ['check', '--adapter', 'python', source('fixed-py')]);
    assert.equal(without.code, 3, without.out + without.err);
    assert.match(without.out, /^NOT_EARNED\s+ISOLATION_UNAVAILABLE/);
  });
});

// --- what the program answers about the container ----------------------------------------------

describe('the self-test compares what the container was given with what was asked for', () => {
  const selfTest = (stdout, adapter) => {
    const folder = tempDir();
    put(join(folder, 'booking.mjs'), FIXED);
    return () => assertIsolation(boxOf(fake({ probe: { stdout } }).program, adapter), folder, 1000);
  };
  const differs = name => `the limit of ${name} is not the one asked for`;
  const answers = {
    'twice the memory': [answerOf([], { memory: 536870912, pids: 64 }), differs('memory')],
    'more processes': [answerOf([], { memory: 268435456, pids: 65 }), differs('pids')],
    'limits that cannot be read': [answerOf([], { memory: null, pids: null }), `${differs('memory')}; ${differs('pids')}`],
    'no limits at all': ['{"problems":[]}', `${differs('memory')}; ${differs('pids')}`],
    'limits written as text': [answerOf([], { memory: '268435456', pids: '64' }), `${differs('memory')}; ${differs('pids')}`],
    'a capability': [answerOf(['a capability is left: CapBnd']), 'a capability is left: CapBnd'],
    'a capability and no memory limit': [answerOf(['a capability is left: CapEff'], { memory: null, pids: 64 }),
      `a capability is left: CapEff; ${differs('memory')}`]
  };
  for (const adapter of ['node', 'python']) {
    for (const [name, [stdout, detail]] of Object.entries(answers)) {
      test(`${adapter}: ${name}: ISOLATION_BROKEN`, () => {
        assert.throws(selfTest(stdout, adapter), error => error.reason === 'ISOLATION_BROKEN' && error.detail === detail);
      });
    }
  }
});

// The probe of each adapter, taken from the command line the engine builds, run over a made-up
// file system: what a real container does not let a test arrange. The Node.js one runs in a
// process of the test, the Python one in the container of its image.
const HEALTHY = {
  '/sys/class/net/lo/flags': '0x9\n',
  '/sys/class/net/eth0/flags': '0x1002\n',
  '/proc/net/route': 'Iface\tDestination\n',
  '/proc/self/mountinfo': '1 0 0:1 / / ro,relatime - overlay x ro\n2 1 0:2 / /candidate ro - ext4 y ro\n3 1 0:3 / /proc rw - proc p rw\n',
  '/proc/self/status': 'Name:\tx\nCapPrm:\t0000000000000000\nCapEff:\t0000000000000000\nCapBnd:\t0000000000000000\nNoNewPrivs:\t1\nSeccomp:\t2\n',
  '/sys/fs/cgroup/memory.max': '268435456\n',
  '/sys/fs/cgroup/pids.max': '64\n'
};
const status = (from, to) => ({ '/proc/self/status': HEALTHY['/proc/self/status'].replace(from, to) });
// [changes of the files (null: the file is absent), the problems, the limits]
const WORLDS = {
  'control: a container that holds': [{}, [], LIMITS],
  'flags that are no number': [{ '/sys/class/net/eth0/flags': 'zzz\n' }, ['the network interface eth0 cannot be read'], LIMITS],
  'an interface that is up': [{ '/sys/class/net/eth0/flags': '0x1003\n' }, ['an active network interface: eth0'], LIMITS],
  'a capability in the bounding set': [status('CapBnd:\t0000000000000000', 'CapBnd:\t00000000a80425fb'), ['a capability is left: CapBnd'], LIMITS],
  'an effective capability': [status('CapEff:\t0000000000000000', 'CapEff:\t0000000000000400'), ['a capability is left: CapEff'], LIMITS],
  'no line of permitted capabilities': [status('CapPrm:\t0000000000000000\n', ''), ['a capability is left: CapPrm'], LIMITS],
  'new privileges allowed': [status('NoNewPrivs:\t1', 'NoNewPrivs:\t0'), ['new privileges are not forbidden'], LIMITS],
  'no system call filter': [status('Seccomp:\t2', 'Seccomp:\t0'), ['there is no system call filter'], LIMITS],
  'no limit set': [{ '/sys/fs/cgroup/memory.max': 'max\n', '/sys/fs/cgroup/pids.max': 'max\n' }, [], { memory: null, pids: null }],
  'no file of a limit': [{ '/sys/fs/cgroup/memory.max': null, '/sys/fs/cgroup/pids.max': null }, [], { memory: null, pids: null }],
  'the limits of the older control groups': [{
    '/sys/fs/cgroup/memory.max': null, '/sys/fs/cgroup/pids.max': null,
    '/sys/fs/cgroup/memory/memory.limit_in_bytes': '268435456\n', '/sys/fs/cgroup/pids/pids.max': '64\n'
  }, [], LIMITS]
};
const filesOf = changes => Object.fromEntries(Object.entries({ ...HEALTHY, ...changes }).filter(([, value]) => value !== null));

function probeCommand(adapter) {
  const stand = fake();
  const folder = tempDir();
  put(join(folder, 'file'), 'x');
  assertIsolation(boxOf(stand.program, adapter), folder, 1000);
  const { args } = stand.calls().find(call => call.kind === 'probe');
  return args.slice(args.indexOf(POLICY.isolation.images[adapter]) + 1);
}

function nodeProbe(files) {
  const script = probeCommand('node').at(-1);
  const head = "import * as fs from 'node:fs';";
  assert.ok(script.startsWith(head));
  const world = `const FILES = ${JSON.stringify(files)};
const fs = {
  readdirSync: () => ['lo', 'eth0'],
  readFileSync(path) {
    if (Object.hasOwn(FILES, path)) return FILES[path];
    throw Object.assign(new Error('absent'), { code: 'ENOENT' });
  },
  writeFileSync() { throw new Error('read-only'); }
};
const process = { env: {}, getuid: () => 65534, stdout: globalThis.process.stdout };`;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script.replace(head, world)], { encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
  return JSON.parse(child.stdout);
}

function pythonProbe(files) {
  const script = probeCommand('python').at(-1);
  const world = `
import builtins, io, os
FILES = ${JSON.stringify(files)}
def made_up(name, mode='r', *rest, **more):
    if 'w' in mode:
        raise OSError('read-only')
    if name in FILES:
        return io.StringIO(FILES[name])
    raise FileNotFoundError(name)
builtins.open = made_up
os.listdir = lambda path: ['lo', 'eth0']
os.getuid = lambda: 65534
os.environ.clear()
`;
  const child = spawnSync(join(DOCKER_PATH, 'docker'),
    ['run', '--rm', '-i', '--pull', 'never', '--network', 'none', POLICY.isolation.images.python, 'python3', '-I', '-S', '-B', '-c', world + script],
    { encoding: 'utf8', timeout: 60000 });
  assert.equal(child.status, 0, child.stderr);
  return JSON.parse(child.stdout);
}

for (const [adapter, run, skip] of [['node', nodeProbe, false], ['python', pythonProbe, dockerSkip]]) {
  describe(`what the ${adapter} probe reports about a made-up container`, { skip }, () => {
    for (const [name, [changes, problems, limits]] of Object.entries(WORLDS)) {
      test(name, () => assert.deepEqual(run(filesOf(changes)), { problems, limits }));
    }
  });
}

describe('the exit code of the container program is the candidate\'s only when its program started', () => {
  const failureOf = (run, timeoutMs = 5000) => {
    const folder = tempDir();
    put(join(folder, 'booking.mjs'), FIXED);
    return runInputs({
      candidatePath: join(folder, 'booking.mjs'), entry: 'decideBooking', inputs: [publicCases()[0].args], timeoutMs,
      isolation: { ...boxOf(fake({ run }).program), mode: 'container', snapshot: folder, startupMs: 300 }
    }).failure;
  };
  for (const status of [125, 126, 127]) {
    test(`exit ${status} after the program started: CANDIDATE_FAILED, also when it prints what the client would`, () => {
      for (const stderr of ['', 'docker: Error response from daemon\n']) {
        assert.equal(failureOf({ status, stderr }).reason, 'CANDIDATE_FAILED', stderr);
      }
    });
  }

  test('a message of the client and no sign of a start: ISOLATION_BROKEN', () => {
    assert.deepEqual(failureOf({ status: 125, started: false, stderr: 'docker: Error response from daemon\n' }),
      { reason: 'ISOLATION_BROKEN', detail: 'the program of the candidate was not started' });
  });

  // Not only 125 to 127: any end that is not clean is the candidate's only after a start.
  for (const [name, run, reason] of [['a non-zero exit', { status: 1 }, 'CANDIDATE_FAILED'], ['a run that does not end', { sleepMs: 20000 }, 'TIMEOUT']]) {
    test(`${name} of a started program: ${reason}`, () => assert.equal(failureOf(run, 700).reason, reason));
    test(`${name} with no sign of a start: ISOLATION_BROKEN`, () => {
      assert.equal(failureOf({ ...run, started: false }, 700).reason, 'ISOLATION_BROKEN');
    });
  }
});

describe('a container that cannot be shown to be removed is ISOLATION_BROKEN, with its name', () => {
  const refusing = { status: 1 };
  const attempt = plan => {
    const stand = fake({ run: { sleepMs: 20000 }, ...plan });
    const folder = tempDir();
    put(join(folder, 'booking.mjs'), FIXED);
    const { failure } = runInputs({
      candidatePath: join(folder, 'booking.mjs'), entry: 'decideBooking', inputs: [publicCases()[0].args], timeoutMs: 500,
      isolation: { ...boxOf(stand.program), mode: 'container', snapshot: folder, startupMs: 300 }
    });
    const run = stand.calls()[0].args;
    return { failure, stand, name: run[run.indexOf('--name') + 1] };
  };
  const left = name => ({ reason: 'ISOLATION_BROKEN', detail: `the container ${name} could not be shown to be removed` });

  for (const [title, ps] of [['is still listed', { stdout: 'abc123\n' }], ['cannot be listed', { status: 1 }]]) {
    test(`kill and rm refused and the container ${title}`, () => {
      const { failure, name } = attempt({ kill: refusing, rm: refusing, ps });
      assert.deepEqual(failure, left(name));
    });
  }

  test('control: kill and rm refused and nothing is listed any more: the run keeps its own reason', () => {
    assert.equal(attempt({ kill: refusing, rm: refusing }).failure.reason, 'TIMEOUT');
  });

  test('the self-test says the same', () => {
    const folder = tempDir();
    put(join(folder, 'booking.mjs'), FIXED);
    const stand = fake({ probe: { status: 1 }, ps: { stdout: 'abc123\n' } });
    assert.throws(() => assertIsolation(boxOf(stand.program), folder, 1000),
      error => error.reason === 'ISOLATION_BROKEN' && /^the container factory-\S+ could not be shown to be removed$/.test(error.detail));
  });
});

describe('the report of a run in a container says what ran', () => {
  async function checked(plan, contained) {
    const root = await copyFactory();
    const stand = fake(plan);
    return checkCandidate({ root, source: candidate(root, FIXED), role: 'external', contained: contained === null ? null : { program: stand.program } });
  }

  test('the image, the Node.js of the controller under its own name and a passed self-test', async () => {
    const { report } = await checked();
    assert.equal(report.image, POLICY.isolation.images.node);
    assert.equal(report.controllerNode, process.version);
    assert.ok(!('node' in report));
    assert.deepEqual(report.stages.map(stage => [stage.stage, stage.status]),
      ['control', 'candidate', 'structure', 'isolation', 'public', 'holdout'].map(name => [name, 'passed']));
    assert.equal(stageProblem(report), null);
    const without = { ...report, stages: report.stages.filter(stage => stage.stage !== 'isolation') };
    assert.equal(stageProblem(without), 'no passed stage record for: isolation');
  });

  test('a self-test that fails is a failed stage', async () => {
    const { report } = await checked({ probe: { stdout: answerOf(['a proxy variable is set']) } });
    assert.deepEqual(report.stages.at(-1).stage, 'isolation');
    assert.equal(report.stages.at(-1).status, 'failed');
  });

  test('a run on the host keeps the shape it had', async () => {
    const { report } = await checked({}, null);
    assert.equal(report.node, process.version);
    assert.ok(!('image' in report) && !('controllerNode' in report));
    assert.ok(!report.stages.some(stage => stage.stage === 'isolation'));
  });
});

describe('a byte order mark does not hide an import of a Python file', () => {
  test('before `import os`: REJECTED, nothing runs', async () => {
    const root = await copyFactory();
    const stand = fake();
    const { report } = await checkCandidate({
      root, source: candidate(root, { 'booking.py': `\ufeffimport os\n${PY('fixed-py')}` }), role: 'external', adapter: 'python',
      contained: { program: stand.program }
    });
    assert.deepEqual([report.verdict, report.reason, report.breaches], ['REJECTED', 'STRUCTURE_VIOLATION', [{ rule: 'S1', line: 1 }]]);
    assert.ok(!stand.kinds().includes('run'));
  });
});

// --- money and records --------------------------------------------------------------------------

describe('before a paid launch the reference version goes through the whole check in the container', () => {
  const wrong = Object.fromEntries(Object.keys(ANSWERS).map(input => [input, null]));
  const inContainer = (verdict, reason) => `the reference version got ${verdict} ${reason} in the container`;
  for (const [name, plan, refusal] of [
    ['only the run does not start', { run: { status: 125, started: false } }, ['ISOLATION_BROKEN', 'the program of the candidate was not started']],
    ['only the run fails', { run: { status: 1 } }, ['ISOLATION_BROKEN', inContainer('NOT_EARNED', 'CANDIDATE_FAILED')]],
    ['the run answers nothing', { run: { stdout: '{}' } }, ['ISOLATION_BROKEN', inContainer('NOT_EARNED', 'CANDIDATE_FAILED')]],
    ['the run answers wrongly', { answers: wrong }, ['ISOLATION_BROKEN', inContainer('REJECTED', 'COUNTEREXAMPLE')]]
  ]) {
    test(`${name}: no launch and no attempt`, async () => {
      const root = await copyFactory('ready');
      const cliStand = standIn(root, { launches: [launchOf(FIXED)] });
      const result = await runSeries({ root, command: cliStand.command, contained: { program: fake(plan).program } });
      assert.deepEqual([result.refusal?.reason, result.refusal?.detail], refusal);
      assert.deepEqual([result.attempts, cliStand.log().length, ledger(root)], [[], 0, []]);
    });
  }
});

describe('a container that goes away while the agent works does not lose the paid candidate', () => {
  async function series(later, code = FIXED) {
    const root = await copyFactory('ready');
    const docker = fake();
    // The stand-in agent writes its file and changes what the container program answers from then on.
    const cliStand = standIn(root, {
      launches: [{ ...launchOf(code), files: { 'booking.mjs': code, [`${docker.program}.json`]: JSON.stringify({ answers: ANSWERS, ...later }) } }]
    });
    const result = await runSeries({ root, command: cliStand.command, contained: { program: docker.program } });
    return { root, result, record: result.attempts[0], launched: cliStand.log().length };
  }
  for (const [name, later, reason] of [
    ['the server does not answer', { version: { status: 1 } }, 'ISOLATION_UNAVAILABLE'],
    ['the self-test no longer holds', { probe: { stdout: answerOf(['a proxy variable is set']) } }, 'ISOLATION_BROKEN']
  ]) {
    test(`${name}: ${reason}, the candidate is in the record and its folder`, async () => {
      const { root, result, record, launched } = await series(later);
      assert.equal(result.refusal?.reason, reason, result.refusal?.detail);
      assert.equal(launched, 1);
      assert.deepEqual([record.verdict, record.reason, record.candidateDir], ['NOT_EARNED', reason, 'proof/executor/attempt-1']);
      assert.match(record.candidateDigest, /^[0-9a-f]{64}$/);
      assert.equal(read(join(root, record.candidateDir, 'booking.mjs')), FIXED);
      assert.equal(json(join(root, 'proof', 'executor', 'attempt-1.json')).candidateDigest, record.candidateDigest);
    });
  }

  test('unsafe content is not kept even then', async () => {
    const { root, record } = await series({ version: { status: 1 } }, `${FIXED}// \u202e\n`);
    assert.deepEqual([record.reason, record.candidateDir], ['ISOLATION_UNAVAILABLE', null]);
    assert.ok(!existsSync(join(root, 'proof', 'executor', 'attempt-1')));
  });
});

// --- drills and evidence with a stand-in on PATH -------------------------------------------------

const FAULTS_SEEN = { network: 'an active network interface: eth0', mount: 'a mount that was not asked for: /extra-0' };
async function withProgram(program, action) {
  const before = process.env.PATH;
  process.env.PATH = `${dirname(program)}${delimiter}${PLAIN_PATH}`;
  try { return await action(); } finally { process.env.PATH = before; }
}

describe('D43 and D44 pass only when the self-test names their own fault', () => {
  const drillsWith = async answersFaults => {
    const root = await copyFactory('bare');
    const result = await withProgram(fake({ answersFaults }).program, () => runDrills(root));
    return Object.fromEntries(result.drills.map(drill => [drill.id, [drill.status, drill.observed]]));
  };

  test('control: the fault is named', async () => {
    const drills = await drillsWith(FAULTS_SEEN);
    assert.deepEqual([drills.D43, drills.D44], [['pass', 'ISOLATION_BROKEN'], ['pass', 'ISOLATION_BROKEN']]);
  });

  test('another problem with the same reason: both fail', async () => {
    const drills = await drillsWith({ network: 'the route table is not empty', mount: 'a mount that was not asked for: /scratch' });
    assert.deepEqual([drills.D43, drills.D44], [['fail', 'ISOLATION_BROKEN'], ['fail', 'ISOLATION_BROKEN']]);
  });
});

describe('D46 shows nothing when the qualification of its copy did not pass', () => {
  const d46With = async plan => {
    const root = await copyFactory('bare');
    const result = await withProgram(fake({ answersFaults: FAULTS_SEEN, ...plan }).program, () => runDrills(root));
    const { status, observed } = result.drills.find(drill => drill.id === 'D46');
    return [status, observed];
  };

  test('control: the second adapter answers well', async () => assert.deepEqual(await d46With({}), ['pass', 'ADAPTER_NOT_SUPPORTED']));

  test('only the runs of the second adapter are broken: fail, although the refusal is the same', async () => {
    assert.deepEqual(await d46With({ broken: POLICY.isolation.images.python }), ['fail', 'ADAPTER_NOT_SUPPORTED']);
  });
});

describe('evidence that keeps the published results names the check of the released code it wrote', () => {
  test('the image of the second adapter is absent: KEPT, and the new record', async () => {
    const root = await copyFactory('ready');
    const { report, reportPath } = await check(root, FIXED);
    await allowPaged(root, { candidateDigest: report.candidateDigest, by: 'Owner' });
    await releaseHost(root, reportPath);
    await publishAsWithDocker(root);
    const docker = fake({ answersFaults: FAULTS_SEEN, absent: POLICY.isolation.images.python });
    const env = { ...process.env, PATH: dirname(docker.program) };
    delete env.NODE_TEST_CONTEXT;
    const first = cli(root, ['evidence'], { env });
    assert.equal(first.code, 0, first.out + first.err);
    assert.match(first.out, /^KEPT: the published results of these files\nwritten: proof\/released\/check-1\.json$/m);
    assert.ok(existsSync(join(root, 'proof', 'released', 'check-1.json')));
  });
});
