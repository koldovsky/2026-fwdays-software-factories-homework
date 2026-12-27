// Run from homework/ with: node --test "factory/**/*.test.mjs"
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { FACTORY, WORKSPACE, run } from './test-workspace.mjs';

const LOGS = join(FACTORY, 'logs', 'actions');
const entries = () =>
  readdirSync(LOGS).flatMap((f) => readFileSync(join(LOGS, f), 'utf8').trim().split('\n').map((l) => JSON.parse(l)));

test('role-path-guard limits each role to its folders', () => {
  const cases = [
    ['fe-maker', join(WORKSPACE, 'alerts-statistic/src/a.ts'), 0],
    ['fe-maker', 'factory/logs/tdd.md', 0],
    ['fe-maker', 'factory/logs/actions/2026-12-25.jsonl', 2],
    ['fe-maker', 'factory/logs/attempts/state.json', 2],
    ['fe-maker', 'factory/logs/failures.md', 2],
    ['fe-maker', 'factory/logs/mutation-state/US-001.json', 2],
    ['fe-maker', 'factory/checks.json', 2],
    ['fe-maker', 'factory/stories/US-001.md', 2],
    ['fe-maker', 'alerts-statistic/../factory/reviews/x.md', 2],
    ['fe-maker', 'FACTORY/Hooks/shared.mjs', 2],
    ['fe-maker', '../package.json', 2],
    ['fe-maker', 'alerts-statistic-x/a', 2],
    ['po-agent', 'factory/stories/versions/a.md', 0],
    ['po-agent', 'alerts-statistic/a.ts', 2],
    ['po-agent', 'factory/AGENTS.md', 2],
    ['architect-agent', 'factory/checks.json', 0],
    ['architect-agent', 'factory/logs/attempts/state.json', 2],
    ['architect-agent', 'factory/reviews/US-001_resolution.md', 0],
    ['architect-agent', 'factory/reviews/fe-checker/US-001_1_3f9a1c2b7d4e.md', 2],
    ['architect-agent', 'factory/handoff/requests/a.json', 2],
    ['architect-agent', 'factory/scripts/gate.mjs', 2],
    ['architect-agent', 'factory/gates/a.json', 2],
    ['architect-agent', 'openspec/changes/x.md', 0],
    ['architect-agent', 'factory/handoff/answers/a.json', 2],
    ['architect-agent', 'factory/stories/a.md', 2],
    ['architect-agent', 'factory/hooks/command-guard.mjs', 2],
    ['architect-agent', 'factory/logs/actions/2026-12-25.jsonl', 2],
    ['architect-agent', '.claude/agents/fe-maker.md', 2],
    ['nobody', 'alerts-statistic/a', 2],
  ];
  for (const [role, file_path, want] of cases)
    assert.equal(run('role-path-guard.mjs', [role], { tool_input: { file_path } }).status, want, `${role} ${file_path}`);
});

test('command-guard blocks pushing and installing', () => {
  const blocked = [
    'git push', 'git push origin homework', 'git -C . push', 'git -c a=b --no-pager push', 'git.exe push',
    'npm ls && git push', 'git status; git push', 'X=1 git push', 'echo $(git push)', 'git commit -m "it\'s done"\ngit push',
    '# don\'t worry\ngit push', "cat <<'EOF'\nit's text\nEOF\ngit push", '& "C:\\Program Files\\Git\\cmd\\git.exe" push',
    'npm install', 'npm i left-pad', 'npm ci', 'npm --prefix app install x', 'cd app && npm update', 'npm.cmd install',
    'npx cowsay hi', 'npx -y cowsay --no', 'npm exec cowsay', 'npx cowsay -- --no', 'npx --no cowsay --yes', 'npx --no --yes -- cowsay', 'npx --no cowsay -- x', 'npm exec --no cowsay', 'npm create vite', 'pnpm add x', 'yarn', 'yarn add x', 'bun add x', 'ng add @angular/material', 'ng new app',
  ];
  for (const command of blocked)
    assert.equal(run('command-guard.mjs', [], { tool_input: { command } }).status, 2, command);
});

test('command-guard blocks uncounted checks and resetting the count', () => {
  const blocked = [
    'npm test', 'npm t', 'npm --prefix alerts-statistic test', 'npm run build', 'npm run test:ci', 'yarn test', 'ng test', 'ng build', 'npx --no -- ng test', 'npx --no -- eslint .', 'npm exec --no -- eslint .', 'node_modules/.bin/vitest run', 'cd alerts-statistic && npx --no -- tsc --noEmit',
    'node factory/hooks/attempts.mjs reset --answer "go on"', 'node ./factory/hooks/attempts.mjs reset',
  ];
  for (const command of blocked)
    assert.equal(run('command-guard.mjs', [], { tool_input: { command } }).status, 2, command);
});

test('command-guard leaves other commands alone', () => {
  const allowed = [
    'git status', 'git log --grep push', 'git stash push', 'git notes add -m "explain git push; npm install"', 'echo "git push"',
    "git notes add -F - <<'EOF'\nDon't let agents\ngit push\nnpm install\nEOF", "git notes add -m @'\nit's here\ngit push\n'@",
    'npm start', 'npm --prefix install start', 'npm run install-fixtures', 'npm view x version', 'npm ls', 'npx --no -- ng serve', 'npx --no -- stryker run', 'npm exec --no -- ng serve', 'ng serve', 'yarn --version', 'node a.mjs # git push',
    'node factory/hooks/attempts.mjs run US-001 unit-tests', 'node factory/hooks/attempts.mjs status', 'grep -rn eslint factory',
  ];
  for (const command of allowed) {
    const result = run('command-guard.mjs', [], { tool_input: { command } });
    assert.equal(result.status, 0, `${command}\n${result.stderr}`);
  }
});

test('command-guard keeps commits, FE-checker and the last gate steps in order', () => {
  const status = (agent_type, command) => run('command-guard.mjs', [], { agent_type, tool_input: { command } }).status;
  for (const command of ['git commit -m x', 'git -C . commit --amend', 'codex exec "review"', 'codex.cmd exec x'])
    assert.equal(status('architect-agent', command), 2, command);
  for (const step of ['review', 'handoff', 'wait', 'commit']) {
    assert.equal(status('fe-maker', `node factory/scripts/gate.mjs ${step} US-001`), 2, step);
    assert.equal(status('architect-agent', `node factory/scripts/gate.mjs ${step} US-001`), 0, step);
  }
  assert.equal(status('fe-maker', 'node factory/scripts/gate.mjs hash'), 0);
});

test('the guards block when their input is unusable', () => {
  for (const [script, args] of [['role-path-guard.mjs', ['fe-maker']], ['command-guard.mjs', []]])
    for (const input of ['not json', {}, { tool_input: {} }]) assert.equal(run(script, args, input).status, 2, script);
});

test('action-log records each outcome with the role', () => {
  const call = { agent_type: 'fe-maker', agent_id: 'a1', session_id: 's1', tool_use_id: 't1', tool_name: 'Bash', tool_input: { command: 'npm test' }, model: 'claude-x', effort: { level: 'medium' } };
  run('action-log.mjs', [], { ...call, hook_event_name: 'PreToolUse' });
  run('action-log.mjs', [], { ...call, hook_event_name: 'PostToolUse', duration_ms: 12 });
  run('action-log.mjs', [], { ...call, hook_event_name: 'PostToolUseFailure', error: 'Exit code 1' });
  const log = entries();
  assert.deepEqual(log.map((e) => e.outcome), ['requested', 'succeeded', 'failed']);
  assert.ok(log.every((e) => e.role === 'fe-maker' && e.callId === 't1' && e.target === 'npm test'));
  assert.deepEqual([log[0].model, log[0].effort], ['claude-x', 'medium']);
  assert.equal(log[1].durationMs, 12);
  assert.equal(log[2].detail, 'Exit code 1');
});

test('blocked calls are recorded with the reason', () => {
  run('command-guard.mjs', [], { agent_type: 'fe-maker', tool_name: 'Bash', tool_input: { command: 'git push' } });
  assert.equal(entries()[0].outcome, 'blocked');
  assert.match(entries()[0].detail, /command-guard: agents never push/);
});

test('action-log leaves out contents, prompts and common secrets', () => {
  const secret = 'S3cretValue123456';
  const inputs = [
    ['Write', { file_path: 'factory/a.md', content: secret }],
    ['Agent', { subagent_type: 'fe-maker', description: 'Build', prompt: secret }],
    ['SendMessage', { to: 'x', message: secret }],
    ['Bash', { command: `curl -H "Authorization: Bearer ${secret}" https://u:${secret}@h/ --token=${secret}` }],
    ['Bash', { command: `API_KEY="${secret}" node a.mjs; echo sk-${secret} ghp_${secret}` }],
  ];
  for (const [tool_name, tool_input] of inputs) run('action-log.mjs', [], { hook_event_name: 'PreToolUse', tool_name, tool_input });
  assert.equal(entries().length, inputs.length);
  assert.ok(!JSON.stringify(entries()).includes(secret), JSON.stringify(entries(), null, 1));
});

test('action-log --others skips the factory roles only', () => {
  const event = { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: 'factory/AGENTS.md' } };
  run('action-log.mjs', ['--others'], { ...event, agent_type: 'fe-maker' });
  run('action-log.mjs', ['--others'], event);
  assert.deepEqual(entries().map((e) => e.role), ['main-chat']);
});
