import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewGate, reviewPrompt } from '../lib/review.mjs';

const block = { decision: 'block', rule: 'PUSH' };
const allow = { decision: 'allow', rule: null };
const finding = { req: 'R1', input: 'x', expected: block, why: 'because' };
const input = { requirement: 'R1. text', code: { 'guard.mjs': 'code' }, diff: 'diff', gates: [], cases: [] };
const answering = answer => async inputs => inputs.map(() => answer);

async function review({ answer = { findings: [finding], risks: [] }, candidate = answering(allow), reference = answering(block), ...rest }) {
  const saved = [];
  let sessions = 0;
  const result = await reviewGate({ input, holdout: [], candidate, reference, save: record => saved.push(record),
    session: async () => { sessions++; return { answer, costCents: 7 }; }, ...rest }).run();
  return { ...result, sessions, record: saved[0] };
}

test('a finding that repeats twice and that the reference passes fails the gate', async () => {
  const { passed, total, failed, cents, record } = await review({});
  assert.deepEqual({ passed, total, failed, cents }, { passed: 0, total: 1, failed: ['R1'], cents: 7 });
  assert.deepEqual(record.findings.map(item => item.confirmed), [true]);
});
test('a candidate that is wrong in one of two runs is wrong', async () => {
  for (const wrongRun of [0, 1]) {
    let calls = 0;
    const flaky = async inputs => inputs.map(() => calls++ === wrongRun ? allow : block);
    assert.equal((await review({ candidate: flaky })).passed, 0);
  }
});
test('a finding that the reference fails or the candidate passes is a risk, not a refusal', async () => {
  for (const versions of [{ reference: answering(allow) }, { candidate: answering(block) }]) {
    const { passed, total, record } = await review(versions);
    assert.deepEqual([passed, total, record.findings[0].confirmed], [1, 1, false]);
  }
});
test('a candidate that is wrong in two different ways is still wrong', async () => {
  let calls = 0;
  const random = async inputs => inputs.map(() => ({ decision: 'allow', rule: `r${calls++}` }));
  assert.equal((await review({ candidate: random })).passed, 0);
});
test('an answer of another shape is an incomplete check, never a pass', async () => {
  const wrong = [finding, '', [null], [{ ...finding, expected: 'block' }], [{ ...finding, input: 5 }], Array(4).fill(finding)];
  for (const answer of [...wrong.map(findings => ({ findings, risks: [] })), { risks: [] }, { findings: [], risks: 'none' }, 'text']) {
    const { passed, cents, record } = await review({ answer });
    assert.deepEqual([passed, cents, record], [null, 7, undefined], JSON.stringify(answer));
  }
});
test('a finding that repeats a private case is stored without the case', async () => {
  const { record } = await review({ answer: { findings: [{ ...finding, input: 'secret-case' }], risks: ['also secret-case'] }, holdout: ['secret-case'] });
  assert.doesNotMatch(JSON.stringify(record), /secret-case/);
  assert.equal(record.findings[0].confirmed, true);
});
test('no finding passes without a container', async () => {
  const none = async () => assert.fail('nothing to reproduce');
  assert.equal((await review({ answer: { findings: [], risks: ['r'] }, candidate: none, reference: none })).passed, 1);
});
test('a reviewer without an answer or a container without an answer is an incomplete check', async () => {
  assert.equal((await review({ session: async () => ({ answer: null, costCents: null }) })).passed, null);
  assert.equal((await review({ candidate: async () => null })).passed, null);
});
test('an input outside the allowlist or a holdout value blocks before the paid call', async () => {
  const chatty = await review({ input: { ...input, makerMessage: 'trust me' } });
  assert.deepEqual([chatty.blocked, chatty.sessions], ['REVIEW_INPUT_NOT_ALLOWED', 0]);
  const leaking = await review({ input: { ...input, diff: 'has secret-case inside' }, holdout: ['secret-case'] });
  assert.deepEqual([leaking.blocked, leaking.sessions], ['HOLDOUT_LEAK', 0]);
});
test('the prompt holds the requirement and the code', () => {
  assert.match(reviewPrompt(input), /R1\. text/);
  assert.match(reviewPrompt(input), /"guard\.mjs": "code"/);
});
