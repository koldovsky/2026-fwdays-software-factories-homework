import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { git, head } from '../workspace/git.mjs';
import { read, save } from '../workspace/files.mjs';
import { directory } from '../verification/control.mjs';
import { candidateSource } from '../verification/search/adapter.mjs';
import { ensure } from '../verification/gates.mjs';

// Початковий список показує всі завантажені повідомлення без пошукового поля.
const starter = [
  'export function evaluate({ messages, steps }) {',
  '  const rows = messages.filter(m => m.loaded && m.chat === "A").map(m => [m.id, m.text, []]);',
  '  return steps.map(() => ({ rows, count: null, empty: false, scope: "loaded" }));',
  '}', '',
].join('\n');
const regression = [
  'import assert from "node:assert/strict";',
  'import { evaluate } from "./search.mjs";',
  'const messages = ["Перший", "Другий"].map((text, id) => ({ text, id, loaded: true, chat: "A", role: "user" }));',
  'const [view] = evaluate({ messages, steps: [""] });',
  'assert.deepEqual(view.rows, [[0, "Перший", []], [1, "Другий", []]]);',
  'assert.equal(view.count, null);',
  'console.log("REG-001 PASSED");', '',
].join('\n');

export const testCommand = [process.execPath, 'regression.mjs'];

export function createTrainingBase(runId, previous) {
  const repository = directory(['logs', 'training', runId], true);
  if (previous) {
    const old = directory(['logs', 'training', previous.runId]);
    git(repository, ['clone', '--no-local', '--no-checkout', '--', old, '.']);
    git(repository, ['remote', 'remove', 'origin']);
    git(repository, ['checkout', '--detach', previous.baseSha]);
    ensure(head(repository) === previous.baseSha, 'Базовий коміт змінився.');
    return { repository, baseSha: previous.baseSha };
  }
  save(join(repository, 'search.mjs'), starter);
  save(join(repository, 'regression.mjs'), regression);
  git(repository, ['init', '--initial-branch=main']);
  git(repository, ['add', '--', 'search.mjs', 'regression.mjs']);
  git(repository, ['-c', 'user.name=Factory', '-c', 'user.email=demo@example.invalid',
    'commit', '-m', 'Training chat before search']);
  return { repository, baseSha: head(repository) };
}

export function publicFeedback(feedback) {
  ensure(feedback?.criterion === 'AC-001' && feedback.actual === 1 && feedback.expected === 3,
    'Потрібен перевірений публічний відгук про регістр.');
  return { criterion: 'AC-001', actual: 1, expected: 3, hint: 'Перевірити порівняння без урахування регістру.' };
}

export function trainingCode(variant) {
  return candidateSource(variant) + '\nexport { evaluate };\n';
}

// Фіксована поведінка тестового адаптера. Не передаємо йому Bundle, звіти або еталони.
export function developer(source, feedback) {
  if (feedback) feedback = publicFeedback(feedback);
  const path = join(source, 'search.mjs');
  read(path);
  const variant = feedback ? 'fixed' : 'defect';
  writeFileSync(path, trainingCode(variant));
  return { role: 'Developer', simulated: true, variant, feedback: feedback ?? null, changed: ['search.mjs'] };
}

export function simulatedRole(role) {
  const note = role === 'QA' ? 'Імітація дослідницького тестування. Браузер не запускали.'
    : 'Імітація рев’ю. Незалежний рев’юер код не оцінював.';
  return { role, simulated: true, status: 'PASSED', note };
}
