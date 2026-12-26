// Run from homework/ with: node --test "factory/**/*.test.mjs"
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { SEND, BASE, COMMENT, STORY, WORKSPACE, gate, get, git, hash, plan, put, reply, reviewed, sent, sha } from './gate-fixture.mjs';

test('the change hash follows the documented steps', () => {
  rmSync(join(WORKSPACE, 'alerts-statistic/src/old.ts'));
  const lines = [
    `${sha("it('US-001-AC1 shows a count')\n")} alerts-statistic/src/count.spec.ts\n`,
    `${sha('export const count = 1;\n')} alerts-statistic/src/count.ts\n`,
    'deleted alerts-statistic/src/old.ts\n',
  ];
  assert.equal(hash(), sha(lines.join('')));
});

test('a complete change goes from checks to commit', () => {
  const request = sent();
  assert.deepEqual(request.checks.map((c) => [c.name, c.exitCode]), [['eslint', 0], ['typecheck', 0], ['unit-tests', 0], ['build', 0]]);
  assert.equal(request.checks[2].passed, 1);
  assert.equal(request.change.sha256, hash());
  assert.equal(request.story.sha256, sha(STORY));
  assert.equal(gate('commit', 'US-001', '--title', 'Count alerts').status, 1, 'no answer yet');
  reply(request);
  assert.equal(gate('wait', 'US-001').status, 0);
  const done = gate('commit', 'US-001', '--title', 'Count alerts');
  assert.equal(done.status, 0, done.text);
  const message = git('log', '-1', '--format=%B');
  assert.match(message, /^US-001: Count alerts/);
  assert.ok(message.includes(sha(STORY)));
  assert.match(git('show', '--stat', '--format=', 'HEAD'), /count\.ts/);
});

test('the pre-review gate stops at the first failing check', () => {
  plan({ fail: 'types' });
  const r = gate('pre-review', 'US-001');
  assert.equal(r.status, 1);
  assert.match(r.text, /typecheck failed/);
  assert.doesNotMatch(r.text, /unit-tests/);
  assert.equal(gate('review', 'US-001').status, 1, 'FE-checker does not start on a red gate');
});

test('the pre-review gate needs a change, tests and stable code', () => {
  plan({ tests: [] });
  assert.match(gate('pre-review', 'US-001').text, /no unit test ran/);
  plan({ touch: 'eslint' });
  assert.match(gate('pre-review', 'US-001').text, /changed while the checks ran/);
  git('clean', '-fdq', 'alerts-statistic');
  assert.match(gate('pre-review', 'US-001').text, /nothing has changed/);
});

test('FE-checker gets facts only and runs read-only', () => {
  put('alerts-statistic/src/count.ts', 'export const count = 2;\n');
  reviewed();
  const prompt = get('prompt.txt');
  assert.match(prompt, /-m gpt-6\.3-astra .*model_reasoning_effort=medium .*--sandbox read-only .*approval_policy=never/);
  for (const fact of [hash(), sha(STORY), BASE, 'added: alerts-statistic/src/count.ts', '"name":"unit-tests"']) assert.ok(prompt.includes(fact), fact);
});

test('objections and unusable reviews stop the change', () => {
  assert.equal(gate('pre-review', 'US-001').status, 0);
  plan({ review: 'Looks good to me\n' });
  assert.match(gate('review', 'US-001').text, /there is no review/);
  plan({ codexError: 'model_not_found' });
  assert.equal(gate('review', 'US-001').status, 2);
  plan({ codexError: 'ERROR: You’ve hit your usage limit. Try again at 8:46 PM.' });
  const limited = gate('review', 'US-001');
  assert.equal(limited.status, 2);
  assert.match(limited.text, /usage limit is reached/);
  plan({ review: 'OBJECTIONS: 2\n' });
  assert.equal(gate('review', 'US-001').status, 1);
  assert.match(gate(...SEND).text, /2 objection\(s\)/);
});

test('a FAIL shows its comments, and the next request is round 2', () => {
  const first = sent();
  reply(first, { verdict: 'FAIL', comments: [COMMENT] });
  const r = gate('wait', 'US-001');
  assert.equal(r.status, 1);
  assert.match(r.text, /C1 a\.ts:1: Wrong total\. Reproduce: Run it\./);
  assert.equal(gate('commit', 'US-001', '--title', 'x').status, 1);
  const second = sent();
  assert.match(second.id, /^US-001_r2_/);
  assert.equal(second.previousRequest, first.id);
});

test('an invalid answer goes to the human', () => {
  const request = sent();
  for (const values of [{ verdict: 'pass' }, { changeSha256: 'x' }, { requestId: 'x' }, { verdict: 'FAIL' }, { comments: [{ id: 'C1' }] }]) {
    reply(request, values);
    assert.equal(gate('wait', 'US-001').status, 2, JSON.stringify(values));
    assert.equal(gate('commit', 'US-001', '--title', 'x').status, 2);
  }
});

test('no answer within 600 seconds goes to the human', () => {
  const request = sent();
  put(`factory/handoff/requests/${request.id}.json`, { ...request, createdAt: new Date(Date.now() - 599_000).toISOString() });
  const r = gate('wait', 'US-001');
  assert.equal(r.status, 2);
  assert.match(r.text, /within 600 seconds/);
  assert.equal(gate(...SEND).status, 2, 'no second request without the human');
  assert.equal(gate(...SEND, '--resend', 'Send it again').status, 0);
});

test('a PASS does not cover code or a story changed later', () => {
  reply(sent());
  put('alerts-statistic/src/count.ts', 'export const count = 9;\n');
  assert.equal(gate('wait', 'US-001').status, 1);
  assert.equal(gate('commit', 'US-001', '--title', 'x').status, 1);
  put('alerts-statistic/src/count.ts', 'export const count = 1;\n');
  put('factory/stories/US-001.md', `${STORY}more\n`);
  assert.equal(gate('commit', 'US-001', '--title', 'x').status, 1);
  assert.equal(git('rev-parse', 'HEAD').trim(), BASE);
});

test('a commit is refused on another branch or with staged files', () => {
  reply(sent());
  git('add', 'alerts-statistic');
  assert.match(gate('commit', 'US-001', '--title', 'x').text, /already staged/);
  git('reset', '-q');
  git('checkout', '-q', '-b', 'other');
  const r = gate('commit', 'US-001', '--title', 'x');
  git('checkout', '-q', 'homework');
  assert.match(r.text, /not "homework"/);
});
