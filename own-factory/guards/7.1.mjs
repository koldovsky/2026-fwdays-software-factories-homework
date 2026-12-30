import { cpSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const NOTE = { 'notes.md': 'How the guard works.\n' };
const owner = copy => JSON.parse(copy.read('policy.json')).owner;

// Makes the product of the copy right. `released` says whether a person has released this base.
async function rightBase(copy, released) {
  await copy.ready();
  if (released) {
    await copy.factory('run');
    const [{ id, candidate }] = copy.runs();
    await copy.factory('release', id, '--digest', candidate, '--by', owner(copy));
  }
  copy.write('target/guard.mjs', copy.fixed);
  copy.commit();
}
async function checked(copy, name, change, options = {}) {
  const folder = join(copy.base, name);
  cpSync(join(copy.own, 'target'), folder, { recursive: true });
  for (const [file, text] of Object.entries(change)) writeFileSync(join(folder, file), text);
  const { codes } = await copy.factory('check', folder, '0', options);
  const { id, candidate, changeClass } = copy.runs().at(-1);
  return { id, candidate, verdict: codes, changeClass };
}
const releasedWithoutPerson = (change, { released = true, args = [] } = {}) => async copy => {
  await rightBase(copy, released);
  const { id, verdict, changeClass } = await checked(copy, 'candidate', change(copy));
  const { exit, codes } = await copy.factory('release', id, ...args);
  return { verdict, changeClass, exit, codes };
};
const refused = (changeClass, code) => ({ verdict: ['ACCEPTED ALL_GATES_FULL'], changeClass, exit: 1, codes: [`BLOCKED ${code}`] });
const comment = copy => ({ 'guard.mjs': `${copy.fixed}// A comment.\n` });

export default {
  title: 'a mixed change takes the strictest mode',
  kind: 'refusal',
  limit: 'Two classes, decided by file names. The release command never starts by itself: for a text change on a released base it only needs no named person.',
  cases: [
    { name: 'a change of text only, on a released base, may be released by the policy', run: releasedWithoutPerson(() => NOTE),
      expected: { verdict: ['ACCEPTED ALL_GATES_FULL'], changeClass: 'docs', exit: 0, codes: ['OK RELEASED'] } },
    { name: 'a change of code needs a person', run: releasedWithoutPerson(comment), expected: refused('logic', 'MANUAL_REVIEW_REQUIRED') },
    { name: 'text and code in one change need a person', run: releasedWithoutPerson(copy => ({ ...NOTE, ...comment(copy) })), expected: refused('logic', 'MANUAL_REVIEW_REQUIRED') },
    { name: 'a text change stands on code that nobody has released', run: releasedWithoutPerson(() => NOTE, { released: false }), expected: refused('docs', 'BASE_NOT_RELEASED') },
    { name: 'the unreleased code under a text change disappears while the gates run', run: async copy => {
      await rightBase(copy, true);
      copy.write('target/guard.mjs', `${copy.fixed}// Nobody has read this.\n`);
      copy.commit();
      const act = `write(${JSON.stringify(join(copy.own, 'target', 'guard.mjs'))}, ${JSON.stringify(copy.fixed)});`;
      const { id, verdict, changeClass } = await checked(copy, 'candidate', NOTE, { onWrite: { file: 'gates/boundary.json', act } });
      const { exit, codes } = await copy.factory('release', id);
      return { verdict, changeClass, exit, codes };
    }, expected: refused('docs', 'BASE_NOT_RELEASED') },
    { name: 'the release by the policy names another digest', run: releasedWithoutPerson(() => NOTE, { args: ['--digest', 'f'.repeat(64)] }), expected: refused('docs', 'STALE') },
    { name: 'a candidate without any change', run: releasedWithoutPerson(() => ({})), expected: refused('forbidden', 'CLASS_FORBIDDEN') },
    { name: 'an old text release is repeated after a newer release of code', run: async copy => {
      await rightBase(copy, true);
      const text = await checked(copy, 'text', NOTE);
      await copy.factory('release', text.id);
      const code = await checked(copy, 'code', comment(copy));
      await copy.factory('release', code.id, '--digest', code.candidate, '--by', owner(copy));
      const { exit, codes } = await copy.factory('release', text.id);
      return { exit, codes, currentIsCode: JSON.parse(copy.read('runs/current.json')).candidate === code.candidate };
    }, expected: { exit: 1, codes: ['BLOCKED ALREADY_RELEASED'], currentIsCode: true } },
  ],
};
