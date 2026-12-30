import { cpSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const releasedWithoutPerson = change => async copy => {
  // The product is already right, so the only question is who has to look at the change.
  copy.write('target/guard.mjs', copy.fixed);
  const folder = join(copy.base, 'candidate');
  cpSync(join(copy.own, 'target'), folder, { recursive: true });
  for (const [name, text] of Object.entries(change(copy))) writeFileSync(join(folder, name), text);
  await copy.ready();
  const verdict = (await copy.factory('check', folder, '0')).codes;
  const [{ id, changeClass }] = copy.runs();
  const { exit, codes } = await copy.factory('release', id);
  return { verdict, changeClass, exit, codes };
};
const verdict = ['ACCEPTED ALL_GATES_FULL'];
const manual = { verdict, changeClass: 'logic', exit: 1, codes: ['BLOCKED MANUAL_REVIEW_REQUIRED'] };

export default {
  title: 'a mixed change takes the strictest mode',
  kind: 'refusal',
  limit: 'Two classes, decided by file names. The release command never starts by itself: for a text change it only needs no named person.',
  cases: [
    { name: 'a change of text only may be released by the policy', run: releasedWithoutPerson(() => ({ 'notes.md': 'How the guard works.\n' })),
      expected: { verdict, changeClass: 'docs', exit: 0, codes: ['OK RELEASED'] } },
    { name: 'a change of code needs a person', run: releasedWithoutPerson(copy => ({ 'guard.mjs': `${copy.fixed}// A comment.\n` })), expected: manual },
    { name: 'text and code in one change need a person', run: releasedWithoutPerson(copy => ({ 'notes.md': 'How the guard works.\n', 'guard.mjs': `${copy.fixed}// A comment.\n` })), expected: manual },
  ],
};
