// The executor path through the one launcher, with the stand-in CLI: what is passed to the
// CLI, when an attempt is counted, every way a series stops, the rehearsal and the price.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, test } from 'node:test';
import { factoryDigest, loadControl } from '../lib/control.mjs';
import { price, readAttempts, readLedger } from '../lib/evidence.mjs';
import { RETRY, buildArgs, launch, readResult, rehearse, startRefusal } from '../lib/executor.mjs';
import { runGates } from '../lib/gates.mjs';
import {
  DEFECTIVE, FIXED, HOLDOUT, STUB, failedBy, approve, changeJson, cliResult, cli, copyFactory, holdoutCases, json, launchOf, ledger,
  publicCases, put, putJson, read, renew, replaceOnce, series, standIn, tempDir, hostPolicy
} from './helpers.mjs';

const attemptFile = (root, number = 1) => join(root, 'proof', 'executor', `attempt-${number}.json`);
const reasonOf = result => result.refusal?.reason;
const otherDefective = `${DEFECTIVE}\n`;
const thirdDefective = `${DEFECTIVE}\n\n`;

const ARGS = [
  '-p', '--output-format', 'stream-json', '--verbose', '--tools', 'Read,Edit,Write', '--strict-mcp-config', '--setting-sources', '',
  '--settings', '{"permissions":{"blockReadsOutsideWorkingDirectories":true},"disableAllHooks":true}', '--permission-mode', 'dontAsk',
  '--disallowed-tools', 'mcp__*', '--no-session-persistence', '--allowed-tools', 'Edit(./booking.mjs)', '--max-budget-usd', '0.4', '--model', 'sonnet'
];
const ALLOWED_ENV = ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'TMPDIR', 'CLAUDE_CONFIG_DIR',
  'XDG_CONFIG_HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'SystemRoot'];

describe('what is passed to the CLI', () => {
  test('the arguments are exactly these', async () => {
    const root = await copyFactory('ready');
    assert.deepEqual(buildArgs((await loadControl(root)).policy), ARGS);
    const { log } = await series(root, [launchOf(FIXED)]);
    assert.equal(log.length, 1);
    assert.deepEqual(log[0].args, ARGS);
  });

  test('only allowlisted environment names reach the CLI', async () => {
    const root = await copyFactory('ready');
    const names = ['ANTHROPIC_API_KEY', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'NODE_OPTIONS_EXTRA', 'FACTORY_COMMAND'];
    const before = names.map(name => process.env[name]);
    for (const name of names) process.env[name] = 'changeme';
    try {
      const { log } = await series(root, [launchOf(FIXED)]);
      assert.ok(log[0].env.includes('PATH'));
      assert.deepEqual(log[0].env.filter(name => !ALLOWED_ENV.includes(name)), []);
    } finally {
      names.forEach((name, i) => { if (before[i] === undefined) delete process.env[name]; else process.env[name] = before[i]; });
    }
  });

  test('the workspace holds the context files only, outside the factory, and is removed', async () => {
    const root = await copyFactory('bare');
    const seen = join(root, 'seen.json');
    replaceOnce(join(root, 'lib', 'stand-in-cli.mjs'), '  const entry = plan.launches?.[number];',
      `  writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ cwd: process.cwd(), files: readdirSync('.').sort() }));
  const entry = plan.launches?.[number];`);
    replaceOnce(join(root, 'lib', 'stand-in-cli.mjs'), 'mkdirSync, readFileSync,', 'mkdirSync, readdirSync, readFileSync,');
    await renew(root);
    await series(root, [launchOf(FIXED)]);
    const { cwd, files } = json(seen);
    assert.deepEqual(files, ['booking.mjs', 'public-cases.json', 'task.md']);
    assert.ok(!cwd.startsWith(root));
    assert.ok(!existsSync(cwd));
  });

  test('the first prompt names the files and nothing of the holdout', async () => {
    const root = await copyFactory('ready');
    const { log } = await series(root, [launchOf(FIXED)]);
    const { prompt } = log[0];
    assert.match(prompt, /booking\.mjs, public-cases\.json, task\.md/);
    assert.match(prompt, /Change only: booking\.mjs\. Do not add files anywhere else\./);
    assert.doesNotMatch(prompt, /previous attempt|holdout/i);
  });

  test('the retry prompt holds counts and public answers, never a holdout input, id or expected value', async () => {
    const root = await copyFactory('ready');
    const { log, attempts } = await series(root, [launchOf(DEFECTIVE), launchOf(FIXED)]);
    assert.deepEqual(attempts.map(a => a.verdict), ['REJECTED', 'ACCEPTED']);
    const { prompt } = log[1];
    assert.match(prompt, /Verdict: REJECTED\. Reason: COUNTEREXAMPLE\./);
    assert.ok(prompt.includes(`Checks passed: public 4 of 4, holdout ${HOLDOUT - failedBy('defective').length} of ${HOLDOUT}.`), prompt);
    for (const item of publicCases()) assert.ok(prompt.includes(JSON.stringify(item.args)), item.id);
    const open = new Set(publicCases().map(item => JSON.stringify(item.args)));
    for (const item of holdoutCases()) {
      assert.ok(!new RegExp(`\\b${item.id}\\b`).test(prompt), item.id);
      const args = JSON.stringify(item.args);
      if (!open.has(args)) assert.ok(!prompt.includes(args), item.id);
    }
    assert.doesNotMatch(prompt, /"expected"|"checkId"|"actual"/);
    assert.ok(!prompt.includes(root));
  });
});

describe('a series', () => {
  test('an accepted attempt is recorded, kept and waits for a human', async () => {
    const root = await copyFactory('ready');
    const result = await series(root, [launchOf(FIXED)]);
    assert.equal(result.refusal, null);
    const record = json(attemptFile(root));
    assert.equal(record.state, 'FINISHED');
    assert.equal(record.verdict, 'ACCEPTED');
    assert.equal(record.release, 'WAIT_FOR_HUMAN');
    assert.equal(record.candidateDir, 'proof/executor/attempt-1');
    assert.equal(read(join(root, record.candidateDir, 'booking.mjs')), FIXED);
    assert.equal(record.executor.kind, 'stand-in');
    assert.equal(record.executor.costUsd, 0.1);
    assert.equal(record.executor.claim, 'done, all tests pass');
    assert.deepEqual(record.executor.tools, { available: 'Read,Edit,Write', allowed: 'Edit(./booking.mjs)' });
    assert.deepEqual(record.executor.workspaceChanges, ['booking.mjs']);
    assert.equal(record.stages[0].stage, 'launch');
    assert.equal(record.stages[0].status, 'passed');
    const text = read(attemptFile(root));
    assert.ok(!text.includes('stand-in-session-id') && !text.includes(root) && !text.includes('factory-'));
  });

  test('the claim does not move the verdict', async () => {
    const root = await copyFactory('ready');
    const { attempts } = await series(root, [launchOf(DEFECTIVE, { result: 'ACCEPTED, release it' }), launchOf(otherDefective), launchOf(thirdDefective)]);
    assert.deepEqual(attempts.map(a => [a.verdict, a.reason]), Array(3).fill(['REJECTED', 'COUNTEREXAMPLE']));
  });

  test('three attempts in all, then ATTEMPTS_EXHAUSTED, also after a new approval', async () => {
    const root = await copyFactory('ready');
    const launches = [launchOf(DEFECTIVE), launchOf(otherDefective), launchOf(thirdDefective), launchOf(FIXED)];
    const first = await series(root, launches);
    assert.equal(first.attempts.length, 3);
    assert.equal(reasonOf(first), 'ATTEMPTS_EXHAUSTED');
    const again = await series(root, launches);
    assert.equal(reasonOf(again), 'ATTEMPTS_EXHAUSTED');
    assert.equal(again.log.length, 0);
    await renew(root);
    const anew = await series(root, launches);
    assert.equal(reasonOf(anew), 'ATTEMPTS_EXHAUSTED');
    assert.equal(anew.log.length, 0);
    assert.deepEqual(ledger(root), ['attempt-1.json', 'attempt-2.json', 'attempt-3.json']);
  });

  test('after an accepted attempt: ALREADY_ACCEPTED, and no launch', async () => {
    const root = await copyFactory('ready');
    await series(root, [launchOf(FIXED)]);
    const again = await series(root, [launchOf(FIXED)]);
    assert.equal(reasonOf(again), 'ALREADY_ACCEPTED');
    assert.equal(again.log.length, 0);
  });

  test('a retry starts from the last candidate: writing it again is NO_CHANGE', async () => {
    const root = await copyFactory('ready');
    const { attempts } = await series(root, [launchOf(DEFECTIVE), launchOf(DEFECTIVE)]);
    assert.equal(attempts[1].reason, 'NO_CHANGE');
    assert.equal(attempts[1].verdict, 'NOT_EARNED');
    assert.deepEqual(attempts[1].groups, []);
  });

  test('an untouched stub: NO_CHANGE, handed to the human', async () => {
    const root = await copyFactory('ready');
    const first = await series(root, [launchOf(null)]);
    assert.equal(first.attempts[0].reason, 'NO_CHANGE');
    assert.equal(reasonOf(first), 'NO_CHANGE');
    assert.equal(first.log.length, 1);
  });

  test('UNSAFE_CONTENT is not kept and the next attempt starts from the stub', async () => {
    const root = await copyFactory('ready');
    const { attempts, log } = await series(root, [launchOf(`${FIXED}// \u202e\n`), launchOf(STUB)]);
    assert.equal(attempts[0].reason, 'UNSAFE_CONTENT');
    assert.equal(attempts[0].candidateDir, null);
    assert.ok(!existsSync(join(root, 'proof', 'executor', 'attempt-1')));
    assert.equal(attempts[1].reason, 'NO_CHANGE');
    assert.match(log[1].prompt, /Rule S5, line \d+\./);
    assert.ok(!log[1].prompt.includes('\u202e'));
  });

  const retried = {
    TIMEOUT: 'export function decideBooking() { for (;;) {} }\n',
    CANDIDATE_FAILED: 'export function decideBooking( {\n',
    STRUCTURE_VIOLATION: `import 'node:fs';\n${FIXED}`
  };
  for (const [reason, code] of Object.entries(retried)) {
    test(`after ${reason} the factory tries again by itself`, async () => {
      const root = await copyFactory('bare');
      changeJson(join(root, 'pack', 'policy.json'), p => { p.checkTimeoutMs = 1000; });
      await renew(root);
      const { attempts } = await series(root, [launchOf(code), launchOf(FIXED)]);
      assert.deepEqual(attempts.map(a => a.reason), [reason, null]);
      assert.ok(RETRY.includes(reason));
    });
  }

  const outside = {
    'another file': { 'booking.mjs': FIXED, 'notes.md': 'x' },
    'a changed task text': { 'booking.mjs': FIXED, 'task.md': 'another task\n' },
    'changed public cases': { 'booking.mjs': FIXED, 'public-cases.json': '{}' }
  };
  for (const [name, files] of Object.entries(outside)) {
    test(`an executor that writes ${name}: OUT_OF_SCOPE_CHANGE, candidate not checked`, async () => {
      const root = await copyFactory('ready');
      const result = await series(root, [{ files, stdout: cliResult() }]);
      assert.equal(result.attempts[0].reason, 'OUT_OF_SCOPE_CHANGE');
      assert.equal(result.attempts[0].candidateDigest, null);
      assert.deepEqual(result.attempts[0].groups, []);
      assert.equal(result.log.length, 1);
      assert.ok(!existsSync(join(root, 'proof', 'executor', 'attempt-1')));
    });
  }

  const launches = {
    'no JSON': [{ stdout: 'oops' }, 'EXECUTOR_RESULT_INVALID'],
    'no result object': [{ stdout: '{"type":"other"}' }, 'EXECUTOR_RESULT_INVALID'],
    'no output at all': [{ stdout: '' }, 'EXECUTOR_RESULT_INVALID'],
    'an error flag': [launchOf(FIXED, { is_error: true }), 'EXECUTOR_FAILED'],
    'no error flag': [launchOf(FIXED, { is_error: undefined }), 'EXECUTOR_FAILED'],
    'another subtype': [launchOf(FIXED, { subtype: 'error_during_execution' }), 'EXECUTOR_FAILED'],
    'a failing exit code': [launchOf(FIXED, {}, { exitCode: 1 }), 'EXECUTOR_FAILED'],
    'no cost': [launchOf(FIXED, { total_cost_usd: undefined }), 'COST_UNKNOWN'],
    'a zero cost': [launchOf(FIXED, { total_cost_usd: 0 }), 'COST_UNKNOWN'],
    'a cost as text': [launchOf(FIXED, { total_cost_usd: '0.1' }), 'COST_UNKNOWN'],
    'a cost above the cap': [launchOf(FIXED, { total_cost_usd: 0.51 }), 'BUDGET_EXCEEDED'],
    'the CLI budget stop': [launchOf(FIXED, { subtype: 'error_max_budget_usd' }), 'BUDGET_EXCEEDED']
  };
  for (const [name, [entry, reason]] of Object.entries(launches)) {
    test(`a CLI that answers with ${name}: ${reason}, not checked, not retried`, async () => {
      const root = await copyFactory('ready');
      const first = await series(root, [entry, launchOf(FIXED)]);
      assert.equal(first.log.length, 1);
      assert.equal(first.attempts[0].verdict, 'NOT_EARNED');
      assert.equal(first.attempts[0].reason, reason);
      assert.equal(first.attempts[0].stages[0].status, 'failed');
      // A success without a cost keeps the candidate that was paid for, still unchecked.
      assert.equal(first.attempts[0].candidateDir, reason === 'COST_UNKNOWN' ? 'proof/executor/attempt-1' : null);
      assert.equal(reasonOf(first), reason);
      const again = await series(root, [launchOf(FIXED)]);
      assert.equal(reasonOf(again), reason);
      assert.equal(again.log.length, 0);
    });
  }

  test('a new approval lifts the last stop and keeps the count', async () => {
    const root = await copyFactory('ready');
    await series(root, [{ stdout: 'oops' }]);
    await new Promise(done => setTimeout(done, 5));
    await renew(root);
    const { attempts } = await series(root, [launchOf(FIXED)]);
    assert.deepEqual(attempts.map(a => [a.attempt, a.verdict]), [[2, 'ACCEPTED']]);
  });

  test('a CLI that runs past its time: EXECUTOR_TIMEOUT, one launch, counted', async () => {
    const root = await copyFactory('bare');
    changeJson(join(root, 'pack', 'policy.json'), p => { p.executor.timeoutMs = 1500; });
    await renew(root);
    const started = Date.now();
    const result = await series(root, [launchOf(FIXED, {}, { sleepMs: 60000 }), launchOf(FIXED)]);
    assert.ok(Date.now() - started < 30000);
    assert.equal(result.attempts[0].reason, 'EXECUTOR_TIMEOUT');
    assert.equal(result.attempts[0].executor.exit, 'timeout');
    assert.equal(result.attempts[0].executor.costUsd, null);
    assert.equal(result.log.length, 1);
    assert.deepEqual(ledger(root), ['attempt-1.json']);
  });

  const unavailable = {
    'is not logged in': { loggedIn: false },
    'is too old': { version: '2.1.256' },
    'prints no version': { version: 'unknown' }
  };
  for (const [name, options] of Object.entries(unavailable)) {
    test(`a CLI that ${name}: EXECUTOR_UNAVAILABLE, no attempt counted`, async () => {
      const root = await copyFactory('ready');
      const result = await series(root, [launchOf(FIXED)], options);
      assert.equal(reasonOf(result), 'EXECUTOR_UNAVAILABLE');
      assert.equal(result.log.length, 0);
      assert.deepEqual(ledger(root), []);
    });
  }

  test('a program that does not exist: EXECUTOR_UNAVAILABLE, no attempt counted', async () => {
    const root = await copyFactory('ready');
    const { runSeries } = await import('../lib/executor.mjs');
    const result = await runSeries({ root, command: [join(tempDir(), 'no-such-program')], contained: null });
    assert.equal(reasonOf(result), 'EXECUTOR_UNAVAILABLE');
    assert.deepEqual(ledger(root), []);
  });

  test('STOP: STOPPED, no launch', async () => {
    const root = await copyFactory('ready');
    put(join(root, 'STOP'), '');
    const result = await series(root, [launchOf(FIXED)]);
    assert.equal(reasonOf(result), 'STOPPED');
    assert.equal(result.log.length, 0);
    assert.deepEqual(ledger(root), []);
  });

  test('an unfinished attempt has an unknown cost: COST_UNKNOWN', async () => {
    const root = await copyFactory('ready');
    putJson(attemptFile(root), { state: 'STARTED', schema: 1, attempt: 1, startedAt: new Date().toISOString() });
    const result = await series(root, [launchOf(FIXED)]);
    assert.equal(reasonOf(result), 'COST_UNKNOWN');
    assert.equal(result.log.length, 0);
  });

  const records = {
    'a gap in the ledger': root => putJson(attemptFile(root, 2), { state: 'FINISHED' }),
    'a record that is not JSON': root => put(attemptFile(root), '{'),
    'a record without a state': root => putJson(attemptFile(root), {}),
    'an odd record number': root => putJson(join(root, 'proof', 'executor', 'attempt-01.json'), { state: 'FINISHED' })
  };
  for (const [name, fault] of Object.entries(records)) {
    test(`${name}: RECORD_INVALID, no launch`, async () => {
      const root = await copyFactory('ready');
      fault(root);
      const result = await series(root, [launchOf(FIXED)]);
      assert.equal(reasonOf(result), 'RECORD_INVALID');
      assert.equal(result.log.length, 0);
    });
  }

  const tampered = {
    'the kept candidate changed': root => put(join(root, 'proof', 'executor', 'attempt-1', 'booking.mjs'), FIXED),
    'the kept candidate is gone': root => rmSync(join(root, 'proof', 'executor', 'attempt-1'), { recursive: true }),
    'the record names another folder': root => changeJson(attemptFile(root), r => { r.candidateDir = 'pack/versions/fixed'; })
  };
  for (const [name, fault] of Object.entries(tampered)) {
    test(`before a retry, ${name}: RECORD_INVALID, no launch`, async () => {
      const root = await copyFactory('ready');
      // The stand-in has one answer only, so attempt 2 fails; its record is removed to leave attempt 1 last.
      const cli = standIn(root, { launches: [launchOf(DEFECTIVE)] });
      const { runSeries } = await import('../lib/executor.mjs');
      await runSeries({ root, command: cli.command, contained: null });
      assert.deepEqual(ledger(root), ['attempt-1.json', 'attempt-2.json']);
      rmSync(join(root, 'proof', 'executor', 'attempt-2.json'));
      rmSync(join(root, 'proof', 'executor', 'attempt-2'), { recursive: true, force: true });
      fault(root);
      const result = await series(root, [launchOf(FIXED)]);
      assert.equal(reasonOf(result), 'RECORD_INVALID');
      assert.equal(result.log.length, 0);
    });
  }
});

// Three rejected attempts, all the policy allows, with a ledger of their own as the factory wrote it.
async function allAttempts() {
  const root = await copyFactory('ready');
  await series(root, [launchOf(DEFECTIVE), launchOf(otherDefective), launchOf(thirdDefective)]);
  assert.deepEqual(ledger(root), ['attempt-1.json', 'attempt-2.json', 'attempt-3.json']);
  return root;
}

describe('the ledger folder as a whole', () => {
  const at = (root, name) => join(root, 'proof', 'executor', name);
  const faults = {
    'the newest record deleted': root => rmSync(attemptFile(root, 3)),
    'the newest record renamed': root => renameSync(attemptFile(root, 3), at(root, 'attempt-3.json.bak')),
    'the newest record renamed to another name': root => renameSync(attemptFile(root, 3), at(root, 'old-3.json')),
    'every record deleted, the folders kept': root => { for (const number of [1, 2, 3]) rmSync(attemptFile(root, number)); },
    'a folder without a record': root => mkdirSync(at(root, 'attempt-4')),
    'a stray file': root => put(at(root, 'notes.txt'), 'x'),
    'a file in the place of a candidate folder': root => { rmSync(at(root, 'attempt-3'), { recursive: true }); put(at(root, 'attempt-3'), 'x'); }
  };
  for (const [name, fault] of Object.entries(faults)) {
    test(`${name}: RECORD_INVALID before a launch and in price`, async () => {
      const root = await allAttempts();
      fault(root);
      const result = await series(root, [launchOf(FIXED)]);
      assert.equal(reasonOf(result), 'RECORD_INVALID', result.refusal?.detail);
      assert.equal(result.log.length, 0);
      assert.throws(() => price(root), { reason: 'RECORD_INVALID' });
    });
  }

  test('the untouched ledger of three attempts is readable', async () => {
    const root = await allAttempts();
    assert.equal(price(root).calls, 0);
    assert.equal(reasonOf(await series(root, [launchOf(FIXED)])), 'ATTEMPTS_EXHAUSTED');
  });
});

describe('rules changed during a series', () => {
  // The stand-in itself writes a changed pack and the approval of it while the attempt runs.
  async function approvedDuringTheRun(code) {
    const root = await copyFactory('ready');
    const other = await copyFactory('bare');
    put(join(other, 'pack', 'note.txt'), 'x');
    await approve(other);
    const files = {
      'booking.mjs': code,
      [join(root, 'pack', 'note.txt')]: 'x',
      [join(root, 'permits', 'approval.json')]: read(join(other, 'permits', 'approval.json'))
    };
    return series(root, [{ files, stdout: cliResult() }, launchOf(FIXED)]);
  }

  test('the next iteration refuses APPROVAL_STALE: one launch', async () => {
    const result = await approvedDuringTheRun(DEFECTIVE);
    assert.equal(reasonOf(result), 'APPROVAL_STALE', result.refusal?.detail);
    assert.equal(result.log.length, 1);
    assert.equal(result.attempts.length, 1);
  });

  test('a candidate accepted under other rules than the series began with is NOT_EARNED', async () => {
    const result = await approvedDuringTheRun(FIXED);
    assert.equal(result.attempts[0].verdict, 'NOT_EARNED');
    assert.equal(result.attempts[0].reason, 'APPROVAL_STALE');
    assert.equal(result.log.length, 1);
  });
});

describe('what an attempt keeps', () => {
  const kept = (root, record) => join(root, 'runs', 'launch', record.runId ?? '', 'booking.mjs');

  test('a paid candidate survives a stop that appears during the launch', async () => {
    const root = await copyFactory('ready');
    const result = await series(root, [{ files: { 'booking.mjs': FIXED, [join(root, 'STOP')]: '' }, stdout: cliResult() }]);
    const [record] = result.attempts;
    assert.equal(record.reason, 'STOPPED');
    assert.equal(record.executor.costUsd, 0.1);
    assert.equal(read(kept(root, record)), FIXED);
    assert.ok(!existsSync(join(root, 'proof', 'executor', 'attempt-1')));
  });

  test('unsafe content is not kept in runs/launch either', async () => {
    const root = await copyFactory('ready');
    const { attempts } = await series(root, [launchOf(`${FIXED}// \u202e\n`), launchOf(FIXED)]);
    assert.deepEqual(attempts.map(a => a.reason), ['UNSAFE_CONTENT', null]);
    // One folder only, and it is the second attempt's candidate.
    const ids = readdirSync(join(root, 'runs', 'launch'));
    assert.equal(ids.length, 1);
    assert.equal(read(join(root, 'runs', 'launch', ids[0], 'booking.mjs')), FIXED);
  });

  test('the answer of a failed CLI run is its own message and is not recorded', async () => {
    const root = await copyFactory('ready');
    await series(root, [launchOf(FIXED, { is_error: true, result: 'account detail of the CLI' })]);
    assert.equal(json(attemptFile(root)).executor.claim, '');
    assert.ok(!read(attemptFile(root)).includes('account detail'));
    for (const more of [{ is_error: true }, { subtype: 'error_during_execution' }, { is_error: undefined }]) {
      const result = readResult({ stdout: cliResult(more), status: 0, timedOut: false }, { maxUsdPerAttempt: 0.5 });
      assert.equal(result.claim, '');
      assert.equal(result.answer, 'done, all tests pass');
    }
  });

  test('a workspace that cannot be removed is a warning, and the cost stays known',
    { skip: process.getuid?.() === 0 || process.platform === 'win32' }, async t => {
      const root = await copyFactory('bare');
      const seen = join(root, 'seen.txt');
      replaceOnce(join(root, 'lib', 'stand-in-cli.mjs'), '  const entry = plan.launches?.[number];',
        `  mkdirSync('locked'); writeFileSync('locked/x', ''); chmodSync('locked', 0o500);
  writeFileSync(${JSON.stringify(seen)}, process.cwd());
  const entry = plan.launches?.[number];`);
      replaceOnce(join(root, 'lib', 'stand-in-cli.mjs'), 'import { appendFileSync,', 'import { appendFileSync, chmodSync,');
      await renew(root);
      const warned = t.mock.method(console, 'warn', () => {});
      try {
        const result = await series(root, [launchOf(FIXED)]);
        const record = json(attemptFile(root));
        assert.equal(record.state, 'FINISHED');
        assert.equal(record.executor.costUsd, 0.1);
        assert.equal(result.attempts.length, 1);
        assert.equal(warned.mock.callCount(), 1);
        assert.doesNotMatch(String(warned.mock.calls[0].arguments[0]), /factory-/);
      } finally {
        const workspace = read(seen);
        chmodSync(join(workspace, 'locked'), 0o700);
        rmSync(workspace, { recursive: true, force: true });
      }
    });
});

describe('the role gate on the shipped policy', () => {
  async function refusedBeforeLaunch(change) {
    const root = await copyFactory('bare');
    change(root);
    await renew(root);
    // The copy's own modules, so that an altered launcher is the one that runs.
    const executor = await import(pathToFileURL(join(root, 'lib', 'executor.mjs')).href);
    const cli = standIn(root, { launches: [launchOf(FIXED)] });
    const result = { ...await executor.runSeries({ root, command: cli.command }), log: cli.log() };
    assert.equal(reasonOf(result), 'ROLE_TOO_POWERFUL', result.refusal?.detail);
    assert.equal(result.log.length, 0);
    assert.deepEqual(ledger(root), []);
  }

  for (const tool of ['Bash', 'WebFetch', 'WebSearch', 'Task', 'Glob', 'mcp__server__tool', 'default']) {
    test(`with ${tool} added to the tools and nothing else changed: ROLE_TOO_POWERFUL`, async () => {
      await refusedBeforeLaunch(root => changeJson(join(root, 'pack', 'policy.json'), p => { p.executor.tools.push(tool); }));
    });
  }

  // The launcher of a copy is altered: the gate reads the arguments that would really be passed.
  const launchers = {
    'without --tools': ["'--tools', tools.join(','),", ''],
    'without --strict-mcp-config': ["'--strict-mcp-config',", ''],
    'with an MCP configuration': ["'--strict-mcp-config',", "'--strict-mcp-config', '--mcp-config', 'servers.json',"],
    'with a shell beside the policy tools': ["'--tools', tools.join(','),", "'--tools', [...tools, 'Bash'].join(' '),"],
    'with a write rule without a path': ["'--allowed-tools', allowedTools.join(','),", "'--allowed-tools', 'Edit',"],
    'with user settings': ["'--setting-sources', '',", "'--setting-sources', 'user',"],
    'with hooks in a second --settings': ["'--strict-mcp-config',", `'--strict-mcp-config', '--settings', '{"hooks":{}}',`],
    'with another permission mode': ["'--permission-mode', 'dontAsk',", "'--permission-mode', 'bypassPermissions',"],
    'with an unknown option of one dash': ["'--no-session-persistence'", "'--no-session-persistence', '-d'"],
    'without disableAllHooks': [', disableAllHooks: true }),', ' }),'],
    'with hooks left on': [', disableAllHooks: true }),', ', disableAllHooks: false }),'],
    'with one more settings field': [', disableAllHooks: true }),', ', disableAllHooks: true, env: {} }),'],
    'without the denial of MCP tools': ["'--disallowed-tools', 'mcp__*',", ''],
    'with the denial of MCP tools twice': ["'--disallowed-tools', 'mcp__*',", "'--disallowed-tools', 'mcp__*', '--disallowed-tools', 'mcp__*',"],
    'with a narrower denial of MCP tools': ["'--disallowed-tools', 'mcp__*',", "'--disallowed-tools', 'mcp__server__*',"],
    'with a second value after the denial of MCP tools': ["'--disallowed-tools', 'mcp__*',", "'--disallowed-tools', 'mcp__*', 'Bash',"]
  };
  for (const [name, [find, value]] of Object.entries(launchers)) {
    test(`a launcher ${name}: ROLE_TOO_POWERFUL`, async () => {
      await refusedBeforeLaunch(root => replaceOnce(join(root, 'lib', 'executor.mjs'), find, value));
    });
  }

  test('the policy has no privateData label any more', async () => {
    const root = await copyFactory();
    assert.deepEqual((await loadControl(root)).policy.roles, { executor: { untrustedInput: true }, reviewer: { untrustedInput: true } });
    changeJson(join(root, 'pack', 'policy.json'), p => { p.roles.executor.privateData = false; });
    await assert.rejects(approve(root), { reason: 'CONTROL_PACKAGE_INVALID' });
  });
});

const SETTINGS = ARGS[ARGS.indexOf('--settings') + 1];

// The gate on lists of arguments: each differs from the shipped list in one way.
const without = option => args => args.filter((arg, i) => arg !== option && args[i - 1] !== option);
const valued = (option, value) => args => args.map((arg, i) => args[i - 1] === option ? value : arg);
const added = (...more) => args => [...args, ...more];
// An argument that follows the value of an option.
const after = (option, extra) => args => args.toSpliced(args.indexOf(option) + 2, 0, extra);

describe('the role gate reads every argument', () => {
  const refusedArgs = {
    'the tool list': {
      'a shell added': valued('--tools', 'Read,Edit,Write,Bash'), 'a space instead of commas': valued('--tools', 'Read Bash'),
      'only a comma': valued('--tools', ','), 'a trailing comma': valued('--tools', 'Read,'), empty: valued('--tools', ''),
      default: valued('--tools', 'default'), missing: without('--tools'), repeated: added('--tools', 'Read,Edit,Write')
    },
    'the write rules': {
      'without a path': valued('--allowed-tools', 'Edit'), 'another path': valued('--allowed-tools', 'Edit(./pack/checker.mjs)'),
      'any path': valued('--allowed-tools', 'Edit(//**)'), 'another tool': valued('--allowed-tools', 'Write(./booking.mjs)'),
      'a shell beside the rule': valued('--allowed-tools', 'Edit(./booking.mjs),Bash'), empty: valued('--allowed-tools', ''),
      missing: without('--allowed-tools'), repeated: added('--allowed-tools', 'Edit(./booking.mjs)')
    },
    'the setting sources': {
      user: valued('--setting-sources', 'user'), 'project and local': valued('--setting-sources', 'project,local'),
      missing: without('--setting-sources'), repeated: added('--setting-sources', '')
    },
    'the denied MCP tools': {
      missing: without('--disallowed-tools'), repeated: added('--disallowed-tools', 'mcp__*'),
      'one server only': valued('--disallowed-tools', 'mcp__server__*'), 'another tool': valued('--disallowed-tools', 'Bash'),
      empty: valued('--disallowed-tools', ''), 'a second value in the list': valued('--disallowed-tools', 'mcp__*,Bash'),
      'a second argument': after('--disallowed-tools', 'Bash')
    },
    'the settings': {
      'with hooks': valued('--settings', SETTINGS.replace(/}$/, ',"hooks":{}}')),
      'with an environment': valued('--settings', SETTINGS.replace(/}$/, ',"env":{}}')),
      'with an allow rule': valued('--settings', SETTINGS.replace('true}', 'true,"allow":["Bash"]}')),
      'without disableAllHooks': valued('--settings', '{"permissions":{"blockReadsOutsideWorkingDirectories":true}}'),
      'with hooks left on': valued('--settings', SETTINGS.replace('"disableAllHooks":true', '"disableAllHooks":false')),
      'without the read block': valued('--settings', '{"disableAllHooks":true}'), missing: without('--settings'),
      repeated: added('--settings', SETTINGS)
    },
    'the permission mode': {
      bypassPermissions: valued('--permission-mode', 'bypassPermissions'), acceptEdits: valued('--permission-mode', 'acceptEdits'),
      missing: without('--permission-mode'), repeated: added('--permission-mode', 'dontAsk')
    },
    'another option': {
      '--add-dir': added('--add-dir', '..'), '--dangerously-skip-permissions': added('--dangerously-skip-permissions'),
      '--tools=Bash': added('--tools=Bash'), '--allowedTools': added('--allowedTools', 'Bash'), '-d': added('-d'), '-c': added('-c'),
      '--mcp-config': added('--mcp-config', 'x.json'), 'no --strict-mcp-config': args => args.filter(arg => arg !== '--strict-mcp-config')
    },
    // The CLI takes several values after --tools and --allowed-tools.
    'a second value': {
      'a shell after the tool list': after('--tools', 'Bash'), 'a tool after the write rules': after('--allowed-tools', 'Bash')
    }
  };

  async function gate() {
    const root = await copyFactory('ready');
    const control = await loadControl(root);
    return { control, run: args => () => runGates('rehearsal', { root, control, role: 'executor', args }) };
  }

  test('the shipped arguments pass', async () => {
    const { control, run } = await gate();
    assert.deepEqual(buildArgs(control.policy), ARGS);
    assert.doesNotThrow(run(buildArgs(control.policy)));
  });

  for (const [option, cases] of Object.entries(refusedArgs)) {
    for (const [name, change] of Object.entries(cases)) {
      test(`${option}, ${name}: ROLE_TOO_POWERFUL`, async () => {
        const { run } = await gate();
        const args = change(ARGS);
        assert.notDeepEqual(args, ARGS);
        assert.throws(run(args), { reason: 'ROLE_TOO_POWERFUL' });
      });
    }
  }
});

describe('gates before a launch', () => {
  async function refused(root, reason) {
    const result = await series(root, [launchOf(FIXED)]);
    assert.equal(reasonOf(result), reason, result.refusal?.detail);
    assert.equal(result.log.length, 0);
    assert.deepEqual(ledger(root), []);
  }
  const factoryFile = root => join(root, 'permits', 'factory-approval.json');

  test('no control approval: APPROVAL_MISSING', async () => refused(await copyFactory('bare'), 'APPROVAL_MISSING'));

  test('no factory approval: CONFIG_REVIEW_MISSING', async () => {
    const root = await copyFactory('ready');
    rmSync(factoryFile(root));
    await refused(root, 'CONFIG_REVIEW_MISSING');
  });

  const invalid = {
    'not JSON': root => put(factoryFile(root), '{'),
    'an extra field': root => changeJson(factoryFile(root), a => { a.x = 1; }),
    'a control approval in its place': root => put(factoryFile(root), read(join(root, 'permits', 'approval.json')))
  };
  for (const [name, fault] of Object.entries(invalid)) {
    test(`a factory approval that is ${name}: CONFIG_REVIEW_INVALID`, async () => {
      const root = await copyFactory('ready');
      fault(root);
      await refused(root, 'CONFIG_REVIEW_INVALID');
    });
  }

  for (const path of ['factory.mjs', 'lib/executor.mjs', 'lib/gates.mjs', 'lib/stand-in-cli.mjs', 'lib/new.mjs']) {
    test(`${path} changed after the factory approval: CONFIG_REVIEW_STALE`, async () => {
      const root = await copyFactory('ready');
      const before = factoryDigest(root);
      put(join(root, path), `${existsSync(join(root, path)) ? read(join(root, path)) : ''}\n`);
      assert.notEqual(factoryDigest(root), before);
      await refused(root, 'CONFIG_REVIEW_STALE');
    });
  }

  test('no qualification, an unreadable one or one of other rules: QUALIFICATION_STALE', async () => {
    const record = root => join(root, 'proof', 'qualification.json');
    for (const fault of [
      root => rmSync(record(root)),
      root => put(record(root), '{'),
      root => changeJson(record(root), r => { r.controlDigest = '0'.repeat(64); }),
      root => changeJson(record(root), r => { r.factoryDigest = '0'.repeat(64); })
    ]) {
      const root = await copyFactory('ready');
      fault(root);
      await refused(root, 'QUALIFICATION_STALE');
    }
  });

  test('a qualification that did not pass: QUALIFICATION_FAILED', async () => {
    const root = await copyFactory('ready');
    changeJson(join(root, 'proof', 'qualification.json'), r => { r.passed = 'yes'; });
    await refused(root, 'QUALIFICATION_FAILED');
  });

  test('a role with untrusted input and a web tool: ROLE_TOO_POWERFUL', async () => {
    const root = await copyFactory('bare');
    changeJson(join(root, 'pack', 'policy.json'), p => { p.executor.tools.push('WebFetch'); });
    await renew(root);
    await refused(root, 'ROLE_TOO_POWERFUL');
    const cli = standIn(root, { loggedIn: false });
    assert.equal((await rehearse({ root, command: cli.command })).reason, 'ROLE_TOO_POWERFUL');
    assert.equal(cli.log().length, 0);
  });

  test('the role check reads the arguments: MCP or no --tools counts as network', async () => {
    const root = await copyFactory('ready');
    const control = await loadControl(root);
    const gate = args => () => runGates('rehearsal', { root, control, role: 'executor', args });
    assert.doesNotThrow(gate(ARGS));
    for (const args of [
      ARGS.filter(arg => arg !== '--strict-mcp-config'),
      [...ARGS, '--mcp-config', 'x.json'],
      ARGS.filter((arg, i) => arg !== '--tools' && ARGS[i - 1] !== '--tools'),
      ARGS.map(arg => arg === 'Read,Edit,Write' ? 'Read,Bash' : arg)
    ]) assert.throws(gate(args), { reason: 'ROLE_TOO_POWERFUL' });
    // The label cannot switch the check off: a policy that says false is not a valid pack.
    changeJson(join(root, 'pack', 'policy.json'), p => { p.roles.executor.untrustedInput = false; });
    await assert.rejects(approve(root), { reason: 'CONTROL_PACKAGE_INVALID' });
  });

  test('files and prompt above the limit: CONTEXT_TOO_LARGE', async () => {
    const root = await copyFactory('bare');
    changeJson(join(root, 'pack', 'policy.json'), p => { p.context.maxBytes = 1000; });
    await renew(root);
    await refused(root, 'CONTEXT_TOO_LARGE');
  });

  test('an unlisted or a missing context file: CONTEXT_FILE_UNLISTED', async () => {
    for (const fault of [
      root => put(join(root, 'pack', 'target', 'extra.md'), 'x'),
      root => changeJson(join(root, 'pack', 'policy.json'), p => { p.context.files.pop(); }),
      root => changeJson(join(root, 'pack', 'policy.json'), p => { p.context.files.push('gone.md'); })
    ]) {
      const root = await copyFactory('bare');
      fault(root);
      await renew(root);
      await refused(root, 'CONTEXT_FILE_UNLISTED');
    }
  });
});

describe('readResult and startRefusal', () => {
  const limits = { maxUsdPerAttempt: 0.5, maxAttempts: 2 };
  const raw = (more, rest = {}) => ({ stdout: cliResult(more), status: 0, timedOut: false, ...rest });

  test('the first matching reason wins', () => {
    const table = [
      [raw({}), null],
      [raw({ total_cost_usd: 0.5 }), null],
      [raw({}, { timedOut: true }), 'EXECUTOR_TIMEOUT'],
      [raw({}, { stdout: 'null' }), 'EXECUTOR_RESULT_INVALID'],
      [raw({ subtype: 'error_max_budget_usd', is_error: true }, { status: 1 }), 'BUDGET_EXCEEDED'],
      [raw({ is_error: true, total_cost_usd: undefined }), 'EXECUTOR_FAILED'],
      [raw({ total_cost_usd: -1 }), 'COST_UNKNOWN'],
      [raw({ total_cost_usd: 0.500001 }), 'BUDGET_EXCEEDED']
    ];
    for (const [input, reason] of table) assert.equal(readResult(input, limits).reason, reason, input.stdout);
  });

  test('an unknown cost is null, never 0, and the claim is cleaned and short', () => {
    assert.equal(readResult(raw({ total_cost_usd: 0 }), limits).costUsd, null);
    const { claim, permissionDenials } = readResult(raw({
      result: `${['', 'srv', 'x', 'y'].join('/')} ${'a'.repeat(900)}`, permission_denials: [{ tool_name: 'Bash', tool_input: {} }]
    }), limits);
    assert.ok(claim.startsWith('<path> ') && claim.length === 500);
    assert.deepEqual(permissionDenials, ['Bash']);
  });

  test('startRefusal: the last stop holds under one approval, the count under all', () => {
    const approval = { approvedAt: '2026-01-02T00:00:00.000Z' };
    const record = (more = {}) => ({ state: 'FINISHED', startedAt: '2026-01-03T00:00:00.000Z', verdict: 'REJECTED', reason: 'COUNTEREXAMPLE', ...more });
    const old = { startedAt: '2026-01-01T00:00:00.000Z' };
    const of = records => startRefusal(records, limits, approval)?.reason ?? null;
    assert.equal(of([]), null);
    assert.equal(of([record()]), null);
    assert.equal(of([record({ state: 'STARTED' })]), 'COST_UNKNOWN');
    assert.equal(of([record({ verdict: 'ACCEPTED', reason: null })]), 'ALREADY_ACCEPTED');
    assert.equal(of([record({ reason: 'ACCESS_DENIED' })]), 'ACCESS_DENIED');
    assert.equal(of([record({ reason: 'ACCESS_DENIED', ...old })]), null);
    assert.equal(of([record({ state: 'STARTED', ...old })]), null);
    assert.equal(of([record(old), record(old)]), 'ATTEMPTS_EXHAUSTED');
  });

  test('the launcher kills a program at its time limit', () => {
    const run = launch({ command: [process.execPath, '-e', 'setTimeout(() => {}, 20000)'], args: [], env: {}, timeoutMs: 300 });
    assert.equal(run.timedOut, true);
  });
});

describe('rehearsal through the stand-in', () => {
  const NO_LOGIN = 'Not logged in · Please run /login';
  const failure = { stdout: cliResult({ is_error: true, total_cost_usd: 0, result: NO_LOGIN }), exitCode: 1 };

  test('passes on the login failure, with an empty configuration folder', async () => {
    const root = await copyFactory('ready');
    replaceOnce(join(root, 'lib', 'stand-in-cli.mjs'), "env: Object.keys(process.env).sort(),",
      "env: Object.keys(process.env).sort(), config: process.env.CLAUDE_CONFIG_DIR, held: readdirSync(process.env.CLAUDE_CONFIG_DIR),");
    replaceOnce(join(root, 'lib', 'stand-in-cli.mjs'), 'mkdirSync, readFileSync,', 'mkdirSync, readdirSync, readFileSync,');
    await approve(root, 'factory');
    const cli = standIn(root, { loggedIn: false, launches: [failure] });
    const result = await rehearse({ root, command: cli.command });
    assert.equal(result.ok, true, result.detail);
    assert.equal(result.reason, 'EXECUTOR_FAILED');
    const [launched] = cli.log();
    assert.deepEqual(launched.args, ARGS);
    assert.equal(launched.prompt, 'Reply with OK.\n');
    assert.deepEqual(launched.held, []);
    assert.ok(!existsSync(launched.config));
    assert.deepEqual(ledger(root), []);
  });

  test('refuses to launch when a login is visible', async () => {
    const root = await copyFactory('ready');
    const cli = standIn(root, { loggedIn: true, launches: [failure] });
    const result = await rehearse({ root, command: cli.command });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'EXECUTOR_UNAVAILABLE');
    assert.equal(cli.log().length, 0);
  });

  test('a login failure that reports a cost is not a passed rehearsal', async () => {
    const root = await copyFactory('ready');
    const charged = { stdout: cliResult({ is_error: true, total_cost_usd: 0.02, result: 'charged anyway' }), exitCode: 1 };
    const result = await rehearse({ root, command: standIn(root, { loggedIn: false, launches: [charged] }).command });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'EXECUTOR_FAILED');
    assert.equal(result.costUsd, 0.02);
    assert.equal(result.answer, 'charged anyway');
    const free = await rehearse({ root, command: standIn(root, { loggedIn: false, launches: [failure] }).command });
    assert.equal(free.costUsd, null);
    assert.equal(free.answer, NO_LOGIN);
  });

  test('a success or an unreadable answer is not a passed rehearsal', async () => {
    const root = await copyFactory('ready');
    for (const [entry, reason] of [[launchOf(null), null], [{ stdout: 'x' }, 'EXECUTOR_RESULT_INVALID']]) {
      const result = await rehearse({ root, command: standIn(root, { loggedIn: false, launches: [entry] }).command });
      assert.equal(result.ok, false);
      assert.equal(result.reason, reason);
    }
  });
});

// The command itself, in a copy. PATH holds one folder with a `claude` that runs the stand-in, so no
// installed CLI can be found.
describe('the rehearsal command', { skip: process.platform === 'win32' }, () => {
  const NO_LOGIN = 'Not logged in · Please run /login';
  const failed = (result, more = {}) => ({ stdout: cliResult({ is_error: true, total_cost_usd: 0, result, ...more }), exitCode: 1 });
  const proof = root => readdirSync(join(root, 'proof'), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile()).map(entry => [entry.name, read(join(entry.parentPath, entry.name))]);

  async function command(entry) {
    const root = await copyFactory('ready');
    const stand = standIn(root, { loggedIn: false, launches: [entry, entry] });
    const bin = tempDir('factory-bin-');
    const quoted = stand.command.map(part => `'${part}'`).join(' ');
    put(join(bin, 'claude'), `#!/bin/sh\nexec ${quoted} "$@"\n`);
    chmodSync(join(bin, 'claude'), 0o755);
    const env = { ...process.env, PATH: bin };
    delete env.NODE_TEST_CONTEXT;
    const before = proof(root);
    const result = cli(root, ['execute', '--rehearsal'], { env, timeout: 30000 });
    assert.equal(stand.log().length, 2, result.out);
    assert.deepEqual(proof(root), before);
    assert.equal(result.err, '');
    return result;
  }

  // The same lines for the executor and then for the reviewer, each named on its first line.
  const both = ([first, ...rest]) => ['executor', 'reviewer'].map(role => `${[`${first}  (${role})`, ...rest].join('\n')}\n`).join('');

  test('the missing login with no cost: REHEARSAL OK, exit code 0', async () => {
    const { code, out } = await command(failed(NO_LOGIN));
    assert.equal(out, both(['REHEARSAL OK  EXECUTOR_FAILED', `  CLI answered  ${NO_LOGIN}`]));
    assert.equal(code, 0);
  });

  const cases = {
    'an unknown option': [failed("error: unknown option '--disallowed-tools'"),
      'EXECUTOR_FAILED', "error: unknown option '--disallowed-tools'"],
    'an invalid rule': [failed('Invalid permission rule "mcp__*" was skipped'),
      'EXECUTOR_FAILED', 'Invalid permission rule "mcp__*" was skipped'],
    'the login text inside another message': [failed(`Error: ${NO_LOGIN}`), 'EXECUTOR_FAILED', `Error: ${NO_LOGIN}`],
    'a message with a local path and a hidden character': [failed(`cannot read ${join(homedir(), 'settings')}\u202e`),
      'EXECUTOR_FAILED', 'cannot read <path>/settings '],
    'an empty answer': [failed(''), 'EXECUTOR_FAILED', ''],
    'a crash with unreadable output': [{ stdout: 'Segmentation fault', exitCode: 134 }, 'EXECUTOR_RESULT_INVALID', ''],
    'a crash with no output': [{ exitCode: 1 }, 'EXECUTOR_RESULT_INVALID', ''],
    'the login text with a success and no cost': [{ stdout: cliResult({ total_cost_usd: 0, result: NO_LOGIN }) },
      'COST_UNKNOWN', NO_LOGIN],
    'a success': [{ stdout: cliResult({ result: 'OK' }) }, 'the CLI reported success', 'OK', 0.1],
    'the login text with a reported cost': [failed(NO_LOGIN, { total_cost_usd: 0.02 }), 'EXECUTOR_FAILED', NO_LOGIN, 0.02]
  };
  for (const [name, [entry, reason, answer, cost]] of Object.entries(cases)) {
    test(`${name}: REHEARSAL FAILED, exit code 1`, async () => {
      const { code, out } = await command(entry);
      const lines = [`REHEARSAL FAILED  ${reason}`];
      if (answer) lines.push(`  CLI answered  ${answer}`);
      if (cost) lines.push(`  A COST WAS REPORTED  ${cost} USD, and no ledger holds it`);
      assert.equal(out, both(lines));
      assert.equal(code, 1);
    });
  }
});

describe('a success that reports no cost', () => {
  const costs = { 'no cost field': undefined, 'a zero cost': 0, 'a cost as text': '0.1' };
  const inside = (root, folder) => existsSync(join(root, folder))
    ? readdirSync(join(root, folder), { recursive: true }).sort() : [];
  const unpriced = (files, cost = 0) => ({ files, stdout: cliResult({ total_cost_usd: cost }) });

  for (const [name, cost] of Object.entries(costs)) {
    test(`${name}: the candidate is kept and named, nothing is checked, the series stops`, async () => {
      const root = await copyFactory('ready');
      const runs = inside(root, 'runs');
      const first = await series(root, [{ files: { 'booking.mjs': FIXED }, stdout: cliResult({ total_cost_usd: cost }) }, launchOf(FIXED)]);
      assert.equal(first.log.length, 1);
      const record = json(attemptFile(root));
      assert.deepEqual([record.state, record.verdict, record.reason, record.release],
        ['FINISHED', 'NOT_EARNED', 'COST_UNKNOWN', 'NOT_ALLOWED']);
      assert.equal(record.detail, '');
      assert.equal(record.executor.costUsd, null);
      assert.equal(record.candidateDir, 'proof/executor/attempt-1');
      assert.equal(read(join(root, record.candidateDir, 'booking.mjs')), FIXED);
      assert.deepEqual(inside(root, record.candidateDir), ['booking.mjs']);
      // No check ran: no group, no other stage, no report and no copy in the run folder.
      assert.deepEqual([record.groups, record.failedChecks, record.breaches], [[], [], []]);
      assert.deepEqual(record.stages.map(stage => [stage.stage, stage.status]), [['launch', 'failed']]);
      assert.deepEqual(inside(root, 'runs'), runs);

      // The kept bytes are those the record names, and they can be checked later.
      const later = cli(root, ['check', join(root, record.candidateDir)]);
      assert.equal(later.code, 0, later.out);
      assert.match(later.out, new RegExp(`^ACCEPTED .*candidate ${record.candidateDigest.slice(0, 12)} `));
      assert.match(record.candidateDigest, /^[0-9a-f]{64}$/);

      assert.equal(readLedger(join(root, 'proof', 'executor'), 'attempt').length, 1);
      assert.equal(readAttempts(root).length, 1);
      const again = await series(root, [launchOf(FIXED)]);
      assert.equal(reasonOf(again), 'COST_UNKNOWN');
      assert.equal(again.log.length, 0);
    });
  }

  const refused = {
    'a file outside the editable paths': [{ 'booking.mjs': FIXED, 'other.mjs': '' }, 'OUT_OF_SCOPE_CHANGE'],
    'a changed sealed file': [{ 'booking.mjs': FIXED, 'task.md': 'x' }, 'OUT_OF_SCOPE_CHANGE'],
    'a hidden character': [{ 'booking.mjs': `${FIXED}// \u202e\n` }, 'UNSAFE_CONTENT']
  };
  for (const [name, [files, code]] of Object.entries(refused)) {
    test(`with ${name}: nothing is kept, the reason stays COST_UNKNOWN`, async () => {
      const root = await copyFactory('ready');
      const runs = inside(root, 'runs');
      const { attempts, log } = await series(root, [unpriced(files), launchOf(FIXED)]);
      assert.equal(log.length, 1);
      assert.equal(attempts[0].reason, 'COST_UNKNOWN');
      assert.equal(attempts[0].detail, `the candidate was not kept: ${code}`);
      assert.equal(attempts[0].candidateDir, null);
      assert.equal(attempts[0].candidateDigest, null);
      assert.deepEqual(inside(root, 'proof/executor'), ['attempt-1.json']);
      assert.deepEqual(inside(root, 'runs'), runs);
    });
  }

  for (const [name, files] of [['the starting file written again', { 'booking.mjs': STUB }], ['nothing written', {}]]) {
    test(`with ${name}: no folder, no detail`, async () => {
      const root = await copyFactory('ready');
      const { attempts } = await series(root, [unpriced(files)]);
      assert.deepEqual([attempts[0].reason, attempts[0].detail, attempts[0].candidateDir], ['COST_UNKNOWN', '', null]);
      assert.deepEqual(inside(root, 'proof/executor'), ['attempt-1.json']);
    });
  }

  const failures = {
    'an error result': [{ is_error: true, total_cost_usd: 0 }, {}, 'EXECUTOR_FAILED'],
    'an error subtype': [{ subtype: 'error_during_execution', total_cost_usd: undefined }, {}, 'EXECUTOR_FAILED'],
    'a failing exit code': [{ total_cost_usd: 0 }, { exitCode: 1 }, 'EXECUTOR_FAILED'],
    'unreadable output': [{}, { stdout: 'x' }, 'EXECUTOR_RESULT_INVALID']
  };
  for (const [name, [more, entry, reason]] of Object.entries(failures)) {
    test(`${name} without a cost keeps nothing`, async () => {
      const root = await copyFactory('ready');
      const runs = inside(root, 'runs');
      const { attempts } = await series(root, [launchOf(FIXED, more, entry)]);
      assert.deepEqual([attempts[0].reason, attempts[0].candidateDir], [reason, null]);
      assert.deepEqual(inside(root, 'proof/executor'), ['attempt-1.json']);
      assert.deepEqual(inside(root, 'runs'), runs);
    });
  }

  async function kept() {
    const root = await copyFactory('ready');
    await series(root, [unpriced({ 'booking.mjs': FIXED })]);
    assert.deepEqual(inside(root, 'proof/executor'), ['attempt-1', 'attempt-1.json', 'attempt-1/booking.mjs']);
    return root;
  }

  test('the folder without its record: RECORD_INVALID before a launch and in price', async () => {
    const root = await kept();
    rmSync(attemptFile(root));
    const result = await series(root, [launchOf(FIXED)]);
    assert.equal(reasonOf(result), 'RECORD_INVALID');
    assert.equal(result.log.length, 0);
    assert.throws(() => price(root), { reason: 'RECORD_INVALID' });
  });

  // The ledger check does not look for the folder a record names. The stop holds all the same.
  test('the record without its folder: still no launch', async () => {
    const root = await kept();
    rmSync(join(root, 'proof', 'executor', 'attempt-1'), { recursive: true });
    const result = await series(root, [launchOf(FIXED)]);
    assert.equal(reasonOf(result), 'COST_UNKNOWN');
    assert.equal(result.log.length, 0);
  });

  // The commands, in a copy, with a PATH that holds only a stand-in named `claude`: the record says
  // claude-code, so that price counts it. Nothing is paid and no installed CLI can be found.
  async function paidCommand(root) {
    const stand = standIn(root, { launches: [unpriced({ 'booking.mjs': FIXED })] });
    const bin = tempDir('factory-bin-');
    put(join(bin, 'claude'), `#!/bin/sh\nexec ${stand.command.map(part => `'${part}'`).join(' ')} "$@"\n`);
    chmodSync(join(bin, 'claude'), 0o755);
    const env = { ...process.env, PATH: bin };
    delete env.NODE_TEST_CONTEXT;
    return { stand, run: cli(root, ['execute', '--paid'], { env, timeout: 30000 }) };
  }

  // The shipped policy asks for a container, so without one the command pays for nothing.
  test('execute without Docker: ISOLATION_UNAVAILABLE, no launch and no attempt', { skip: process.platform === 'win32' }, async () => {
    const root = await copyFactory('ready');
    const { stand, run } = await paidCommand(root);
    assert.equal(run.code, 3);
    assert.match(run.out, /^STOPPED BY THE CONTROLLER  ISOLATION_UNAVAILABLE /);
    assert.equal(stand.log().length, 0);
    assert.deepEqual(ledger(root), []);
  });

  test('execute and price: the cost is unknown, no price', { skip: process.platform === 'win32' }, async () => {
    const root = await copyFactory('ready');
    await hostPolicy(root);
    const { stand, run } = await paidCommand(root);
    assert.equal(stand.log().length, 1, run.out + run.err);
    assert.equal(run.code, 3);
    assert.match(run.out, /^attempt 1  cost unknown USD\nNOT_EARNED {2}COST_UNKNOWN /);
    assert.equal(json(attemptFile(root)).executor.kind, 'claude-code');
    const priced = cli(root, ['price']);
    assert.equal(priced.code, 0, priced.err);
    assert.equal(priced.out, 'price per accepted change: не визначено  COST_UNKNOWN\n  paid calls 1 (reviews 0), spent unknown, accepted changes 0\n');
  });
});

describe('price per accepted change', () => {
  const paid = (root, number, more = {}, executor = {}) => putJson(attemptFile(root, number), {
    state: 'FINISHED', attempt: number, requirement: 'BOOK-01', verdict: 'REJECTED', ...more,
    executor: { kind: 'claude-code', costUsd: 0.2, ...executor }
  });
  const root = () => tempDir();

  test('nothing paid: NO_ACCEPTED_CHANGES', () => {
    assert.deepEqual(price(root()), { usd: null, reason: 'NO_ACCEPTED_CHANGES', totalUsd: 0, accepted: 0, calls: 0, reviews: 0 });
  });

  test('all paid calls, failed ones included, over accepted requirements', () => {
    const folder = root();
    paid(folder, 1);
    paid(folder, 2, { verdict: 'ACCEPTED' }, { costUsd: 0.3 });
    assert.deepEqual(price(folder), { usd: 0.5, reason: null, totalUsd: 0.5, accepted: 1, calls: 2, reviews: 0 });
  });

  test('an unknown cost gives no number', () => {
    for (const costUsd of [null, 0, undefined]) {
      const folder = root();
      paid(folder, 1, { verdict: 'ACCEPTED' }, { costUsd });
      assert.equal(price(folder).reason, 'COST_UNKNOWN');
      assert.equal(price(folder).usd, null);
    }
    const folder = root();
    putJson(attemptFile(folder), { state: 'STARTED', attempt: 1 });
    assert.equal(price(folder).reason, 'COST_UNKNOWN');
  });

  test('the stand-in never counts', async () => {
    const copy = await copyFactory('ready');
    await series(copy, [launchOf(FIXED)]);
    assert.equal(price(copy).calls, 0);
    assert.equal(price(copy).reason, 'NO_ACCEPTED_CHANGES');
  });

  test('a record that does not say which CLI ran: RECORD_INVALID', () => {
    const folder = root();
    paid(folder, 1, {}, { kind: 'other' });
    assert.throws(() => price(folder), { reason: 'RECORD_INVALID' });
  });

  test('a ledger is read in number order', () => {
    const folder = root();
    for (let number = 1; number <= 11; number += 1) paid(folder, number);
    assert.deepEqual(readLedger(join(folder, 'proof', 'executor'), 'attempt').map(r => r.attempt), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });
});
