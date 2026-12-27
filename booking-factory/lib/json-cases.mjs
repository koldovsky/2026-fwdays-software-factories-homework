// Kernel helper for packs whose checks are JSON cases: inputs go to a restricted process,
// answers come back, and the comparison happens here, in the controller's process. The
// candidate never receives case ids, rules or expected values.
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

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

// An adapter only builds a command line. The program reads the inputs as JSON from standard
// input and prints {"loadError": code} or {"results": [{value} | {threw: code}]}.
// The permission model does not cover node:sqlite, which could create files, so it is switched off.
// It does not cover V8 flags set at run time, several of which name an output file, so V8 is told
// to stop on any such change; nor tracing and the heap snapshot near the heap limit, which write
// into the working folder, so the program removes the functions that switch them on.
// Signals are not restricted by the permission model, so the program removes the functions that
// send them before it imports the candidate: those of `process`, and the kill of a child process
// handle, which exists even for a process that was never started.
function nodeAdapter(candidatePath, entry) {
  const script = `
    import { ChildProcess } from 'node:child_process';
    import { readFileSync } from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    import traceEvents from 'node:trace_events';
    import v8 from 'node:v8';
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
      const loaded = await import(${JSON.stringify(pathToFileURL(candidatePath).href)});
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

const failure = (reason, detail) => ({ failure: { reason, detail } });

export function runInputs({ candidatePath, entry, inputs, timeoutMs, isolation }) {
  if (isolation !== 'node-permission') return failure('CANDIDATE_FAILED', 'unknown isolation mode');
  let path;
  try { path = realpathSync(candidatePath); } catch { return failure('CANDIDATE_FAILED', 'the candidate file is missing'); }
  const [program, ...args] = nodeAdapter(path, entry);
  const child = spawnSync(program, args, {
    input: JSON.stringify(inputs), encoding: 'utf8', timeout: timeoutMs, killSignal: 'SIGKILL',
    maxBuffer: 1048576, windowsHide: true, env: {}
  });
  if (child.error?.code === 'ETIMEDOUT') return failure('TIMEOUT', `no answer within ${timeoutMs} ms`);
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
export function judgeCases({ suite, candidateDir, file, entry, compare = isDeepStrictEqual, timeoutMs, isolation, stopped }) {
  const judged = { groups: [], failure: null, counterexample: null, feedback: '' };
  for (const [index, { name, cases }] of suite.entries()) {
    if (stopped()) return { ...judged, failure: { reason: 'STOPPED', detail: 'the STOP file exists' } };
    const start = performance.now();
    const run = runInputs({ candidatePath: join(candidateDir, file), entry, inputs: cases.map(item => item.args), timeoutMs, isolation });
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
