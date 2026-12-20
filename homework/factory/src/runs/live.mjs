import { join } from 'node:path';
import { readdirSync } from 'node:fs';
import { isDeepStrictEqual as equal } from 'node:util';
import { changeTask } from '../tasks/manager.mjs';
import { directory } from '../verification/control.mjs';
import { ensure, json, sha256 } from '../verification/gates.mjs';
import { loadPolicy } from '../security/policy.mjs';
import { select } from '../agents/providers.mjs';
import { read, fingerprint } from '../workspace/files.mjs';
import { cloneAt } from '../workspace/git.mjs';
import { prepareClone, captureSnapshot } from '../workspace/index.mjs';
import { inClone } from '../projects/aichat/source.mjs';
import { imageFor } from '../projects/aichat/docker.mjs';
import { developerInput, materialize } from '../projects/aichat/candidate.mjs';
import { freezeAiChat } from './aichat.mjs';
import { checkpoint, interruption, root } from './budget.mjs';
import { get, report, record, put, reserveRun } from './manager.mjs';
import { ask, documents, prefix } from './live-agents.mjs';
import { verifyLive, reviewLive } from './live-checks.mjs';
import { retryFeedback } from '../security/retry.mjs';
import { verifyCoverage } from '../verification/coverage.mjs';

function rehearsal(context) {
  const dir = directory(['logs','aichat','preflight',context.taskId]);
  for (const name of readdirSync(dir).filter(file => /^PROBE-[a-f0-9-]+\.json$/.test(file))) {
    const path = join(dir, name);
    const bytes = read(path), probe = JSON.parse(bytes);
    if (equal(probe.context, context) && probe.status === 'PASSED' && probe.runReady === true
        && probe.developerCalled === false && sha256(bytes) === read(path + '.sha256').toString()) {
      return { name, hash: sha256(bytes) };
    }
  }
  throw new Error('G0 BLOCKED · потрібна успішна репетиція для поточної ревізії.');
}

export function validateLive(context) {
  ensure(context.control.version === 2 && context.regression === 'docker-relative' && !context.windowsRequired
    && context.policyHash === loadPolicy().hash && select('developer').provider === 'codex'
    && ['qa-after','reviewer'].every(r => select(r).provider === 'claude'),
  'G0 BLOCKED · потрібні Control v2 і погоджені ролі AiChat.');
}

export function createLive(taskId, state, limits, retry) {
  ensure(!retry && state.status === 'READY', 'Для AiChat потрібні READY та актуальна репетиція.');
  const frozen = freezeAiChat(taskId, state.revision);
  validateLive(frozen.context);
  verifyCoverage(frozen.documents.requirements, frozen.examples);
  const probe = rehearsal(frozen.context);
  const runId = reserveRun();
  const context = { ...frozen.context, runId, taskRevision: state.revision, probe,
    ...(state.rework ? { rework: state.rework } : {}),
    documentVersions: state.documentVersions, documentHashes: state.documentHashes,
    approvals: state.approvals, baseSha: frozen.context.base.sha, profile: 'feature',
    allowedChanges: frozen.context.allowed, simulatedRoles: [], limits };
  const run = { runId, taskId, context };
  const artifacts = {};
  for (const [key, value] of Object.entries({ 'execution-context.json': context,
    'inputs/requirements.md': frozen.documents.requirements, 'inputs/plan.md': frozen.documents.plan,
    'inputs/public.json': frozen.examples })) artifacts[key] = put(runId, key, value);
  const contextHash = artifacts['execution-context.json'];
  record(run, 'RUN_CREATED', {}, 'Зафіксовано AiChat, документи, репетицію та Control v2', artifacts,
    { contextHash, timed: true });
  changeTask(taskId, 'startRun', state.revision, { runId, contextHash, runHash: run.state.lastHash,
    mode: context.mode, approvalsValid: true, resourcesAvailable: true, dependenciesReady: true });
  return run;
}

function prepare(run, repo, preserve) {
  const { runId, context } = run;
  const dir = directory(['runs', runId]);
  preserve(directory(['workspaces'], true), runId);
  for (const name of ['baseline.json','G0.json','snapshots']) preserve(dir, name);
  const inputs = Object.fromEntries(['requirements.md','plan.md','public.json']
    .map(name => [name, get(runId, 'inputs/' + name).toString()]));
  if (context.rework) inputs['instructions.md'] = context.rework.reason;
  const ws = prepareClone({ root, runId, repository: repo.cwd, baseSha: context.baseSha,
    reserved: true, context: inputs }, (_, hash) => {
    ensure(hash === context.base.sourceHash, 'Змінилась база AiChat.');
    return { status: 'PASSED', report: context.base.reportHash };
  });
  const g0 = { status: 'PASSED', baseSha: ws.baseSha, control: context.control,
    baselineHash: ws.baselineHash, probe: context.probe, image: context.image };
  record(run, 'START_ATTEMPT', { workspaceReady: true, baselineReady: true, g0Passed: true },
    'G0 PASSED · база та ізоляція', { 'baseline.json': ws.baselineHash, 'G0.json': put(runId,'G0.json',g0) });
}

async function build(run, repo, ws, preserve) {
  const { runId, state, context } = run;
  const n = state.attempt;
  const { instruction, channels } = developerInput(repo, documents(run), report(runId,'inputs/public.json'));
  const parent = directory(['workspaces',runId]);
  const source = join(parent, 'source');
  if (context.rework || n > 1) channels.feedback = json({
    owner: context.rework?.reason,
    previous: n > 1 ? retryFeedback(report(runId,'attempt-' + (n-1) + '/feedback.json')) : undefined,
  });
  const prompt = instruction + ' Збережи наявні контракти та розмітку. Порівнюй байти прямим відніманням '
    + 'полів size у компараторі. Видимий текст кнопки має дорівнювати назві поточного режиму. '
    + 'RTL fireEvent, без нових залежностей та системних API. Пиши стисло. Не запускай інструментів. '
    + 'Відповідь у полі proposal це JSON-рядок, екрануй лапки та переноси двічі для вкладеного JSON.';
  const { text, usage } = await ask('developer', prompt, channels);
  if (fingerprint(source).candidateHash !== repo.candidateHash) {
    preserve(parent, 'source');
    cloneAt(repo.cwd, ws.baseSha, source);
  }
  const candidate = materialize(repo, source, context.baseSha, text);
  const subdir = 'attempt-' + String(n).padStart(3,'0');
  preserve(directory(['runs', runId,'snapshots']), subdir);
  const ref = captureSnapshot(ws, n);
  const key = 'snapshots/' + subdir + '/';
  const metadata = report(runId, key + 'metadata.json');
  ensure(sha256(json(metadata)) === ref.metadataHash && ref.candidateHash === candidate.candidateHash,
    'Зміни під час фіксації пропозиції.');
  const builderKey = prefix(run) + 'builder.json';
  preserve(directory(['runs',runId,'attempt-' + n],true), 'builder.json');
  const builder = { role: 'Developer', runId, attempt: n, usage, changed: candidate.changed, snapshot: ref,
    inputHash: sha256(json({ prompt, channels })), proposalHash: sha256(text) };
  record(run, 'CAPTURE_CANDIDATE', { developerFinished: true, snapshotSaved: true, diffSaved: true },
    'Codex · знімок і патч збережено', { [builderKey]: put(runId,builderKey,builder),
      [key + 'metadata.json']: ref.metadataHash, [key + 'changes.patch']: metadata.patchHash },
    { candidateHash: ref.candidateHash });
}

export async function advanceLive(run, bundle, preserve) {
  const { context, runId, state } = run;
  ensure(equal(context.control, bundle.anchor) && equal(context.base, bundle.manifest.base), 'Інша база або Control.');
  if (state.status === 'CREATED') return record(run,'PREPARE',{ inputsFrozen: true },'Незалежний клон AiChat');
  if (state.status === 'REWORK') {
    if (state.attempt >= context.limits.attempts) throw interruption('LIMIT','Вичерпано спроби розробника.');
    return record(run,'RETRY',{ feedbackSafe: true, resourcesAvailable: true },'Повтор із відгуком контролера');
  }
  if (state.status === 'REVIEWING') return reviewLive(run);
  return inClone(async repo => {
    ensure(repo.candidateHash === context.base.sourceHash && imageFor(repo) === context.image,
      'Змінилась база чи образ AiChat.');
    checkpoint();
    if (state.status === 'PREPARING') return prepare(run,repo,preserve);
    const ws = { root, runId, repository: repo.cwd, baseSha: context.baseSha,
      baselineHash: report(runId,'G0.json').baselineHash };
    if (state.status === 'IMPLEMENTING') return build(run,repo,ws,preserve);
    if (state.status === 'VERIFYING') return verifyLive(run,repo,ws);
    throw new Error('Невідомий стан Run AiChat.');
  });
}
