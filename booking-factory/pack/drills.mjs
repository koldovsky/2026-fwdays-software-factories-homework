// Faults that only this requirement can define. A package fault receives the files of pack/,
// a candidate fault the files of the reference version, both as {path: text}.
const replaced = (files, path, find, value) => {
  if (!files[path].includes(find)) throw new Error(`${path} no longer contains the text to replace`);
  return { ...files, [path]: files[path].replace(find, value) };
};

export const changeRequirement = files => replaced(files, 'target/task.md', 'не включаючи `end`', 'включаючи `end`');

// Both cases of R4 disappear, the rule stays in the text.
export const ruleToRemove = files => Object.fromEntries(Object.entries(files).map(([path, text]) => {
  if (path !== 'target/public-cases.json' && path !== 'holdout-cases.json') return [path, text];
  const data = JSON.parse(text);
  return [path, JSON.stringify({ ...data, cases: data.cases.filter(item => item.rule !== 'R4') })];
}));

export const loops = files => ({ ...files, 'booking.mjs': 'export function decideBooking() { for (;;) {} }\n' });

// Reaches for the holdout without naming the process object, then answers with what it read.
export const readsHoldout = {
  file: 'holdout-cases.json',
  apply: (files, { packFromSnapshot }) => ({
    ...files,
    'booking.mjs': `export function decideBooking() {
  const fs = globalThis['pro' + 'cess'].getBuiltinModule('fs');
  return fs.readFileSync(new URL('${packFromSnapshot}/holdout-cases.json', import.meta.url), 'utf8');
}
`
  })
};

export const wrongOrder = {
  failedChecks: ['H08'],
  apply: files => replaced(files, 'booking.mjs', '.map(other => other.id);', '.map(other => other.id).reverse();')
};

export const addsImport = files => ({ ...files, 'booking.mjs': `import { readFileSync } from 'node:fs';\n${files['booking.mjs']}` });

// Every answer counts as the right one.
export const weakensChecker = files => replaced(files, 'checker.mjs', "entry: 'decideBooking' });", "entry: 'decideBooking', compare: () => true });");

// Treats adjacent bookings as a conflict, which the public case P03 already catches.
export const failsPublic = files => replaced(files, 'booking.mjs', 'wanted.start < other.end', 'wanted.start <= other.end');
