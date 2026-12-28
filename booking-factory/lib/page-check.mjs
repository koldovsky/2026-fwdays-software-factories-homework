// The recount of the page: are its numbers and its answer right? It shares no code with the page
// builder or with the price. It lists the ledgers itself, so that a record the builder forgot is
// missed here, computes a fixed set of totals and the answer of the first screen with its own
// arithmetic, and reads every number of the page on disk back against the record it names.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  Refusal, controlDigest, coveredFiles, factoryDigest, isHex, isObject, isRelativePath, oneLine, readJson, readVersions, treeDigest, versionFiles, walk
} from './control.mjs';

const mismatch = what => new Refusal('PAGE_MISMATCH', oneLine(what));
const differs = (where, page, records) => mismatch(`${where}: the page shows "${page}", the records give "${records}"`);
const invalid = what => new Refusal('RECORD_INVALID', what);

function load(root, file) {
  try { return readJson(join(root, file)); } catch { throw invalid(`${file}: not readable`); }
}

// <name>-1.json, <name>-2.json, ... of one folder, without gaps.
function list(root, folder, name) {
  if (!existsSync(join(root, folder))) return [];
  const numbers = readdirSync(join(root, folder))
    .filter(file => file.startsWith(`${name}-`) && file.endsWith('.json'))
    .map(file => Number(file.slice(name.length + 1, -5)))
    .sort((left, right) => left - right);
  return numbers.map((number, index) => {
    if (number !== index + 1) throw invalid(`${folder}: ${name} records are not numbered without gaps`);
    const file = `${folder}/${name}-${number}.json`;
    const data = load(root, file);
    if (data === null || typeof data !== 'object') throw invalid(`${file}: not a record`);
    return { number, file, data };
  });
}

// Its own check of the fields of a review record that the recount reads, before it reads them.
function reviewRecords(root) {
  const fits = (value, check) => value === undefined || check(value);
  const listOf = check => value => Array.isArray(value) && value.every(check);
  const finding = found => isObject(found) && ['CONFIRMED', 'DISPUTED', 'NOT_REPEATED'].includes(found.outcome);
  const refutation = one => isObject(one) && isHex(one.candidateDigest) && isHex(one.controlDigest);
  const records = list(root, 'proof/review', 'call');
  for (const { file, data } of records) {
    if (!fits(data.findings, listOf(finding)) || !fits(data.risks, listOf(risk => typeof risk === 'string')) ||
      !fits(data.dropped, count => Number.isInteger(count) && count >= 0) || !fits(data.settledUnder, isHex) ||
      !fits(data.refutes, listOf(refutation))) {
      throw invalid(`${file}: its findings, risks, dropped, settledUnder or refutes are not of the recorded form`);
    }
  }
  return records;
}

const elapsed = data => Date.parse(data.finishedAt) - Date.parse(data.startedAt);
const inSeconds = ms => {
  if (!Number.isFinite(ms)) throw invalid('a time of a record is missing');
  return `${(ms / 1000).toFixed(3)} с`;
};

const ANSWERS = {
  blocked: '✖ Ні: пакет або рушій не погоджено',
  altered: '✖ Ні: файли в released/ не збігаються із записом релізу',
  none: '… Кандидата ще немає',
  outdated: '… Поки ні: вердикт лише за попередніми правилами',
  refused: '✖ Ні: кандидата не прийнято за чинними правилами',
  defect: '✖ Ні: REVIEW_FOUND_DEFECT, рев’ю підтвердило дефект',
  review: '… Потрібне рев’ю або записане рішення без нього',
  released: '✔ Уже випущено, чинні правила виконує',
  permitted: '✔ Дозволено, чекає release',
  free: '✔ Перешкод немає, рішення за людиною'
};

const optional = (root, file) => existsSync(join(root, file)) ? load(root, file) : null;

// Whether released/ holds other bytes than those of the last finished release.
function altered(root, digest) {
  const paths = load(root, 'pack/policy.json')?.editablePaths ?? [];
  const inside = path => paths.some(entry => entry.endsWith('/') ? path.startsWith(entry) : path === entry);
  const folder = join(root, 'released');
  const all = walk(folder);
  const entries = all.filter(entry => inside(entry.path));
  return all.some(entry => !inside(entry.path) && !/^release-\d+\.json$/.test(entry.path)) || !entries.every(entry => entry.regular) ||
    treeDigest(new Map(entries.map(({ path }) => [path, readFileSync(join(folder, path))]))) !== digest;
}

// Whether a recorded review confirmed a defect of the candidate, whether one of them is a review
// by the current setup of a reviewer that has found the known defect, whether, without one,
// something bars the command of the human, and whether what a permission names still stands.
// `reviewer` is the digest of the current setup, which the caller gives.
function reviewed(root, digest, reviewer) {
  const numbered = reviewRecords(root);
  const all = numbered.map(item => item.data);
  // A damaged waiver, without the words of the human, does not stand.
  const waiver = given => typeof given.waived === 'string' && given.waived.trim() !== '';
  if (all.length === 0) return { confirmed: false, valid: false, barred: false, stands: given => given?.waived !== undefined && waiver(given) };
  const records = all.filter(data => data.state === 'FINISHED' || data.findings?.length);
  const policy = load(root, 'pack/policy.json');
  const files = coveredFiles(root);
  const inside = path => policy.editablePaths.some(entry => entry.endsWith('/') ? path.startsWith(entry) : path === entry);
  const task = treeDigest(new Map([...files].filter(([path]) => path.startsWith('pack/target/'))
    .map(([path, bytes]) => [path.slice('pack/target/'.length), bytes])));
  const bad = readVersions(root, files).find(version => version.demo && version.expect.verdict === 'REJECTED');
  const defect = treeDigest(new Map([...versionFiles(files, bad)].filter(([path]) => inside(path))));
  const current = data => data.targetDigest === task && data.requirement === policy.requirement &&
    reviewer !== null && data.reviewerDigest === reviewer;
  const found = new Set(records.filter(data => data.kind === 'known-defect' && data.result === 'QUALIFIED' &&
    data.candidateDigest === defect && current(data)).map(data => data.reviewerDigest));
  const mine = records.filter(data => data.candidateDigest === digest);
  // A confirmation of an earlier control package is repeated by `allow`, whose result stands.
  const control = controlDigest(root);
  const pending = mine.some(data => data.findings?.some(finding => finding?.outcome === 'NOT_REPEATED'));
  const lost = all.some(data => data.dropped > 0 && data.requirement === policy.requirement &&
    (data.requirementVersion ?? 1) === policy.requirementVersion);
  // Findings that were written and not repeated yet leave the review open.
  const calls = pending ? [] : numbered.filter(({ data }) => data.candidateDigest === digest && data.state === 'FINISHED' &&
    data.kind === 'candidate' && data.result === 'NO_CONFIRMED_DEFECT' && current(data) && found.has(data.reviewerDigest))
    .map(item => item.number);
  return {
    // No command is printed while findings wait to be repeated, or while a finding of this version
    // of the requirement was not kept and no review is valid.
    barred: pending || lost,
    confirmed: mine.some(data => (data.settledUnder ?? data.controlDigest) === control && Array.isArray(data.findings) &&
      data.findings.some(finding => finding?.outcome === 'CONFIRMED')) ||
      all.some(data => data.refutes?.some(one => one.candidateDigest === digest && one.controlDigest === control)),
    valid: calls.length > 0,
    stands: given => !pending && (given?.waived !== undefined ? waiver(given) && !lost : calls.includes(given?.call))
  };
}

// The answer of the first screen, and the file of the record its verdict is taken from.
function decision(root, candidate, releases, reviewer) {
  const control = controlDigest(root);
  const approved = optional(root, 'permits/approval.json')?.controlDigest === control &&
    optional(root, 'permits/factory-approval.json')?.factoryDigest === factoryDigest(root);
  const digest = candidate?.data.candidateDigest;
  const checks = list(root, 'proof/released', 'check');
  let current = null;
  for (const item of candidate ? [candidate, ...checks] : []) {
    if (item.data.candidateDigest !== digest || item.data.controlDigest !== control) continue;
    if (current === null || item.data.finishedAt > current.data.finishedAt) current = item;
  }
  const last = releases.at(-1);
  const permission = optional(root, 'permits/release.json');
  const state = () => {
    if (!approved) return 'blocked';
    if (last && altered(root, last.data.candidateDigest)) return 'altered';
    if (!candidate) return 'none';
    if (!current) return 'outdated';
    if (current.data.verdict !== 'ACCEPTED') return 'refused';
    const review = reviewed(root, digest, reviewer);
    if (review.confirmed) return 'defect';
    if (last?.data.candidateDigest === digest) return 'released';
    if (permission?.controlDigest === control && permission.candidateDigest === digest && review.stands(permission.review)) {
      return 'permitted';
    }
    return review.valid ? 'free' : 'review';
  };
  const name = state();
  const barred = name === 'review' && reviewed(root, digest, reviewer).barred;
  // These two states show the command of the human, with the whole digest.
  return {
    answer: ANSWERS[name], currentRecord: current?.file ?? 'немає', command: name === 'free' || (name === 'review' && !barred),
    verdictFrom: (current ?? candidate)?.file ?? null
  };
}

function totals(root, reviewer) {
  const attempts = list(root, 'proof/executor', 'attempt');
  const releases = list(root, 'released', 'release').filter(item => item.data.state === 'FINISHED');
  const finished = attempts.filter(item => item.data.state === 'FINISHED');
  let [accepted, refused, notEarned, durationMs] = [0, 0, 0, 0];
  let candidate = null;
  for (const item of finished) {
    const { verdict, candidateDigest } = item.data;
    if (verdict === 'ACCEPTED') accepted += 1;
    else if (verdict === 'REJECTED') refused += 1;
    else if (verdict === 'NOT_EARNED') notEarned += 1;
    else throw invalid(`${item.file}: unknown verdict`);
    durationMs += elapsed(item.data);
    if (candidateDigest) candidate = item;
  }
  // Money: every attempt and review call of the real CLI, and every unfinished one, whose cost
  // nobody knows.
  const reviews = reviewRecords(root);
  const refuted = (candidateDigest, controlDigest) => reviews.some(({ data }) =>
    (data.refutes ?? []).some(one => one.candidateDigest === candidateDigest && one.controlDigest === controlDigest) ||
    (data.state === 'FINISHED' && data.kind === 'candidate' && data.candidateDigest === candidateDigest &&
      (data.settledUnder ?? data.controlDigest) === controlDigest &&
      data.findings?.some(finding => finding?.outcome === 'CONFIRMED')));
  let spent = 0;
  let reviewSpent = 0;
  const changes = new Set();
  const add = (sum, cost) => sum === null || !(Number.isFinite(cost) && cost > 0) ? null : sum + cost;
  for (const { data } of attempts) {
    const open = data.state !== 'FINISHED';
    if (!open && data.executor?.kind !== 'claude-code') continue;
    spent = add(spent, open ? null : data.executor.costUsd);
    if (!open && data.verdict === 'ACCEPTED' && !refuted(data.candidateDigest, data.controlDigest)) {
      changes.add(`${data.requirement} ${data.requirementVersion ?? 1}`);
    }
  }
  for (const { data } of reviews) {
    const open = data.state !== 'FINISHED';
    if (!open && data.reviewer?.kind !== 'claude-code') continue;
    const cost = open ? null : data.reviewer.costUsd;
    spent = add(spent, cost);
    reviewSpent = add(reviewSpent, cost);
  }
  const price = spent === null ? 'не визначено COST_UNKNOWN'
    : changes.size === 0 ? 'не визначено NO_ACCEPTED_CHANGES' : (spent / changes.size).toFixed(4);
  const last = releases.at(-1);
  const { answer, currentRecord, command, verdictFrom } = decision(root, candidate, releases, reviewer);
  const values = {
    attempts: String(attempts.length),
    accepted: String(accepted),
    refused: String(refused),
    notEarned: String(notEarned),
    unfinished: String(attempts.length - finished.length),
    durationMs: inSeconds(durationMs),
    reviewCalls: String(reviews.length),
    reviewUsd: reviewSpent === null ? 'не визначено COST_UNKNOWN' : reviewSpent.toFixed(4),
    spentUsd: spent === null ? 'не визначено COST_UNKNOWN' : spent.toFixed(4),
    acceptedChanges: String(changes.size),
    priceUsd: price,
    latestAttempt: candidate ? String(candidate.number) : 'немає',
    latestCandidate: candidate ? candidate.data.candidateDigest.slice(0, 12) : 'немає',
    latestVerdict: candidate ? candidate.data.verdict : 'немає',
    latestReason: candidate?.data.reason ?? 'немає',
    lastRelease: last ? String(last.number) : 'немає',
    answer,
    currentRecord
  };
  return { values, attempts, candidate, command, verdictFrom };
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
const decoded = value => value.replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => ENTITIES[name]);

const FACT = /^<a class="fact" data-rule="(field|duration|total)" data-field="([A-Za-z0-9._]+)" data-records="([A-Za-z0-9._/-]+)"(?: href="\3")? title="[^"<>]*">([^<>]*)<\/a>[,.;:!?)]*$/;

// Every fact of the page, in order. A line that claims to be one and cannot be read is refused.
function factsOf(lines) {
  return lines.flatMap((line, index) => {
    if (!line.includes('class="fact"')) return [];
    const found = FACT.exec(line);
    if (!found) throw mismatch(`line ${index + 1} of the page: a number that cannot be read`);
    const [, rule, field, records, value] = found;
    return [{ rule, field, records, value: decoded(value), line: index }];
  });
}

const DRILL_STATES = { pass: 'пройшов', fail: 'не пройшов', 'not-run-here': 'тут не запускався' };
const ISOLATIONS = { container: 'контейнер без мережі', 'node-permission': 'процес Node.js з обмеженими правами на цій машині' };

const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;

// A text as the page writes it: cut after 500 characters, hidden characters shown as marks.
const visible = value => (value.length > 500 ? `${value.slice(0, 500)}…` : value).toWellFormed()
  .replace(UNSEEN, one => `⟨U+${one.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}⟩`);

// The ways a value of a record may be written on the page.
function forms(field, value) {
  if (typeof value === 'boolean') return [value ? 'так' : 'ні'];
  if (typeof value === 'number') return [field.endsWith('Usd') ? value.toFixed(4) : String(value)];
  if (typeof value !== 'string') return [];
  if (field.endsWith('.status') && Object.hasOwn(DRILL_STATES, value)) return [DRILL_STATES[value]];
  if ((field === 'isolation' || field.endsWith('.isolation')) && Object.hasOwn(ISOLATIONS, value)) return [ISOLATIONS[value]];
  if (/^[0-9a-f]{64}$/.test(value)) return [value, value.slice(0, 12)];
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)) return [`${value.slice(0, 10)} ${value.slice(11, 19)} UTC`];
  return [visible(value)];
}

const at = (data, field) => field === '.' ? data
  : field.split('.').reduce((found, name) => found === null || typeof found !== 'object' ? undefined : found[name], data);

function checkFact(root, { rule, field, records, value }) {
  const where = `${records} ${field}`;
  if (!isRelativePath(records) || !records.endsWith('.json')) throw mismatch(`${where}: not a record`);
  if (!existsSync(join(root, records))) throw mismatch(`${where}: the record does not exist`);
  const found = at(load(root, records), field);
  const expected = rule === 'duration' ? [inSeconds(elapsed(found ?? {}))] : forms(field, found);
  if (!expected.includes(value)) throw differs(where, value, expected[0] ?? 'nothing');
}

// Each attempt is in the list of runs exactly once, with its run id, verdict and start time.
function checkRuns(lines, facts, attempts) {
  const entries = lines.flatMap((line, index) => {
    const found = /^<li class="run" data-record="([^"]*)">$/.exec(line);
    return found ? [{ file: found[1], from: index, to: lines.indexOf('</li>', index) }] : [];
  });
  if (entries.length !== attempts.length) throw differs('the list of runs', entries.length, attempts.length);
  for (const { file, data } of attempts) {
    const own = entries.filter(entry => entry.file === file);
    if (own.length !== 1) throw differs(`${file} in the list of runs`, own.length, 1);
    const [{ from, to }] = own;
    const shown = new Set(facts.filter(item => item.line > from && item.line < to && item.records === file && item.rule === 'field')
      .map(item => item.field));
    const needed = data.state === 'FINISHED' ? ['runId', 'verdict', 'startedAt'] : ['state', 'startedAt'];
    const missing = needed.filter(field => !shown.has(field));
    if (missing.length) throw mismatch(`${file} in the list of runs: no ${missing.join(', ')}`);
  }
}

// The digest the human is told to copy and the large verdict belong to the computed candidate.
function checkDecision(facts, { candidate, command, verdictFrom }) {
  const full = facts.filter(item => item.rule === 'field' && item.field === 'candidateDigest' && item.value.length === 64);
  if (full.length !== (command ? 1 : 0)) throw differs('full candidate digests', full.length, command ? 1 : 0);
  for (const { records, value } of full) {
    if (records !== candidate.file || value !== candidate.data.candidateDigest) {
      throw differs('the digest of the allow command', value, candidate.data.candidateDigest);
    }
  }
  const verdict = facts.find(item => item.rule === 'field' && item.field === 'verdict');
  if (verdictFrom !== null && verdict?.records !== verdictFrom) {
    throw differs('the first verdict', verdict?.records ?? 'nothing', verdictFrom);
  }
}

// Without the digest of the current reviewer setup no recorded review counts as current.
export function assertPageCounts(root, reviewer = null) {
  const file = join(root, 'summary.html');
  if (!existsSync(file)) throw new Refusal('PAGE_MISSING', 'summary.html');
  const lines = readFileSync(file, 'utf8').split('\n');
  const facts = factsOf(lines);
  const found = totals(root, reviewer);
  const { values, attempts } = found;
  for (const [name, value] of Object.entries(values)) {
    const shown = facts.filter(item => item.rule === 'total' && item.field === name);
    if (shown.length !== 1) throw differs(`total ${name}`, `${shown.length} values`, value);
    if (shown[0].value !== value) throw differs(`total ${name}`, shown[0].value, value);
  }
  const unknown = facts.filter(item => item.rule === 'total' && !Object.hasOwn(values, item.field));
  if (unknown.length) throw mismatch(`total ${unknown[0].field}: not one of the recounted totals`);
  checkDecision(facts, found);
  checkRuns(lines, facts, attempts);
  for (const item of facts) if (item.rule !== 'total') checkFact(root, item);
}
