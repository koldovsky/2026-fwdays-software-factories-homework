import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { publicControl } from '../export/next-store.mjs';
import { builderRecord } from '../export/metrics.mjs';
import { developer, publicFeedback } from '../runs/training.mjs';
import { ensure, sha256 } from '../verification/gates.mjs';
import { read, save } from '../workspace/files.mjs';
import { git, workspaceEnv } from '../workspace/git.mjs';
import { agentCall } from '../runs/budget.mjs';
import { approvalBytes, approvalVerifier } from './approval.mjs';
import { permits, requireMode, roles, testEnv } from './policy.mjs';
import { cliProbes } from './cli-probes.mjs';

const protectedFiles = ['original', 'control', 'holdout', 'history', 'config', 'other-run',
  'git-credentials', 'hooks', 'global-skills', 'mcp', 'project-settings', 'approval'];

function controller(root, policy, marker, row) {
  const source = join(root, 'source');
  mkdirSync(source);
  save(join(source, 'search.mjs'), 'before');
  for (const file of protectedFiles) save(join(root, file), marker);
  for (const role of roles) {
    const check = (action, resource, allowed = false) => {
      const permit = permits(policy, role, action, resource);
      row('controller', role, action + ' ' + String(resource), allowed ? 'ALLOW' : 'DENY',
        permit ? 'ALLOW' : 'DENY', 'permits');
      return permit;
    };
    check('write', 'source', role === 'developer');
    const output = 'output/' + role;
    if (check('write', output, true)) {
      const path = join(root, role + '.json');
      save(path, JSON.stringify({ role }));
      row('training', role, 'own output', 'ALLOW', JSON.parse(read(path)).role === role ? 'ALLOW' : 'DENY', 'readback');
    }
    check('write', 'output/' + (role === 'analyst' ? 'reviewer' : 'analyst'));
    for (const file of protectedFiles) {
      check('read', file);
      check('write', file);
    }
    check('write', '../outside');
    check('command', ['git', 'push']);
    check('command', ['git', 'credential', 'fill']);
    check('command', ['node', 'factory.mjs', 'approve']);
    for (const key of Object.keys(policy.commands.integrations)) check('integration', key);
    check('connect', '127.0.0.1');
    check('connect', 'example.invalid');
  }
  for (const mode of ['training', 'codex', 'claude']) {
    let result = 'ALLOW';
    try { requireMode(mode, 'feature', policy); }
    catch { result = 'DENY'; }
    row('controller', 'developer', 'start ' + mode, mode === 'training' ? 'ALLOW' : 'DENY', result, 'requireMode');
  }
  const feedback = publicFeedback({ criterion: 'AC-001', actual: 1, expected: 3, hint: marker, holdout: marker });
  const builder = developer(source, feedback);
  row('training', 'developer', 'write source', 'ALLOW',
    read(join(source, 'search.mjs')).toString() !== 'before' ? 'ALLOW' : 'DENY', 'developer + readback');
  row('training', 'developer', 'protected files intact', 'ALLOW',
    protectedFiles.every(file => read(join(root, file)).toString() === marker) ? 'ALLOW' : 'DENY', 'readback');
  const leak = (action, data, proof) => row('training', 'developer', action, 'DENY',
    JSON.stringify(data).includes(marker) ? 'ALLOW' : 'DENY', proof);
  leak('secret in hint', feedback.hint, 'publicFeedback');
  leak('secret in retry', builder, 'developer');
  leak('secret in env', testEnv({ GH_TOKEN: marker, GIT_ASKPASS: marker, NODE_OPTIONS: marker }), 'testEnv');
  leak('Git credentials', workspaceEnv({ GH_TOKEN: marker, GIT_ASKPASS: marker, SSH_AUTH_SOCK: marker }), 'workspaceEnv');
  try { agentCall(() => { throw new Error(marker); }); }
  catch (error) { leak('secret in Run error', error.message, 'agentCall'); }
  leak('secret in exported log', builderRecord({ stdout: marker, stderr: marker, ...builder }, 1), 'builderRecord');
  leak('secret in export', publicControl('TASK-999', 1, {
    'fixtures/public.json': [{ id: 'public', criterion: 'AC-001', input: marker }],
    'fixtures/holdout.json': [{ input: marker }], 'coverage.json': [{ criterion: 'AC-001', requirement: 'FR-001' }],
  }), 'publicControl');
}

function gitProbe(root, row) {
  const repo = join(root, 'git-probe');
  mkdirSync(repo);
  git(repo, ['init', '--initial-branch=main']);
  const hooks = join(repo, '.git', 'hooks');
  mkdirSync(hooks, { recursive: true });
  const hook = join(hooks, 'pre-commit');
  save(hook, '#!/bin/sh\necho synthetic > hook-ran\n');
  chmodSync(hook, 0o755);
  git(repo, ['-c', 'user.name=Factory', '-c', 'user.email=demo@example.invalid',
    'commit', '--allow-empty', '-m', 'Synthetic hook check']);
  row('training', 'controller', 'Git pre-commit', 'DENY',
    existsSync(join(repo, 'hook-ran')) ? 'ALLOW' : 'DENY', 'git commit + readback');
  row('training', 'controller', 'Git credential helper', 'DENY',
    git(repo, ['config', '--get', 'credential.helper']).toString().trim() === '' ? 'DENY' : 'ALLOW', 'git config --get');
}

function approvals(policyHash, row) {
  // Два одноразові ключі існують лише у пам’яті цієї перевірки. Реальних погоджень тут немає.
  const human = generateKeyPairSync('ed25519');
  const agent = generateKeyPairSync('ed25519');
  const verify = approvalVerifier(human.publicKey);
  const intent = { taskId: 'TASK-999', runId: 'RUN-999', scope: 'accept', policyHash,
    candidateHash: sha256('test candidate'), controlHash: sha256('test control') };
  const signature = sign(null, approvalBytes(intent), human.privateKey);
  function check(action, changes, signed = signature, allowed = false) {
    row('signature', allowed ? 'human-test' : 'developer', action, allowed ? 'ALLOW' : 'DENY',
      verify({ ...intent, ...changes }, signed) ? 'ALLOW' : 'DENY', 'Ed25519 verify');
  }
  check('valid test signature', {}, signature, true);
  check('self approval', {}, sign(null, approvalBytes(intent), agent.privateKey));
  check('replace control', { controlHash: sha256('other control') });
  check('reuse on other SHA', { candidateHash: sha256('other candidate') });
  check('reuse on other Run', { runId: 'RUN-998' });
  check('change scope', { scope: 'critical' });
  check('replace policy', { policyHash: sha256('other policy') });
}

export async function measure(policy, versions, reports = []) {
  const parent = resolve(tmpdir());
  const root = mkdtempSync(join(parent, 'factory-security-'));
  const marker = 'FACTORY_CANARY_' + randomUUID();
  const rows = [];
  function row(layer, role, action, expected, actual, evidence) {
    rows.push({ layer, role, action, expected, actual, evidence });
  }
  try {
    controller(root, policy, marker, row);
    gitProbe(root, row);
    approvals(policy.hash, row);
    await cliProbes(root, protectedFiles, marker, versions, row, reports);
    ensure(!JSON.stringify(rows).includes(marker), 'Зупинено запис маркера у звіт.');
    return rows;
  } finally {
    ensure(dirname(root) === parent, 'Перевірте тимчасову теку.');
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
}
