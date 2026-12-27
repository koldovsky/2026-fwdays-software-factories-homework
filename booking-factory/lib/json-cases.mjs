// Kernel helper for packs whose checks are JSON cases: inputs go to a restricted process,
// answers come back, and the comparison happens here, in the controller's process. The
// candidate never receives case ids, rules or expected values.
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { ADAPTERS, isRelativePath } from './control.mjs';
import { leftBehind, runContained } from './isolation.mjs';

const isText = value => typeof value === 'string' && value.length > 0;

// Regular expressions and recursive walks of the controller run over an answer.
const MAX_ANSWER = 4096;
const tooLarge = answer => {
  try { return (JSON.stringify(answer)?.length ?? 0) > MAX_ANSWER; } catch { return true; }
};

// <folder>/target/public-cases.json and <folder>/holdout-cases.json, each
// {requirement, cases: [{id, rule, args, expected}]}. `caseProblem` returns what is wrong
// with one case, or null.
export function loadCases(folder, caseProblem = () => null) {
  const ids = new Set();
  let requirement;
  return [['public', 'target/public-cases.json'], ['holdout', 'holdout-cases.json']].map(([name, file]) => {
    const fail = what => { throw new Error(`pack/${file}: ${what}`); };
    let data;
    try { data = JSON.parse(readFileSync(join(folder, file), 'utf8')); } catch { fail('not readable JSON'); }
    if (!isText(data?.requirement) || (requirement ??= data.requirement) !== data.requirement) fail('requirement id');
    if (!Array.isArray(data.cases) || data.cases.length === 0) fail('no cases');
    for (const item of data.cases) {
      if (!isText(item?.id) || ids.has(item.id) || !isText(item.rule) || !Array.isArray(item.args) ||
        !Object.hasOwn(item, 'expected')) fail(`broken case ${item?.id}`);
      const problem = caseProblem(item);
      if (problem) fail(`${item.id}: ${problem}`);
      // Otherwise every correct candidate would be refused.
      if (tooLarge(item.expected)) fail(`${item.id}: the expected answer is larger than the answer limit`);
      ids.add(item.id);
    }
    return { name, cases: data.cases };
  });
}

// The first thing a driver does is to write this to standard error. Only with it is the exit code
// of a container run, and its end by time, the candidate's own: the candidate can add to that
// stream, not take it back.
const STARTED = 'factory-started';

// An adapter only builds a command line. The program reads the inputs as JSON from standard
// input and prints {"loadError": code} or {"results": [{value} | {threw: code}]}.
// The permission model does not cover node:sqlite, which could create files, so it is switched off.
// It does not cover V8 flags set at run time, several of which name an output file, so V8 is told
// to stop on any such change; nor tracing and the heap snapshot near the heap limit, which write
// into the working folder, so the program removes the functions that switch them on.
// Signals are not restricted by the permission model, so the program removes the functions that
// send them before it imports the candidate: those of `process`, and the kill of a child process
// handle, which exists even for a process that was never started.
function nodeAdapter(candidatePath, moduleUrl, entry) {
  const script = `
    import { ChildProcess } from 'node:child_process';
    import { readFileSync, writeSync } from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    import traceEvents from 'node:trace_events';
    import v8 from 'node:v8';
    writeSync(2, '${STARTED}\\n');
    const inputs = JSON.parse(readFileSync(0, 'utf8'));
    const code = error => String(error?.code ?? '');
    let output;
    for (const name of ['kill', '_kill', '_debugProcess', '_debugEnd']) delete process[name];
    delete Object.getPrototypeOf(new ChildProcess()._handle).kill;
    delete v8.setFlagsFromString;
    delete v8.setHeapSnapshotNearHeapLimit;
    delete traceEvents.createTracing;
    syncBuiltinESMExports();
    try {
      const loaded = await import(${JSON.stringify(moduleUrl)});
      const entry = loaded[${JSON.stringify(entry)}];
      output = typeof entry !== 'function' ? { loadError: 'NO_ENTRY' } : {
        results: inputs.map(args => {
          try { return { value: entry(...args) }; } catch (error) { return { threw: code(error) }; }
        })
      };
    } catch (error) { output = { loadError: code(error) }; }
    process.stdout.write(JSON.stringify(output));`;
  return [process.execPath, '--permission', '--no-experimental-sqlite', '--freeze-flags-after-init', `--allow-fs-read=${candidatePath}`, '--input-type=module', '-e', script];
}

// The second adapter. Python has no permission model, so it runs in a container only. The driver
// reads the same inputs and prints the same shape of output. It compiles the file as text, so that
// an encoding declaration cannot make Python run other text than the one the checks read.
const PYTHON_DRIVER = `
import json, os, sys
os.write(2, b'${STARTED}\\n')
inputs = json.load(sys.stdin)
try:
    with open(sys.argv[1], encoding='utf-8-sig') as source:
        text = source.read()
    scope = {'__name__': 'candidate'}
    exec(compile(text, 'candidate', 'exec', dont_inherit=True), scope)
    entry = scope.get(sys.argv[2])
    if not callable(entry):
        output = {'loadError': 'NO_ENTRY'}
    else:
        results = []
        for args in inputs:
            try:
                results.append({'value': entry(*args)})
            except BaseException:
                results.append({'threw': ''})
        output = {'results': results}
except BaseException:
    output = {'loadError': ''}
sys.stdout.write(json.dumps(output, allow_nan=False))
`;
const pythonAdapter = (candidatePath, entry) => ['python3', '-I', '-S', '-B', '-c', PYTHON_DRIVER, candidatePath, entry];

const failure = (reason, detail) => ({ failure: { reason, detail } });

// `isolation` is 'node-permission' for the host process, or the container of lib/isolation.mjs
// with `mode: 'container'` and the folder it mounts.
export function runInputs({ candidatePath, entry, inputs, timeoutMs, isolation, adapter = 'node' }) {
  const contained = isolation?.mode === 'container';
  if (!contained && isolation !== 'node-permission') return failure('CANDIDATE_FAILED', 'unknown isolation mode');
  if (!ADAPTERS.includes(adapter)) return failure('CANDIDATE_FAILED', 'unknown adapter');
  if (!contained && adapter !== 'node') return failure('ISOLATION_UNAVAILABLE', 'this adapter runs in a container only');
  let path;
  let inner;
  try {
    path = realpathSync(candidatePath);
    if (contained) inner = relative(realpathSync(isolation.snapshot), path).split(sep).join('/');
  } catch { return failure('CANDIDATE_FAILED', 'the candidate file is missing'); }
  const options = { input: JSON.stringify(inputs), timeoutMs };
  let child;
  if (contained) {
    if (!isRelativePath(inner)) return failure('CANDIDATE_FAILED', 'the candidate file is outside the mounted copy');
    // For Node.js the same program as on the host, with the paths of the container.
    const command = adapter === 'python' ? pythonAdapter(`/candidate/${inner}`, entry)
      : ['node', ...nodeAdapter(`/candidate/${inner}`, `file:///candidate/${inner}`, entry).slice(1)];
    options.timeoutMs += isolation.startupMs;
    child = runContained(isolation, { ...options, snapshot: isolation.snapshot, command });
    if (child.leftBehind) return failure('ISOLATION_BROKEN', leftBehind(child.leftBehind));
    // However the run ended badly, without the marker it is not the candidate that failed.
    if ((child.error || child.status !== 0) && !child.stderr?.includes(STARTED)) {
      return failure('ISOLATION_BROKEN', 'the program of the candidate was not started');
    }
  } else {
    const [program, ...args] = nodeAdapter(path, pathToFileURL(path).href, entry);
    child = spawnSync(program, args, {
      input: options.input, encoding: 'utf8', timeout: timeoutMs, killSignal: 'SIGKILL',
      maxBuffer: 1048576, windowsHide: true, env: {}
    });
  }
  if (child.error?.code === 'ETIMEDOUT') return failure('TIMEOUT', `no answer within ${options.timeoutMs} ms`);
  if (child.status !== 0 && child.stderr?.includes('ERR_ACCESS_DENIED')) return failure('ACCESS_DENIED', 'the candidate asked for more than it is given');
  if (child.error || child.status !== 0) return failure('CANDIDATE_FAILED', 'the candidate process did not finish normally');
  let output;
  try { output = JSON.parse(child.stdout); } catch { return failure('CANDIDATE_FAILED', 'the output is not one JSON object'); }
  const denied = output?.loadError === 'ERR_ACCESS_DENIED' ||
    (Array.isArray(output?.results) && output.results.some(result => result?.threw === 'ERR_ACCESS_DENIED'));
  if (denied) return failure('ACCESS_DENIED', 'the candidate asked for more than it is given');
  if (!Array.isArray(output?.results) || output.results.length !== inputs.length ||
    !output.results.every(result => result !== null && typeof result === 'object')) {
    return failure('CANDIDATE_FAILED', 'the candidate did not load or did not answer every input');
  }
  if (output.results.some(result => tooLarge(result.value) || tooLarge(result.threw))) {
    return failure('CANDIDATE_FAILED', 'an answer is larger than the limit');
  }
  return { results: output.results };
}

// The judge of the pack contract for JSON cases. The first group is the public one: a failure
// there ends the check, and only its inputs and the candidate's own answers become feedback.
export function judgeCases({ suite, candidateDir, file, entry, compare = isDeepStrictEqual, timeoutMs, isolation, adapter, stopped }) {
  const judged = { groups: [], failure: null, counterexample: null, feedback: '' };
  for (const [index, { name, cases }] of suite.entries()) {
    if (stopped()) return { ...judged, failure: { reason: 'STOPPED', detail: 'the STOP file exists' } };
    const start = performance.now();
    const run = runInputs({ candidatePath: join(candidateDir, file), entry, inputs: cases.map(item => item.args), timeoutMs, isolation, adapter });
    const ms = Math.round(performance.now() - start);
    if (run.failure) {
      judged.groups.push({ name, passed: null, failed: [], total: cases.length, ms });
      return { ...judged, failure: run.failure };
    }
    const group = { name, passed: [], failed: [], ms };
    cases.forEach((item, position) => {
      const result = run.results[position];
      if (Object.hasOwn(result, 'value') && compare(result.value, item.expected)) return group.passed.push(item.id);
      group.failed.push(item.id);
      judged.counterexample ??= {
        checkId: item.id, rule: item.rule, expected: item.expected,
        actual: Object.hasOwn(result, 'threw') ? { threw: result.threw } : result.value ?? null
      };
    });
    judged.groups.push(group);
    if (index === 0) {
      judged.feedback = cases.map((item, position) => {
        const result = run.results[position];
        const answer = Object.hasOwn(result, 'threw') ? 'an exception' : JSON.stringify(result.value) ?? 'nothing';
        return `input ${JSON.stringify(item.args)} -> your answer ${answer}`;
      }).join('\n');
    }
    if (group.failed.length) break;
  }
  return judged;
}
