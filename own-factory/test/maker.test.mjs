import test from 'node:test';
import assert from 'node:assert/strict';
import { FILE_TOOLS, makerArgs, readStream } from '../lib/maker.mjs';

const use = (id, name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
const answer = (id, content, is_error) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] } });

test('tool calls and refusals come from the stream', () => {
  const run = readStream([
    { type: 'system', subtype: 'init', tools: FILE_TOOLS },
    use('1', 'Read', { file_path: '/w/task.md' }), answer('1', 'text'),
    use('2', 'Read', { file_path: '/etc/hosts' }), answer('2', 'outside', true),
    { type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.0213 },
  ]);
  assert.deepEqual(run.calls.map(call => [call.name, call.input.file_path, call.refused]),
    [['Read', '/w/task.md', false], ['Read', '/etc/hosts', true]]);
  assert.equal(run.ok, true);
  assert.equal(run.costCents, 3);
});
test('a session without a result is not a success, and its cost is unknown', () => {
  const run = readStream([{ type: 'system', subtype: 'init', tools: FILE_TOOLS }]);
  assert.equal(run.ok, false);
  assert.equal(run.costCents, null);
});
test('a session that ended on the money cap is not a success, and its cost is known', () => {
  const run = readStream([{ type: 'result', subtype: 'error_max_budget_usd', is_error: true, total_cost_usd: 2.01 }]);
  assert.equal(run.ok, false);
  assert.equal(run.costCents, 201);
});
test('the maker gets file tools only, and nobody can approve more', () => {
  const args = makerArgs({ model: 'm', capCents: 200 });
  const value = flag => args[args.indexOf(flag) + 1];
  assert.ok(args.includes('--restricted'));
  assert.equal(value('--tools'), 'Read,Edit,Write,Glob,Grep');
  assert.equal(value('--permission-prompts'), 'none');
  assert.equal(value('--max-budget-usd'), '2.00');
});
