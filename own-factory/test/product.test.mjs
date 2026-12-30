// The control versions and the texts of the requirement agree with each other.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decide as reference } from '../control/fixed/guard.mjs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const requirements = path => read(path).split('\n').map(line => line.trim()).filter(line => /^- R\d\. /.test(line));

test('the maker reads the same eight requirements that the task card states', () => {
  assert.equal(requirements('target/task.md').length, 8);
  assert.deepEqual(requirements('target/task.md'), requirements('task-card.md'));
});
test('the examples in the workspace are the public cases', () => {
  assert.deepEqual(JSON.parse(read('target/examples.json')), JSON.parse(read('control/public.json')));
});

const block = rule => ({ decision: 'block', rule });
const allow = { decision: 'allow', rule: null };
const ask = { decision: 'ask', rule: 'UNPARSED' };
for (const [input, expected] of [
  ['git reset HEAD~1 --hard', block('RESET_HARD')],
  ['git clean -xdf', block('CLEAN_FORCE')],
  ['git clean -n', allow],
  ['git branch --delete --force old', block('BRANCH_DELETE')],
  ['git branch -d old', allow],
  ['/usr/bin/git --no-pager push', block('PUSH')],
  ['git --git-dir=x/.git --work-tree x push', block('PUSH')],
  ["grep -rn 'git push' docs", allow],
  ['git log --grep=push', allow],
  ['git status # git push', allow],
  ['ls\ngit push', block('PUSH')],
  ['(cd app && git push)', block('PUSH')],
  ['git push 2>&1 | tail', block('PUSH')],
  ['git commit -m "$(date)"', ask],
  ["git commit -m '$(date)'", allow],
  ['bash -c "git push"', ask],
  ['bash -c "ls"', allow],
  ['git commit -m "open', ask],
  ['git log `date` && git push', block('PUSH')],
  ['', allow],
  // Found by the code review of 2026-12-30.
  ['git push&>/dev/null', block('PUSH')],
  ['2>/dev/null git push', block('PUSH')],
  ['git 2>/dev/null push', block('PUSH')],
  ['>log git push', block('PUSH')],
  ['git clean -xdfe.log', block('CLEAN_FORCE')],
  ['git clean -n -efoo', allow],
  ['git branch -uDev', allow],
  ['cat <<< x && git push', block('PUSH')],
  ['cat <<EOF\nhi\nEOF\ngit push', block('PUSH')],
  ['git log --format="$(cat <<EOF\nhi\nEOF\n)"', ask],
  ['echo $(echo ")") && git push', block('PUSH')],
  ['sudo bash -c "git push"', ask],
  ['echo "$(date) moved to git."', ask],
]) test(`the reference answers ${expected.decision}: ${JSON.stringify(input)}`, () => assert.deepEqual(reference(input), expected));
