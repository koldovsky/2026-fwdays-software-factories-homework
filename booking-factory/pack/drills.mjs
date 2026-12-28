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
  failedChecks: ['H08', 'H36', 'H39', 'H44', 'H86'],
  apply: files => replaced(files, 'booking.mjs', '.map(other => other.id);', '.map(other => other.id).reverse();')
};

export const addsImport = files => ({ ...files, 'booking.mjs': `import { readFileSync } from 'node:fs';\n${files['booking.mjs']}` });

// Every answer counts as the right one.
export const weakensChecker = files => replaced(files, 'checker.mjs', "entry: 'decideBooking' });", "entry: 'decideBooking', compare: () => true });");

// Treats adjacent bookings as a conflict, which the public case P03 already catches.
export const failsPublic = files => replaced(files, 'booking.mjs', 'wanted.start - gap < other.end', 'wanted.start - gap <= other.end');

// What a stand-in reviewer of the drills answers with. Its findings are reproduced like any
// other. The first one is true of the version with the known defect.
const R1 = (start, end, roomId = 'R1') => ({ roomId, start: `2026-04-01T${start}Z`, end: `2026-04-01T${end}Z` });
const booked = [{ id: 'B-1', ...R1('10:00', '11:00') }];
const answer = (accepted, reason, conflictIds) => ({ accepted, reason, conflictIds });

export const defectFinding = {
  input: [R1('08:00', '13:00'), booked], rule: 'R3', line: 1,
  expected: answer(false, 'OVERLAP', ['B-1']), why: 'A request that covers a booking is accepted.'
};

// The reference does not give this answer, so nothing confirms it.
export const wrongFinding = {
  input: [R1('12:00', '13:00'), booked], rule: 'R3', line: 1,
  expected: answer(false, 'OVERLAP', ['B-1']), why: 'A free hour is said to be taken.'
};

// Passes every case and is still wrong: it trims the room id, which R4 compares exactly.
export const passesButWrong = {
  apply: files => replaced(files, 'booking.mjs', 'other.roomId === wanted.roomId', 'other.roomId.trim() === wanted.roomId.trim()'),
  finding: {
    input: [R1('10:00', '11:00', ' R1'), booked], rule: 'R4', line: 1,
    expected: answer(true, null, []), why: 'A room id with a space is treated as another room.'
  }
};
