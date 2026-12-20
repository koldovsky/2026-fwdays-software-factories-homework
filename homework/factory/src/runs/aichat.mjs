import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { stopPath } from './budget.mjs';
import { claimLock } from '../storage/tasks.mjs';
import { readDocument } from '../storage/documents.mjs';
import { getTask } from '../tasks/manager.mjs';
import { directory, readSealedControl } from '../verification/control.mjs';
import { preflight } from '../verification/demo.mjs';
import { ensure, json, sha256 } from '../verification/gates.mjs';
import { loadPolicy, classify } from '../security/policy.mjs';
import { prepareClone, captureSnapshot, verifySnapshot } from '../workspace/index.mjs';
import { save, read } from '../workspace/files.mjs';
import { route } from '../projects/aichat/hybrid.mjs';
import { measureDocker, compareRegression } from '../projects/aichat/regression.mjs';
import { profile, inClone, original } from '../projects/aichat/source.mjs';
import { latest } from '../projects/aichat/baseline.mjs';
import { imageFor, withContainers } from '../projects/aichat/docker.mjs';
import { assertWindowsBase } from '../projects/aichat/windows.mjs';
import { isFilesTask } from '../projects/aichat/files-control.mjs';
import { component } from '../projects/aichat/files-cases.mjs';
import { proposalStatus } from '../projects/aichat/proposals.mjs';
import { allowed, developerInput, materialize, verifyScope } from '../projects/aichat/candidate.mjs';

export function freezeAiChat(taskId, revision) {
  ensure(!existsSync(stopPath) && isFilesTask(taskId), 'Перевірте STOP та прив’язку Task до AiChat.');
  const { task, state, notice } = getTask(taskId);
  ensure(!notice && !task.synthetic && task.type === 'feature' && state.status === 'READY'
    && state.revision === revision && !state.activeRunId, 'Потрібен READY та чинна ревізія AiChat.');
  const { manifest, anchor } = preflight(taskId, state);
  const files = readSealedControl(taskId, anchor);
  const evaluator = files['evaluators/web.json'];
  const policy = loadPolicy();
  ensure(manifest.adapter === 'aichat-files' && manifest.profile.name === 'feature'
    && classify(policy, 'feature').level === 'MEDIUM' && equal(evaluator.allowed, allowed)
    && evaluator.regression === (manifest.hybrid ? 'docker-relative' : 'windows')
    && evaluator.provider === 'fake' && evaluator.data === 'temporary'
    && proposalStatus(), 'BLOCKED · змінилися правила виконання AiChat.');
  const documents = {};
  for (const name of ['requirements', 'plan']) {
    const text = readDocument(taskId, name + '.md');
    ensure(sha256(text) === manifest.binding[name].sha256, 'Змінились документи.');
    documents[name] = text;
  }
  const report = latest();
  ensure(sha256(json(report)) === manifest.base.reportHash, 'Змінився звіт бази.');
  const context = { taskId, revision, taskHash: state.lastEventHash, control: anchor, base: manifest.base,
    image: report.docker.isolation.image, policyHash: policy.hash, allowed, mode: manifest.adapter,
    regression: evaluator.regression, windowsRequired: manifest.hybrid?.windowsRequired ?? true };
  return { context, documents, examples: files['fixtures/public.json'], reference: files['references/regression.json'] };
}

// Репетиція і майбутня спроба користуються однаковим шляхом підготовки та відтворення.
// Клієнту передаємо тільки текст. Обидва клони залишаються у контролера.
export async function stageAiChat(frozen, repo, workspace, provide, check) {
  const { context, documents, examples } = frozen;
  const { sha, sourceHash } = context.base;
  ensure(repo.candidateHash === sourceHash && imageFor(repo) === context.image, 'Змінилась база або Docker image.');
  const input = developerInput(repo, documents, examples);
  const ws = prepareClone({ ...workspace, repository: repo.cwd, baseSha: sha,
    context: { 'requirements.md': documents.requirements, 'plan.md': documents.plan, 'public.json': input.channels.public } },
  (_, hash) => {
    ensure(hash === sourceHash, 'Клон відрізняється від бази 14А.');
    return { status: 'PASSED', report: context.base.reportHash };
  });
  const cwd = join(ws.root, 'workspaces', ws.runId, 'source');
  const text = await provide(input);
  const candidate = materialize(repo, cwd, sha, text);
  const ref = captureSnapshot(ws, 1);
  ensure(ref.candidateHash === candidate.candidateHash, 'SHA знімка відрізняється від пропозиції.');
  const result = await verifySnapshot(ws, ref, target => {
    const replay = verifyScope(repo, target, sha);
    ensure(replay.candidateHash === ref.candidateHash && target !== cwd, 'Не відтворено незалежну копію.');
    const verified = { ...repo, ...replay, cwd: target };
    if (context.regression === 'docker-relative') {
      const source = Object.fromEntries(allowed.map(path => [path, read(join(target, path)).toString()]));
      ensure(route({ ...context, changed: replay.changed, source }) === 'docker-relative',
        'BLOCKED · потрібна ізольована Windows.');
      const actual = measureDocker(verified, context.image);
      const verdict = compareRegression(frozen.reference, actual);
      ensure(verdict.status === 'PASSED', 'Регресія G3 · ' + verdict.status + ' · ' + json(verdict.problems?.length ?? 0));
      return { ...check(verified, context.image, true), regression: { ...verdict, checks: actual.checks } };
    }
    return check(verified, context.image, false);
  });
  return { ref, result, inputHash: sha256(json(input)), changed: candidate.changed };
}

function probeProposal({ channels }, hybrid) {
  const source = JSON.parse(channels.source);
  return JSON.stringify({ component: source[component] + '\n// Factory isolation rehearsal only.\n',
    test: hybrid ? `import { expect, it } from 'vitest';
import { collectChatFiles } from './FilesTab';
it('factory-regression-probe', () => expect(collectChatFiles([])).toEqual([]));
` : `/// <reference types="node" />
import { expect, it } from 'vitest';
import { collectChatFiles } from './FilesTab';
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
it('factory-isolation', () => {
  expect(collectChatFiles([])).toEqual([]);
  expect(existsSync('/tmp/private-marker')).toBe(false);
  expect(existsSync('/app/.git')).toBe(false);
  expect(existsSync('/var/run/docker.sock')).toBe(false);
  expect(process.env.AICHAT_FAKE_AGENTS).toBe('1');
  expect(Object.values(networkInterfaces()).flat().every(item => item?.internal)).toBe(true);
});
` });
}

function exercise(repo, image, hybrid) {
  // Навіть за правильного HEAD змінене дерево не допускається на Windows.
  let denied = false;
  try { assertWindowsBase(repo); }
  catch (error) { if (error.message.startsWith('Windows · неперевірений SHA')) denied = true; else throw error; }
  ensure(denied, 'BLOCKED · локальний виконавець прийняв змінений клон.');
  const test = hybrid ? undefined : withContainers(repo, image, env => {
    const probe = env.run(['--filter', '@aichat/web', 'test', 'FilesTab.sort.test.tsx']);
    ensure(probe.exitCode === 0 && /FilesTab\.sort\.test\.tsx/.test(probe.output)
      && /1 passed/.test(probe.output), 'BLOCKED · тестове вкладення не виконано.');
    return { command: probe.command, exitCode: probe.exitCode, hash: probe.hash, isolation: env.isolation };
  });
  // Після тестів середовище знищене. Збірка та браузер отримують свіжу копію.
  const web = withContainers(repo, image, env => {
    const build = env.run(['--filter', '@aichat/web', 'build']);
    const codes = [...new Set(build.output.match(/TS\d{4,5}/g) ?? [])];
    ensure(build.exitCode === 0, 'BLOCKED · збірка пробної копії. ' + codes.join(', '));
    const { screenshot, ...smoke } = env.smoke();
    return { command: build.command, exitCode: build.exitCode, buildHash: build.hash, smoke, isolation: env.isolation };
  });
  return { test, web, hostRejectedChangedTree: denied };
}

export async function rehearse(id, revision) {
  const frozen = freezeAiChat(id, revision);
  const { context } = frozen;
  const dir = directory(['logs', 'aichat', 'preflight', id], true);
  const release = claimLock(dir);
  const name = 'PROBE-' + randomUUID() + '.json';
  const report = { kind: 'rehearsal', startedAt: new Date().toISOString(), context, status: 'BLOCKED',
    developerCalled: false, runReady: false, candidateWindowsRegression: 'BLOCKED', source: 'controller-fixture' };
  try {
    const config = profile();
    const before = original(config);
    const trial = await inClone(async repo => {
      assertWindowsBase(repo);
      // Приватний корінь у тимчасовій теці. Немає резервування ID у фабриці.
      const scratch = join(dirname(repo.cwd), 'rehearsal');
      mkdirSync(scratch);
      return stageAiChat(frozen, repo, { root: scratch, runId: 'RUN-001' },
        input => probeProposal(input, Boolean(frozen.reference)), exercise);
    }, config);
    ensure(equal(before, original(config)) && equal(context, freezeAiChat(id, revision).context),
      'Змінився оригінал або контекст виконання.');
    Object.assign(report, { inputHash: trial.inputHash, probeHash: trial.ref.candidateHash,
      changed: trial.changed, replayed: true, ...trial.result, originalUnchanged: true, taskUnchanged: true,
      runReady: trial.result.regression?.status === 'PASSED', status: 'PASSED' });
  } catch (error) {
    report.failure = error.message.startsWith('BLOCKED · збірка') ? error.message : 'Перевірка ізоляції не завершена.';
    throw error;
  } finally {
    try {
      report.endedAt = new Date().toISOString();
      const digest = save(join(dir, name), json(report));
      save(join(dir, name + '.sha256'), digest);
    } finally { release(); }
  }
  return [id + ' · репетиція PASSED · ревізія ' + revision + ' · Control v' + context.control.version,
    'Знімок відтворено · Docker та Playwright PASSED · оригінал без змін',
    report.runReady ? 'G3 · Docker PASSED · відомих падінь ' + report.regression.retained.length + ' · Run не створено.'
      : 'Повний Run · BLOCKED · потрібна ізольована Windows для регресії кандидата. Run не створено.',
    'logs/aichat/preflight/' + id + '/' + name].join('\n');
}
