import { join } from 'node:path';
import { git } from '../workspace/git.mjs';
import { read } from '../workspace/files.mjs';
import { runTests } from '../workspace/index.mjs';
import { directory } from '../verification/control.mjs';
import { ensure, json, sha256 } from '../verification/gates.mjs';
import { runSuite } from '../verification/demo.mjs';
import { put } from './manager.mjs';
import { simulatedRole, testCommand, publicFeedback, trainingCode } from './training.mjs';
import { requireCheck } from '../security/policy.mjs';
import { agentCall, checkpoint } from './budget.mjs';

export function checkCandidate(target, ref, bundle, taskId, replay = false) {
  const { runId, candidateHash, attempt } = ref;
  const name = 'attempt-' + attempt;
  const identity = { runId, taskId, attempt, candidateHash, controlHash: bundle.anchor.sha256,
    executionId: runId + '/' + name };
  const artifacts = {};
  const gates = {};
  function store(key, data) {
    if (replay) return;
    artifacts[name + '/' + key] = put(runId, name + '/' + key, data);
  }
  function stage(gate, result) {
    checkpoint();
    gates[gate] = result;
    store('gates/' + gate + '.json', { ...identity, gate, ...result });
    ensure(result.status === 'PASSED', gate + ' — перевірку не пройдено.');
  }
  const source = read(join(target, 'search.mjs')).toString();
  ensure(['defect', 'fixed'].some(variant => source === trainingCode(variant)),
    'G1 BLOCKED · у навчальному режимі дозволено лише код фіксованого прикладу.');
  store('search.mjs', source);
  const changed = git(target, ['diff', '--name-only', '-z', ref.baseSha, '--']).toString().split('\0').filter(Boolean);
  stage('G1', { status: changed.length === 1 && changed[0] === 'search.mjs' ? 'PASSED' : 'FAILED', changed });
  const syntax = [process.execPath, '--check', 'search.mjs'];
  requireCheck(syntax);
  stage('G2', runTests(target, syntax));
  requireCheck(testCommand);
  const regression = runTests(target, testCommand);
  ensure(regression.stdout.trim() === 'REG-001 PASSED', 'Не отримано доказ REG-001.');
  stage('G3', regression);

  let feedback;
  for (const check of bundle.manifest.checks.slice(1)) {
    const gate = check.id;
    const hidden = gate === 'G5';
    const dir = replay ? null : hidden ? directory(['control', taskId, 'evidence', runId, name], true)
      : directory(['runs', runId, name, 'gates'], true);
    const verdict = runSuite(bundle.suites[gate], check, source, { ...identity, gate }, dir);
    const { rows, ...summary } = verdict;
    gates[gate] = summary;
    if (!hidden) {
      artifacts[name + '/gates/G4.json'] = verdict.receipt;
      store('comparison.json', rows ?? []);
    }
    if (gate === 'G4' && verdict.status === 'FAILED') {
      const example = rows.find(row => row.id === 'case-fold' && row.criterion === 'AC-001' && !row.passed);
      ensure(example, 'Непередбачений дефект поза навчальним сценарієм.');
      feedback = publicFeedback({ criterion: 'AC-001', actual: example.actual.frames[0].count,
        expected: example.expected.frames[0].count });
      store('feedback.json', feedback);
      break;
    }
    ensure(verdict.status === 'PASSED', gate + ' — ' + verdict.status);
  }
  if (!feedback && !replay) stage('G6', agentCall(() => simulatedRole('QA')));
  return { identity, gates, feedback, artifacts };
}

export function finishAttempt(ref, result) {
  const { identity, gates, feedback, artifacts } = result;
  const prefix = 'attempt-' + ref.attempt + '/';
  if (!feedback) {
    gates.G7 = agentCall(() => simulatedRole('Reviewer'));
    const key = prefix + 'review.json';
    artifacts[key] = put(ref.runId, key, { ...identity, ...gates.G7 });
  }
  const evidence = {
    ...identity, gates, snapshot: ref, status: feedback ? 'FAILED' : 'PASSED',
    notStarted: feedback ? ['G5', 'G6', 'G7'] : [],
  };
  const key = prefix + 'evidence.json';
  artifacts[key] = put(ref.runId, key, evidence);
  const replay = 'snapshots/attempt-' + String(ref.attempt).padStart(3, '0') + '/replay.json';
  artifacts[replay] = sha256(json(ref));
  return evidence;
}
