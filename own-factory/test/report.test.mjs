import test from 'node:test';
import assert from 'node:assert/strict';
import { cost, dashboard, recount, summary } from '../lib/report.mjs';

const attempt = (task, verdict, costCents) => ({ task, verdict, costCents });
const PERIOD = [attempt('T1', 'REJECTED', 200), attempt('T1', 'ACCEPTED', 300), attempt('T2', 'ACCEPTED', 500)];

test('the cost of an accepted task includes the rejected attempts', () => {
  assert.deepEqual(cost(PERIOD), { total: 1000, accepted: 2, perAccepted: 500 });
});
test('the same accepted task counts once', () => {
  assert.equal(cost([...PERIOD, attempt('T2', 'ACCEPTED', 0)]).accepted, 2);
});
test('zero accepted tasks or one unknown cost give no price', () => {
  assert.deepEqual(cost([attempt('T1', 'REJECTED', 200)]), { total: 200, accepted: 0, perAccepted: null });
  assert.deepEqual(cost([...PERIOD, attempt('T3', 'REJECTED', null)]), { total: null, accepted: 2, perAccepted: null });
});
test('the dashboard names the oracle, shows an unknown cost as unknown and escapes text', () => {
  const html = dashboard('demo', [{ id: 'r1', started: '2026-12-30T10:00:00.000Z', task: 'T1', maker: '<b>x</b>', oracle: 'published',
    candidate: 'a'.repeat(64), verdict: 'REJECTED', reason: 'GATE_REGRESSION', costCents: null,
    gates: [{ name: 'regression', passed: 1, total: 2, failed: ['G2'], ms: 5 }] }]);
  assert.match(html, /published/);
  assert.match(html, /н\/д/);
  assert.match(html, /r1\/report\.json/);
  assert.match(html, /G2/);
  assert.doesNotMatch(html, /<b>x/);
});
test('the numbers of the reports can be counted again from the events', () => {
  const gate = (name, ms) => ({ name, passed: 1, total: 1, failed: [], ms });
  const reports = [
    { ...attempt('T1', 'REJECTED', 200), gates: [gate('public', 5)] },
    { ...attempt('T1', 'ACCEPTED', 310), gates: [gate('public', 6), gate('review', 9)] },
    { ...attempt('T1', 'BLOCKED', 0), gates: [] },
  ];
  let run = 1;
  const event = (stage, more) => ({ run: stage === 'verdict' ? run++ : run, task: 'T1', stage, ...more });
  const events = [
    event('maker', { cents: 200 }), event('gate:public', { ms: 5 }), event('verdict', { status: 'REJECTED' }),
    event('maker', { cents: 300 }), event('gate:public', { ms: 6 }), event('gate:review', { ms: 9, cents: 10 }), event('verdict', { status: 'ACCEPTED' }),
    event('verdict', { status: 'BLOCKED' }),
  ];
  const expected = { runs: 3, ACCEPTED: 1, REJECTED: 1, NOT_EARNED: 0, BLOCKED: 1, total: 510, accepted: 1, perAccepted: 510, checkMs: 20, released: 1, rolledBack: 1 };
  events.push({ run: 2, stage: 'release' }, { run: 2, stage: 'rollback' });
  assert.deepEqual(summary(reports, { released: 1, rolledBack: 1 }), expected);
  assert.deepEqual(recount(events), expected);
  assert.equal(recount([event('maker', { cents: null }), event('verdict', { status: 'ACCEPTED' })]).perAccepted, null);
});
test('a run without a verdict counts as unfinished and makes the cost unknown', () => {
  const events = [{ run: 1, task: 'T1', stage: 'maker', cents: 40 }, { run: 2, task: 'T1', stage: 'maker', cents: 40 }, { run: 2, task: 'T1', stage: 'verdict', status: 'ACCEPTED' }];
  const { runs, NOT_EARNED, total } = recount(events);
  assert.deepEqual({ runs, NOT_EARNED, total }, { runs: 2, NOT_EARNED: 1, total: null });
});
