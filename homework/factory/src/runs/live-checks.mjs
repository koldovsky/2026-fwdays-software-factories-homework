import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { inspect } from '../storage/tasks.mjs';
import { directory, readSealedControl } from '../verification/control.mjs';
import { beforeGate, ensure, json, sha256 } from '../verification/gates.mjs';
import { loadSnapshot, verifySnapshot } from '../workspace/index.mjs';
import { read, save } from '../workspace/files.mjs';
import { route } from '../projects/aichat/hybrid.mjs';
import { verifyScope, allowed } from '../projects/aichat/candidate.mjs';
import { measureDocker, compareRegression } from '../projects/aichat/regression.mjs';
import { withContainers } from '../projects/aichat/docker.mjs';
import { browserCheck } from '../projects/aichat/checker.mjs';
import { negative } from '../projects/aichat/negative.mjs';
import { checkpoint, root } from './budget.mjs';
import { prefix, explore, reviewCandidate } from './live-agents.mjs';
import { retryFeedback } from '../security/retry.mjs';
import { put, record, report } from './manager.mjs';
import { liveProof } from './live-proof.mjs';

export function suite(files, name) {
  const refs = files['references/' + name + '.json'];
  return files['fixtures/' + name + '.json'].map(row => {
    const ref = refs.find(r => r.id === row.id);
    ensure(Array.isArray(ref?.expected), 'Неповний еталон.');
    return { ...row, expected: ref.expected };
  });
}

function protect(identity, results) {
  const { taskId, runId, attempt } = identity;
  const path = join(directory(['control',taskId,'evidence',runId,'attempt-' + attempt],true),'G5.json');
  const bytes = json({ ...identity, gate: 'G5', results });
  if (!inspect(path)) save(path,bytes);
  ensure(read(path).toString() === bytes, 'Змінився захищений звіт.');
  return sha256(bytes);
}

function persist(run, files) {
  const artifacts = {};
  for (const [name, value] of Object.entries(files)) {
    const key = prefix(run) + name;
    artifacts[key] = put(run.runId, key, value);
  }
  return artifacts;
}

function defect(run, evidence, files, gate, detail) {
  const notStarted = ['G1','G2','G3','G4','G5','G6','G7'].filter(id => !evidence.gates[id]);
  ensure(evidence.gates[gate].status === 'FAILED', 'Не підтверджено дефект.');
  files['feedback.json'] = retryFeedback({gate, detail});
  files['evidence.json'] = { ...evidence, status: 'FAILED', notStarted };
  record(run, 'DEFECT', { defectConfirmed: true }, gate + ' FAILED · потрібне виправлення', persist(run,files));
}

// Повторне підтвердження помилки TypeScript в окремому контейнері.
// Неповний звіт або збій інфраструктури не вважаємо дефектом розробника.
function regression(verified, context, reference) {
  try {
    const actual = measureDocker(verified,context.image);
    const result = compareRegression(reference,actual);
    ensure(result.status !== 'BLOCKED', 'BLOCKED · непорівнювані результати G3.');
    return { build: { status: 'PASSED', typecheck: true }, result, actual };
  } catch (error) {
    if (!error.message.startsWith('FAILED · pnpm typecheck')) throw error;
    const { command, exitCode, output, hash } = withContainers(verified,context.image,env => env.run(['typecheck']));
    const errors = stripVTControlCharacters(output).split(/\r?\n/).filter(s =>
      /FilesTab(?:\.sort\.test)?\.tsx.+error TS\d+/.test(s)).slice(0,8).map(s => s.slice(0,400));
    if (!errors.length || exitCode !== 1 && exitCode !== 2) throw error;
    return { build: { status: 'FAILED', typecheck: true, errors, command, exitCode, hash } };
  }
}

async function check(run, repo, target, ref) {
  const { runId, taskId, context } = run;
  const { candidateHash, attempt } = ref;
  const identity = { runId, taskId, attempt, candidateHash, controlHash: context.control.sha256 };
  const controls = readSealedControl(taskId,context.control);
  const { checks, profile } = controls['manifest.json'];
  const gates = {};
  const files = { 'comparison.json': [] };
  const evidence = { ...identity, snapshot: ref, gates };
  function stage(id, result, extra = {}) {
    checkpoint();
    const ready = beforeGate(checks.find(c => c.id === id),profile,{ G0: report(runId,'G0.json'), ...gates });
    ensure(ready.ready && ['PASSED','FAILED'].includes(result.status), 'Залежність ' + id + ' не виконано.');
    gates[id] = result;
    files['gates/' + id + '.json'] = { ...identity, gate: id, ...result, ...extra };
  }
  const fail = (gate, detail) => ({ evidence, files, failure: [gate,detail] });
  const replay = verifyScope(repo,target,context.baseSha);
  ensure(replay.candidateHash === candidateHash, 'Підміна кандидата.');
  const source = Object.fromEntries(allowed.map(path => [path,read(join(target,path)).toString()]));
  ensure(route({ ...context, changed: replay.changed, source }) === 'docker-relative',
    'BLOCKED · потрібна ізольована Windows.');
  stage('G1',{ status: 'PASSED', changed: replay.changed });
  const verified = { ...repo, ...replay, cwd: target };
  const { build, result, actual } = regression(verified,context,controls['references/regression.json']);
  stage('G2',build);
  if (build.status !== 'PASSED') return fail('G2',build.errors);
  files['regression.json'] = actual;
  stage('G3',result,{ checks: actual.checks, e2e: actual.cases });
  if (result.status !== 'PASSED') return fail('G3',result.problems.slice(0,10));
  const cases = suite(controls,'public');
  browserCheck(verified,context.image,(play,smoke) => {
    const { rows, ...summary } = play({ ...identity,gate:'G4' }, cases).verdict;
    files['comparison.json'] = rows;
    stage('G4',summary,{ smoke });
    if (summary.status !== 'PASSED') return;
    const hidden = play({ ...identity,gate:'G5' },suite(controls,'holdout'));
    stage('G5',{ ...hidden.verdict, receipt: protect(identity,hidden.results) });
  });
  if (gates.G4.status !== 'PASSED') return fail('G4',files['comparison.json'].find(r => !r.passed));
  if (gates.G5.status !== 'PASSED') return fail('G5');
  const { test, usage } = await explore(run,gates.G4);
  const { rows, ...summary } = browserCheck(verified,context.image,play =>
    play({ ...identity,gate:'G6' },[test]).verdict);
  stage('G6',summary,{ usage, test, rows });
  if (summary.status !== 'PASSED') return fail('G6',rows[0]);
  const natural = Array.from({ length: attempt-1 },(_,i) => report(runId,'attempt-' + (i+1) + '/evidence.json'))
    .some(e => e.gates.G4?.status === 'FAILED');
  if (!natural) {
    const copy = negative(repo,target,context,cases,identity);
    files['negative/changes.patch'] = copy.patch;
    files['negative/G4.json'] = copy.evidence;
    evidence.negativeHash = copy.evidence.candidateHash;
  }
  return { evidence, files };
}

export async function verifyLive(run,repo,ws) {
  const ref = report(run.runId,prefix(run) + 'builder.json').snapshot;
  const { evidence, files, failure } = await verifySnapshot(ws,ref,target => check(run,repo,target,ref));
  checkpoint();
  if (failure) return defect(run,evidence,files,...failure);
  files['verified.json'] = evidence;
  const passed = [1,2,3,4,5,6].every(n => evidence.gates['G' + n]?.status === 'PASSED');
  record(run,'CHECKS_PASSED',{ g1ThroughG6Passed: passed },'G1–G6 PASSED · незалежна копія',persist(run,files));
}

export async function reviewLive(run) {
  const { runId } = run;
  const evidence = report(runId,prefix(run) + 'verified.json');
  const { patch } = loadSnapshot(root,evidence.snapshot);
  const { G1,G2,G3,G4,G5,G6 } = evidence.gates;
  const review = await reviewCandidate(run,patch,{ G1,G2,G3,G4,G5:{ status:G5.status },G6 });
  evidence.gates.G7 = { status: review.status };
  const files = { 'review.json': { ...review, candidateHash: evidence.candidateHash },
    'gates/G7.json': { ...evidence.gates.G7, candidateHash: evidence.candidateHash } };
  if (review.status !== 'PASSED') return defect(run,evidence,files,'G7',review.findings);
  evidence.status = 'PASSED';
  files['evidence.json'] = evidence;
  const pack = liveProof(run,evidence);
  checkpoint();
  const artifacts = persist(run,files);
  artifacts['proof-pack.md'] = put(runId,'proof-pack.md',pack);
  record(run,'REVIEW_PASSED',{ g7Passed: true, integrityVerified: true, evidenceReady: true },
    'G7 PASSED · Claude Code · пакет доказів готовий',artifacts);
}
