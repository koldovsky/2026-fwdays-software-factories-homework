// The checks of BOOK-01: structure rules S1 to S4 of the text, then public and holdout JSON
// cases compared by exact value. S1 to S4 are maintainability rules, not isolation. In a Node.js
// candidate, what the parser states about imports and exports decides S1 and S2; the patterns add
// the forms of the text, which count inside comments too, and S3 is matched by patterns only.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { judgeCases as runSuite, loadCases, runInputs } from '../lib/json-cases.mjs';

// Texts that did not parse. The image of a container may hold a newer Node.js, which could still
// load one, and then S1 and S2 were never decided: such a candidate does not pass.
const unparsed = new Set();

// Another adapter runs its own form of the file against the same cases, through the same judge.
const FILES = { python: 'booking.py' };
const judgeCases = options => {
  const file = FILES[options.adapter] ?? options.file;
  const judged = runSuite({ ...options, file });
  if (judged.failure || unparsed.size === 0 || !unparsed.has(readFileSync(join(options.candidateDir, file), 'utf8'))) return judged;
  return { ...judged, failure: { reason: 'CANDIDATE_FAILED', detail: 'the candidate does not parse as a module' } };
};

const folder = fileURLToPath(new URL('.', import.meta.url));
const REASONS = [null, 'OVERLAP', 'INVALID_REQUEST', 'INVALID_INTERVAL', 'INVALID_EXISTING'];

function caseProblem({ args, expected }) {
  if (args.length !== 2) return 'args must be [request, existing]';
  const valid = isDeepStrictEqual(Object.keys(expected ?? {}).sort(), ['accepted', 'conflictIds', 'reason']) &&
    typeof expected.accepted === 'boolean' && REASONS.includes(expected.reason) &&
    Array.isArray(expected.conflictIds) && expected.conflictIds.every(id => typeof id === 'string');
  return valid ? null : 'expected must be {accepted, reason, conflictIds}';
}

// Read again at each use; the engine compares the control digest once more after the check.
const suite = () => loadCases(folder, caseProblem);

const MAX_LINES = 150;
// These patterns run in the controller over candidate text, so none of them may take more than a
// moment: no two whitespace runs stand side by side and a brace list has a bounded length.
// S1: import statements, require and re-exports. The word "require (" in prose is not a call.
const IMPORTS = [
  /(?<![\w$.'"`])import\b\s*(?:[\w$]+\s*(?:,\s*)?)?(?:(?:\{[^}]{0,4000}\}|\*\s*as\s+[\w$]+)\s*)?(?:from\s*)?['"]/g,
  /\brequire\(|\brequire\s*\(\s*['"`]/g,
  /\bexport\s*(?:\*(?:\s*as\s+[\w$]+)?|\{[^}]{0,4000}\})\s*from\s*['"]/g
];
// S2: an export statement is one that starts a statement; only these two forms are allowed.
const EXPORT = /export\b(?<=(?:^|[;}]|\*\/)[^\S\n]*export)/gm;
const ALLOWED_EXPORT = /^export\s+(?:function|const)\s+decideBooking\b|^export\s*\{\s*decideBooking\s*(?:,\s*)?\}(?!\s*from\b)/;
// S3: the forms listed in the text.
const FORMS = [
  /\bprocess\??\.[A-Za-z_$]/g, /\bfetch\s*\(/g, /\bDate\.now\b/g, /\bDate\s*\(\s*\)/g, /\bMath\.random\b/g,
  /\bsetTimeout\b/g, /\bsetInterval\b/g, /\beval\s*\(/g, /\bFunction\s*\(/g, /\bimport\s*\(/g
];

const lineOf = (text, index) => text.slice(0, index).split('\n').length;

// What the parser of Node.js states about a text as a module, without running it: how many other
// modules it asks for and, when it asks for none, the names it exports.
const PARSER = `
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
let found = { parsed: false };
let module;
try { module = new vm.SourceTextModule(readFileSync(0, 'utf8')); } catch (error) { if (error.name !== 'SyntaxError') throw error; }
if (module) {
  const imports = (module.moduleRequests ?? module.dependencySpecifiers).length;
  let names = null;
  if (imports === 0) {
    await module.link(() => { throw new Error('nothing to link'); });
    names = Reflect.ownKeys(module.namespace).filter(name => typeof name === 'string');
  }
  found = { parsed: true, imports, names };
}
process.stdout.write(JSON.stringify(found));
`;
const PARSER_ARGS = ['--permission', '--experimental-vm-modules', '--input-type=module', '-e', PARSER];

const isFacts = found => found?.parsed === false || (found?.parsed === true && Number.isInteger(found.imports) &&
  (found.imports === 0 ? Array.isArray(found.names) && found.names.every(name => typeof name === 'string') : found.names === null));

// The facts, or null for a text that does not parse. Without an answer of the parser there is no
// verdict. A byte order mark is not part of the module that is loaded.
function factsOf(text) {
  const run = spawnSync(process.execPath, PARSER_ARGS,
    { input: text.replace(/^\uFEFF/, ''), encoding: 'utf8', env: {}, timeout: 30000, windowsHide: true });
  let found = null;
  try { if (run.status === 0) found = JSON.parse(run.stdout); } catch { /* refused below */ }
  if (!isFacts(found)) throw new Error('the parser of Node.js did not answer');
  return found.parsed ? found : null;
}

function breachesOf(text) {
  const found = [];
  const add = (rule, patterns) => {
    for (const pattern of patterns) for (const match of text.matchAll(pattern)) found.push({ rule, line: lineOf(text, match.index) });
  };
  // A fact of the parser has no line: the line of the last such word is named, and only where no
  // pattern has named a line for the rule.
  const fact = (rule, word) => {
    if (found.some(breach => breach.rule === rule)) return;
    found.push({ rule, line: lineOf(text, Math.max(0, ...[...text.matchAll(word)].map(match => match.index))) });
  };
  const facts = factsOf(text);
  if (!facts) unparsed.add(text);
  add('S1', IMPORTS);
  if (facts && facts.imports > 0) fact('S1', /\b(?:import|from)\b/g);
  for (const match of text.matchAll(EXPORT)) {
    if (!ALLOWED_EXPORT.test(text.slice(match.index))) found.push({ rule: 'S2', line: lineOf(text, match.index) });
  }
  // A file without the entry does not load, so what passes exports exactly this one name.
  if (facts?.names?.some(name => name !== 'decideBooking')) fact('S2', /\bexport\b/g);
  add('S3', FORMS);
  if (text.replace(/\n$/, '').split('\n').length > MAX_LINES) found.push({ rule: 'S4', line: MAX_LINES + 1 });
  return found;
}

// The same rules for the Python form of the file, by the same kind of textual match.
// S1: import statements and the function behind them. A line that is only a comment holds none.
const PYTHON_IMPORTS = [/^(?![ \t]*#)(?:[^\n]*[;:])?[ \t]*(?:import[ \t]+[\w.]|from[ \t]+[\w.]+[ \t]+import\b)/gm, /\b__import__\b/g];
// S2: what a module exports is its public names, so every top-level name but the one asked for
// starts with "_".
const PYTHON_NAMES = [/^(?:async[ \t]+def|def|class)[ \t]+([A-Za-z]\w*)/gm, /^([A-Za-z]\w*)[ \t]*(?::[^=\n]{0,200})?=(?!=)/gm];
// S3: files, the clock, chance, waiting, processes and code made from text.
const PYTHON_FORMS = [
  /(?<![\w.])(?:open|eval|exec|compile|input|breakpoint|globals)\s*\(/g, /\b(?:os|sys|subprocess|socket|random)\.[A-Za-z_]/g,
  /\.(?:now|utcnow|today)\s*\(/g, /\btime\.time\b/g, /\bsleep\s*\(/g, /\burlopen\s*\(/g
];

function pythonBreachesOf(source) {
  // Python skips a byte order mark, so the rules must not see one before the first statement.
  const text = source.replace(/^\uFEFF/, '');
  const found = [];
  const add = (rule, patterns, wanted = () => true) => {
    for (const pattern of patterns) {
      for (const match of text.matchAll(pattern)) if (wanted(match)) found.push({ rule, line: lineOf(text, match.index) });
    }
  };
  add('S1', PYTHON_IMPORTS);
  add('S2', PYTHON_NAMES, match => match[1] !== 'decideBooking');
  add('S3', PYTHON_FORMS);
  if (text.replace(/\n$/, '').split('\n').length > MAX_LINES) found.push({ rule: 'S4', line: MAX_LINES + 1 });
  return found;
}

const STRUCTURE_RULES = ['S1', 'S2', 'S3', 'S4'];

export function coverage() {
  const covered = Object.fromEntries(STRUCTURE_RULES.map(rule => [rule, [rule]]));
  for (const { id, rule } of suite().flatMap(group => group.cases)) (covered[rule] ??= []).push(id);
  return covered;
}

const pythonInspection = files => ({ breaches: [...files.values()].flatMap(pythonBreachesOf), checked: STRUCTURE_RULES });

export function inspect(files) {
  // A candidate is one file in one language.
  if ([...files.keys()].some(path => path.endsWith('.py'))) return pythonInspection(files);
  return { checked: STRUCTURE_RULES, breaches: [...files.values()].flatMap(breachesOf) };
}

export function judge(options) {
  return judgeCases({ ...options, suite: suite(), file: 'booking.mjs', entry: 'decideBooking' });
}

// What a finding of the clean-context review holds here. It is part of the reviewer's instruction.
export const FINDING = 'In every finding "input" is the JSON array [request, existing], the two arguments of decideBooking; '
  + '"expected" is the object {"accepted", "reason", "conflictIds"} that the requirement asks for that input; "rule" is the id '
  + 'of one rule of the requirement, such as "R3"; "line" is a line number of booking.mjs. Only inputs that the requirement '
  + 'covers count: no repeated ids in existing, and no existing bookings of one room that overlap each other.';

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isTime = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/.test(value) &&
  !Number.isNaN(Date.parse(value)) && `${new Date(value).toISOString().slice(0, 16)}Z` === value;

// What the requirement says nothing about, or null. A broken record is covered: it is refused.
function uncovered(existing) {
  if (!Array.isArray(existing)) return null;
  const records = existing.filter(isRecord);
  const ids = records.map(record => record.id).filter(id => typeof id === 'string');
  if (new Set(ids).size !== ids.length) return 'existing repeats an id';
  const slots = records.filter(({ roomId, start, end }) => typeof roomId === 'string' && isTime(start) && isTime(end) && start < end);
  const overlaps = slots.some((one, index) => slots.slice(index + 1)
    .some(other => other.roomId === one.roomId && one.start < other.end && other.start < one.end));
  return overlaps ? 'existing bookings of one room overlap' : null;
}

// These failures are the candidate's own: it gave no answer where the reference gave one.
const NO_ANSWER = ['TIMEOUT', 'ACCESS_DENIED', 'CANDIDATE_FAILED'];

// Repeats one finding of a reviewer. It is confirmed whenever its input is covered by the
// requirement and the candidate answers it otherwise than the reference version, whatever the
// reviewer wrote as the expected answer or the rule: a mistake in those words must not hide a
// real difference. `asExpected` says whether the reviewer also gave the answer of the reference
// and a rule that has a case. The answers are compared here, in the controller; a finding is data and nothing else.
export function reproduce({ candidateDir, referenceDir, finding, timeoutMs, isolation }) {
  const disputed = (why, more = {}) => ({ outcome: 'DISPUTED', why, ...more });
  const { input, rule, expected } = finding;
  if (!Array.isArray(input) || input.length !== 2) return disputed('the input is not the two arguments of the function');
  const outside = uncovered(input[1]);
  if (outside) return disputed(`outside the requirement: ${outside}`);
  const run = folder => runInputs({
    candidatePath: join(folder, 'booking.mjs'), entry: 'decideBooking', inputs: [input], timeoutMs,
    isolation: isolation === 'node-permission' ? isolation : { ...isolation, snapshot: folder }
  });
  // The reference runs first: if it cannot run, this place is at fault and nothing is concluded.
  const reference = run(referenceDir);
  if (reference.failure) return { failure: reference.failure };
  const [right] = reference.results;
  if (!Object.hasOwn(right, 'value')) return disputed('the reference version gives no answer for this input');
  let candidate = run(candidateDir);
  // A slow machine must not make a defect: silence by time counts only when it repeats.
  if (candidate.failure?.reason === 'TIMEOUT') candidate = run(candidateDir);
  if (candidate.failure && !NO_ANSWER.includes(candidate.failure.reason)) return { failure: candidate.failure };
  const [found] = candidate.failure ? [{ noAnswer: candidate.failure.reason }] : candidate.results;
  const answer = Object.hasOwn(found, 'value') ? found.value : found;
  const asExpected = isDeepStrictEqual(right.value, expected) && !caseProblem({ args: input, expected }) &&
    suite().some(group => group.cases.some(item => item.rule === rule));
  const both = { reference: right.value, candidate: answer, asExpected };
  if (Object.hasOwn(found, 'value') && isDeepStrictEqual(found.value, right.value)) {
    return disputed('the candidate answers as the reference version does', both);
  }
  const words = asExpected ? '' : '; the expected answer or the rule that the reviewer wrote is wrong';
  return { outcome: 'CONFIRMED', why: `the candidate does not answer as the reference version does${words}`, ...both };
}
