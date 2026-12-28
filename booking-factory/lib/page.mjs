// summary.html: one file built from the records and nothing else. The same tree gives the same
// bytes on any machine: no time of the build, no local names or paths, no locale, and every
// listing sorted by bytes. All markup is made here. A value from a record, a pack or a
// candidate reaches it through `text` alone, so it is always text and never markup, a link,
// a class or an id.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  Refusal, controlDigest, coveredFiles, factoryDigest, isHex, isObject, isRelativePath, isTime, loadControl, oneLine, readJson,
  readVersions, toRefusal, treeDigest, versionFiles, walk, writeBytes
} from './control.mjs';
import { editable, stageProblem, versionOf } from './check.mjs';
import { confirmedIn, confirmedUnder, price, readAttempts, readLedger, readReviews, refutedIn } from './evidence.mjs';
import { RETRY } from './executor.mjs';
import { SCRIPT, STYLE } from './page-assets.mjs';
import { reviewerNow } from './review.mjs';

const PAGE = 'summary.html';
const NONE = 'немає';
const UNKNOWN = 'не визначено';

// --- text ------------------------------------------------------------------------------------

const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;
const hidden = found => `⟨U+${found.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}⟩`;

// Hidden and direction-changing characters become a visible mark. With `lines`, line breaks
// and tabs stay.
function plain(value, max = 500, lines = false) {
  let found = String(value);
  if (lines) found = found.replaceAll('\r\n', '\n');
  if (found.length > max) found = `${found.slice(0, max)}…`;
  return found.toWellFormed().replace(UNSEEN, one => lines && (one === '\n' || one === '\t') ? one : hidden(one));
}

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const text = (value, max, lines) => plain(value, max, lines).replace(/[&<>"']/g, one => ENTITIES[one]);

const json = value => text(JSON.stringify(value) ?? 'undefined', 2000);
const bytewise = (left, right) => Buffer.compare(Buffer.from(left), Buffer.from(right));

// Only a path the engine listed itself becomes a link.
const link = (path, label) => isRelativePath(path) && !path.startsWith('-')
  ? `<a href="${text(path)}">${text(label)}</a>` : text(label);

// --- records ---------------------------------------------------------------------------------

const invalid = (file, what) => new Refusal('RECORD_INVALID', `${file}: ${what}`);
const valueAt = (data, field) => field === '.' ? data
  : field.split('.').reduce((found, name) => found === null || typeof found !== 'object' ? undefined : found[name], data);

// A record is {file, data}. Every field the page needs is asked for with its test.
function need(record, field, test) {
  const value = valueAt(record.data, field);
  if (!test(value)) throw invalid(record.file, `lacks ${field}`);
  return value;
}
const isString = value => typeof value === 'string';
const isList = value => Array.isArray(value);
const isStrings = value => isList(value) && value.every(isString);
// A look-up keyed by a value of a record never reaches what every object inherits.
const own = (table, key) => table && typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined;
const VERDICTS = ['ACCEPTED', 'REJECTED', 'NOT_EARNED'];

function readRecord(root, file) {
  if (!existsSync(join(root, file))) return null;
  let data;
  try { data = readJson(join(root, file)); } catch { throw invalid(file, 'not readable JSON'); }
  if (!isObject(data)) throw invalid(file, 'not an object');
  return { file, data };
}

function ledger(root, folder, name, records = readLedger(join(root, folder), name)) {
  return records.map((data, index) => ({ file: `${folder}/${name}-${index + 1}.json`, data }));
}

// A finished run: an attempt, a demo or a check of the released code.
function assertRun(record) {
  need(record, 'runId', isString);
  need(record, 'verdict', value => VERDICTS.includes(value));
  need(record, 'startedAt', isTime);
  need(record, 'finishedAt', isTime);
  need(record, 'groups', value => isList(value) && value.every(group => isObject(group) && isString(group.name)));
  need(record, 'failedChecks', isStrings);
  need(record, 'stages', isList);
  const problem = stageProblem(record.data);
  if (problem) throw invalid(record.file, problem);
}

// The files an attempt kept, checked against the digest of its record.
function keptCode(root, record) {
  const { candidateDir, candidateDigest, attempt } = record.data;
  if (!candidateDir) return [];
  if (candidateDir !== `proof/executor/attempt-${attempt}`) throw invalid(record.file, 'another candidate folder');
  let entries;
  try {
    entries = walk(join(root, candidateDir));
  } catch {
    throw invalid(record.file, 'the kept candidate cannot be read');
  }
  if (!entries.every(entry => entry.regular && isRelativePath(entry.path))) throw invalid(record.file, 'an odd kept file');
  const files = new Map(entries.map(({ path }) => [path, readFileSync(join(root, candidateDir, path))]));
  if (treeDigest(files) !== candidateDigest) throw invalid(record.file, 'the kept candidate changed');
  return [...files.keys()].sort(bytewise).map(path => ({ path: `${candidateDir}/${path}`, code: files.get(path).toString('utf8') }));
}

// Whether released/ no longer holds the bytes of the last finished release, or holds anything
// beside them and the release records. It is shown, not refused: an interrupted release leaves
// such a folder, and `allow` is needed to finish it.
export function releasedDiffers(root, digest, editablePaths) {
  const folder = join(root, 'released');
  const all = walk(folder);
  const entries = all.filter(entry => editable(editablePaths, entry.path));
  if (all.some(entry => !editable(editablePaths, entry.path) && !/^release-\d+\.json$/.test(entry.path))) return true;
  if (!entries.every(entry => entry.regular)) return true;
  return treeDigest(new Map(entries.map(({ path }) => [path, readFileSync(join(folder, path))]))) !== digest;
}

// What a recorded review is measured against: the files of the task and the version with the
// known defect, as they are now.
function reviewSetup(root, editablePaths) {
  const files = coveredFiles(root);
  const defect = readVersions(root, files).find(version => version.demo && version.expect.verdict === 'REJECTED');
  return {
    target: treeDigest(new Map([...files].filter(([path]) => path.startsWith('pack/target/'))
      .map(([path, bytes]) => [path.slice('pack/target/'.length), bytes]))),
    defect: treeDigest(new Map([...versionFiles(files, defect)].filter(([path]) => editable(editablePaths, path))))
  };
}

function readReviewRecords(root) {
  const reviews = ledger(root, 'proof/review', 'call', readReviews(root));
  for (const record of reviews) {
    need(record, 'call', Number.isInteger);
    need(record, 'kind', isString);
    need(record, 'startedAt', isTime);
    need(record, 'candidateDigest', isHex);
    need(record, 'controlDigest', isHex);
    // A started call that already holds findings is shown too.
    if (record.data.state !== 'FINISHED' && !record.data.findings?.length) continue;
    need(record, 'targetDigest', isHex);
    need(record, 'reviewerDigest', isHex);
    need(record, 'reviewer', isObject);
    need(record, 'findings', value => isList(value) && value.every(isObject));
    need(record, 'risks', isStrings);
  }
  return reviews;
}

function readRecords(root) {
  const policy = readRecord(root, 'pack/policy.json');
  if (!policy) throw invalid('pack/policy.json', 'missing');
  need(policy, 'requirement', isString);
  need(policy, 'executor.maxAttempts', Number.isInteger);
  need(policy, 'editablePaths', isStrings);

  const attempts = ledger(root, 'proof/executor', 'attempt', readAttempts(root));
  for (const record of attempts) {
    need(record, 'attempt', Number.isInteger);
    need(record, 'startedAt', isTime);
    need(record, 'controlDigest', isHex);
    if (record.data.state !== 'FINISHED') continue;
    assertRun(record);
    need(record, 'executor', isObject);
    need(record, 'executor.workspaceChanges', isList);
    need(record, 'executor.claim', isString);
    record.code = keptCode(root, record);
  }

  const releases = ledger(root, 'released', 'release').filter(record => record.data.state === 'FINISHED');
  for (const record of releases) {
    need(record, 'candidateDigest', isHex);
    need(record, 'controlDigest', isHex);
    need(record, 'releasedAt', isTime);
    need(record, 'stages', isList);
    const problem = stageProblem(record.data);
    if (problem) throw invalid(record.file, problem);
  }

  const checks = ledger(root, 'proof/released', 'check');
  const reviews = readReviewRecords(root);
  const proof = join(root, 'proof');
  const demos = (existsSync(proof) ? readdirSync(proof) : [])
    .filter(name => /^demo-[a-z0-9-]+\.json$/.test(name)).sort(bytewise)
    .map(name => ({ ...readRecord(root, `proof/${name}`), name: name.slice('demo-'.length, -'.json'.length) }));
  for (const record of [...checks, ...demos]) {
    assertRun(record);
    need(record, 'controlDigest', isHex);
  }

  const approval = readRecord(root, 'permits/approval.json');
  const factoryApproval = readRecord(root, 'permits/factory-approval.json');
  for (const [record, field] of [[approval, 'controlDigest'], [factoryApproval, 'factoryDigest']]) {
    if (!record) continue;
    need(record, field, isHex);
    need(record, 'approvedAt', isTime);
  }
  const permission = readRecord(root, 'permits/release.json');
  if (permission) {
    need(permission, 'controlDigest', isHex);
    need(permission, 'candidateDigest', isHex);
    need(permission, 'allowedAt', isTime);
  }

  const drills = readRecord(root, 'proof/drills.json');
  if (drills) need(drills, 'drills', isList);
  const qualification = readRecord(root, 'proof/qualification.json');
  if (qualification) need(qualification, 'versions', isList);

  const last = releases.at(-1);
  const altered = last ? releasedDiffers(root, last.data.candidateDigest, policy.data.editablePaths) : false;

  return {
    policy, attempts, releases, checks, demos, approval, factoryApproval, permission, drills, qualification, altered, reviews,
    setup: reviews.length ? reviewSetup(root, policy.data.editablePaths) : null,
    control: controlDigest(root), factory: factoryDigest(root), price: price(root)
  };
}

// --- numbers ---------------------------------------------------------------------------------

const clock = time => `${time.slice(0, 10)} ${time.slice(11, 19)} UTC`;
const seconds = ms => `${(ms / 1000).toFixed(3)} с`;
const DRILL_STATES = { pass: 'пройшов', fail: 'не пройшов', 'not-run-here': 'тут не запускався' };
const ISOLATIONS = { container: 'контейнер без мережі', 'node-permission': 'процес Node.js з обмеженими правами на цій машині' };

function shown(field, value, short) {
  if (typeof value === 'boolean') return value ? 'так' : 'ні';
  if (typeof value === 'number') return field.endsWith('Usd') ? value.toFixed(4) : String(value);
  if (isHex(value)) return short ? value.slice(0, 12) : value;
  if (field.endsWith('.status')) return own(DRILL_STATES, value) ?? value;
  if (field === 'isolation' || field.endsWith('.isolation')) return own(ISOLATIONS, value) ?? value;
  return isTime(value) ? clock(value) : value;
}

function anchor(rule, field, records, path, title, value) {
  const href = path === null ? '' : ` href="${text(path)}"`;
  return `\n<a class="fact" data-rule="${rule}" data-field="${text(field)}" data-records="${text(records)}"${href} title="${text(title)}">${text(value)}</a>\n`;
}

// Every number, digest, time and verdict of the page is printed by one of these three, each on
// a line of its own, so that it can be read back and compared with its record.
function fact(record, field, { short = true } = {}) {
  const value = need(record, field, found => ['string', 'number', 'boolean'].includes(typeof found));
  return anchor('field', field, record.file, record.file, `${record.file} → ${field}`, shown(field, value, short));
}

function duration(record, field = '.') {
  const from = need(record, field === '.' ? 'startedAt' : `${field}.startedAt`, isTime);
  const to = need(record, field === '.' ? 'finishedAt' : `${field}.finishedAt`, isTime);
  return anchor('duration', field, record.file, record.file, `${record.file} → тривалість`, seconds(Date.parse(to) - Date.parse(from)));
}

// A number over a whole ledger or folder, computed by the page and recounted apart from it.
function total(root, name, value, folder) {
  const path = existsSync(join(root, folder)) ? folder : null;
  return anchor('total', name, folder, path, `${folder} → ${name}`, value);
}

// --- small parts -----------------------------------------------------------------------------

const SIGNS = { ACCEPTED: ['✔', 'ok'], REJECTED: ['✖', 'fail'], NOT_EARNED: ['…', 'wait'] };
const signOf = verdict => own(SIGNS, verdict) ?? ['…', 'wait'];
const mark = verdict => {
  const [sign, kind] = signOf(verdict);
  return `<span class="mark ${kind}">${sign}</span>`;
};
const verdictFact = record => `${mark(record.data.verdict)}${fact(record, 'verdict')}`;
const rulesNote = (digest, current) => digest === current ? 'чинні правила' : 'попередні правила';
const earlier = (record, records) => record.data.controlDigest === records.control ? ''
  : ' <span class="old">(за попередніми правилами)</span>';

const groupLabel = (view, name) => own(view.about?.groups, name) ?? name;
// A prepared version by the pack's name for it, or by its folder.
const versionLabel = (view, name) => `<bdi>${text(own(view.about?.versions, name) ?? name, 60)}</bdi>`;

// "4 із 4" for each group of a run.
function counts(view, record) {
  return record.data.groups.map((group, index) => {
    const value = group.passed === null ? 'відповіді немає'
      : `${fact(record, `groups.${index}.passed`)}із${fact(record, `groups.${index}.total`)}`;
    return `<li><span class="label">${text(groupLabel(view, group.name), 80)}</span> <span class="count">${value}</span></li>`;
  }).join('\n');
}

// The records and fields behind the numbers of one block, closed until asked for. They are read
// from the block itself, so the list cannot name anything else.
function sources(html, ledgers) {
  const found = new Map();
  for (const [, field, records] of html.matchAll(/ data-field="([^"]*)" data-records="([^"]*)"/g)) {
    found.set(`${records} → ${field}`, records);
  }
  const items = [...found].map(([label, records]) => {
    const files = own(ledgers, records);
    if (!files) return `<li>${records.endsWith('.json') ? `<a href="${records}">${label}</a>` : label}</li>`;
    return `<li>${label}: ${files.length ? files.map(record => link(record.file, record.file)).join(', ') : 'записів немає'}</li>`;
  });
  return `<details class="from"><summary>звідки числа</summary><ul>\n${items.join('\n')}\n</ul></details>`;
}

// `more` is shown only on demand, together with the list of the records behind the block.
const tile = (name, title, body, ledgers, more = []) => {
  const html = body.join('\n');
  const closed = more.join('\n');
  const from = sources(`${html}\n${closed}`, ledgers).replace('</summary>', `</summary>${closed ? `\n${closed}` : ''}`);
  return `<div class="tile ${name}">\n<h2>${title}</h2>\n${html}\n${from}\n</div>`;
};

// --- the first screen ------------------------------------------------------------------------

const newest = records => records.reduce((found, record) =>
  found === null || record.data.finishedAt > found.data.finishedAt ? record : found, null);

const ANSWERS = {
  blocked: ['no', '✖', 'Ні: пакет або рушій не погоджено'],
  altered: ['no', '✖', 'Ні: файли в released/ не збігаються із записом релізу'],
  none: ['wait', '…', 'Кандидата ще немає'],
  outdated: ['wait', '…', 'Поки ні: вердикт лише за попередніми правилами'],
  refused: ['no', '✖', 'Ні: кандидата не прийнято за чинними правилами'],
  defect: ['no', '✖', 'Ні: REVIEW_FOUND_DEFECT, рев’ю підтвердило дефект'],
  review: ['wait', '…', 'Потрібне рев’ю або записане рішення без нього'],
  released: ['yes', '✔', 'Уже випущено, чинні правила виконує'],
  permitted: ['yes', '✔', 'Дозволено, чекає release'],
  free: ['yes', '✔', 'Перешкод немає, рішення за людиною']
};

// What the recorded reviews say of one candidate. Recorded outcomes are read here; `allow` and
// `release` repeat every finding. A review is current by the whole setup of the reviewer, as for
// those commands. `pending`: findings
// that were written and not repeated yet. `elsewhere`: a confirmed defect of another reviewed
// candidate under this version of the requirement, which those commands try on this one. The
// prepared version of a known-defect review is not such a candidate: its defect qualifies the reviewer.
function reviewsOf({ reviews, setup, policy, control, reviewer }, digest) {
  const finished = reviews.filter(record => record.data.state === 'FINISHED');
  if (setup === null) return { confirmed: false, valid: null, valids: [], qualified: false, pending: false, elsewhere: false, earlier: false, dropped: [] };
  const current = record => record.data.targetDigest === setup.target && record.data.requirement === policy.data.requirement &&
    reviewer !== null && record.data.reviewerDigest === reviewer;
  const qualified = finished.filter(record => record.data.kind === 'known-defect' && record.data.result === 'QUALIFIED' &&
    record.data.candidateDigest === setup.defect && current(record));
  const mine = reviews.filter(record => record.data.candidateDigest === digest);
  const pending = mine.some(record => record.data.findings?.some(finding => finding.outcome === 'NOT_REPEATED'));
  const valids = pending ? [] : mine.filter(record => record.data.state === 'FINISHED' && record.data.kind === 'candidate' &&
    record.data.result === 'NO_CONFIRMED_DEFECT' && current(record) &&
    qualified.some(one => one.data.reviewerDigest === record.data.reviewerDigest));
  const refutations = reviews.flatMap(record => record.data.refutes ?? []).filter(one => one.candidateDigest === digest);
  return {
    // A confirmation of an earlier control package is repeated by `allow`, whose result stands.
    confirmed: mine.some(record => confirmedUnder(record.data, control)) ||
      reviews.some(record => refutedIn(record.data, digest, control)),
    earlier: mine.some(record => confirmedIn(record.data) && !confirmedUnder(record.data, control)) ||
      refutations.some(one => one.controlDigest !== control),
    // A dropped finding of any candidate: it cannot be tried on these bytes, so it bars a waiver.
    dropped: reviews.filter(record => record.data.dropped > 0 && record.data.requirement === policy.data.requirement &&
      versionOf(record.data) === policy.data.requirementVersion),
    valid: valids.at(-1) ?? null,
    valids,
    qualified: qualified.length > 0,
    pending,
    elsewhere: digest !== null && reviews.some(record => record.data.kind === 'candidate' &&
      record.data.candidateDigest !== digest && confirmedIn(record.data) &&
      versionOf(record.data) === policy.data.requirementVersion)
  };
}

// Why no review call can start, as `review` decides it from the calls so far, or null. The count
// comes first: only the other two are lifted by a new approval.
function noReviewCall({ reviews, approval, policy }) {
  const { maxCalls, maxUsdPerCall } = policy.data.review ?? {};
  if (reviews.length >= maxCalls) return 'усі виклики рев’ю використано (ATTEMPTS_EXHAUSTED)';
  const since = reviews.filter(record => !(record.data.startedAt < approval?.data.approvedAt)).map(record => record.data);
  const lifted = 'виклики заблоковано до нового погодження пакета';
  if (since.some(data => data.state === 'STARTED' || !(Number.isFinite(data.reviewer?.costUsd) && data.reviewer.costUsd > 0))) {
    return `вартість виклику рев’ю невідома (COST_UNKNOWN), ${lifted}`;
  }
  return since.some(data => data.reason === 'BUDGET_EXCEEDED' || data.reviewer?.costUsd > maxUsdPerCall)
    ? `виклик рев’ю перевищив свою межу (BUDGET_EXCEEDED), ${lifted}` : null;
}

// Whether what the permission names would still pass `release`: its waiver or its review call.
// A damaged waiver, without the words of the human, does not stand.
const stands = (given, { pending, dropped, valids }) => !pending && (given?.waived !== undefined
  ? typeof given.waived === 'string' && given.waived.trim() !== '' && dropped.length === 0
  : valids.some(record => record.data.call === given?.call));

// The record that gives this code its verdict under the current rules: its latest attempt or a
// check of it, whichever finished last.
function runNow({ attempts, checks, control }, digest) {
  const candidate = attempts.filter(record => record.data.state === 'FINISHED' && record.data.candidateDigest === digest).at(-1);
  // Not every code has an attempt of its own.
  return newest([candidate, ...checks]
    .filter(record => record?.data.candidateDigest === digest && record.data.controlDigest === control));
}

// Whether the permission on disk is in force for this code. The one test of every place that says
// so: it is never in force where the gate would call an approval stale or the code not accepted,
// or where a defect is confirmed.
function inForce(records, digest) {
  const { permission, approval, factoryApproval, control, factory } = records;
  if (permission === null || approval?.data.controlDigest !== control || factoryApproval?.data.factoryDigest !== factory) return false;
  const review = reviewsOf(records, digest);
  const run = runNow(records, digest);
  if (review.confirmed || (run !== null && run.data.verdict !== 'ACCEPTED')) return false;
  return permission.data.controlDigest === control && permission.data.candidateDigest === digest &&
    stands(permission.data.review, review);
}

function decide(records) {
  const { attempts, checks, releases, approval, factoryApproval, control, factory, altered } = records;
  const candidate = attempts.filter(record => record.data.state === 'FINISHED' && record.data.candidateDigest).at(-1) ?? null;
  const digest = candidate ? need(candidate, 'candidateDigest', isHex) : null;
  const approved = approval?.data.controlDigest === control;
  const factoryApproved = factoryApproval?.data.factoryDigest === factory;
  const current = candidate === null ? null : runNow(records, digest);
  const released = releases.at(-1) ?? null;
  const releasedCheck = released === null ? null : newest(checks.filter(record =>
    record.data.candidateDigest === released.data.candidateDigest && record.data.controlDigest === control));
  const isReleased = released !== null && released.data.candidateDigest === digest;
  const review = reviewsOf(records, digest);
  const permitted = inForce(records, digest);
  let state;
  if (!approved || !factoryApproved) state = 'blocked';
  else if (altered) state = 'altered';
  else if (!candidate) state = 'none';
  else if (!current) state = 'outdated';
  else if (current.data.verdict !== 'ACCEPTED') state = 'refused';
  else if (review.confirmed) state = 'defect';
  else if (isReleased) state = 'released';
  else if (permitted) state = 'permitted';
  else if (review.valid === null) state = 'review';
  else state = 'free';
  const latest = attempts.at(-1) ?? null;
  const attemptsLeft = attempts.length < records.policy.data.executor.maxAttempts;
  return { candidate, digest, approved, factoryApproved, current, released, releasedCheck, permitted, isReleased, state, latest, attemptsLeft, review, noCall: noReviewCall(records) };
}

// An attempt that did not finish, or stopped for a reason the controller does not retry.
function handedOver(latest) {
  if (latest === null) return null;
  if (latest.data.state !== 'FINISHED') return 'розібратися з останньою спробою: вона не завершена, вартість невідома';
  const { verdict, reason } = latest.data;
  return verdict === 'NOT_EARNED' && !RETRY.includes(reason)
    ? `розібратися з останньою спробою:${fact(latest, 'reason')}` : null;
}

const KNOWN_DEFECT = 'рев’ю відомого дефекту: <code>review --paid --known-defect</code> (платно)';
// What a release needs, said wherever `allow` is still ahead. A waiver that `allow` would refuse
// is not offered.
const beforeAllow = ({ dropped }, noCall) => {
  if (noCall) {
    return dropped.length ? `чинне рев’ю, але ${noCall}, а рішення без нього не приймається, бо рев’ю відкинуло знахідку`
      : `записане рішення без рев’ю (<code>allow … --waive-review</code>), бо ${noCall}`;
  }
  return 'рев’ю прийнятого кандидата (<code>review --paid</code>, платно)' + (dropped.length
    ? '; рішення без нього не приймається, бо рев’ю відкинуло знахідку'
    : ' або записане рішення без нього (<code>allow … --waive-review</code>)');
};

function waiting({ candidate, approved, factoryApproved, current, isReleased, state, latest, attemptsLeft, review, noCall }) {
  const list = [];
  if (!approved) list.push('погодити пакет: <code>approve --by</code>');
  if (!factoryApproved) list.push('погодити рушій: <code>approve --factory --by</code>');
  if (approved && factoryApproved && candidate && !current) {
    const needs = review.valid === null ? `для дозволу потрібне ${beforeAllow(review, noCall)}`
      : 'записане рев’ю цього коду рахується, нове не потрібне';
    list.push(isReleased ? 'перевірити випущене за чинними правилами: <code>evidence</code> (без моделі)'
      : review.confirmed ? 'рішення людини: цього кандидата випускати не можна, рев’ю підтвердило дефект'
        : `перевірити кандидата за чинними правилами: <code>check</code> (без моделі), потім дозволити: <code>allow</code>; ${needs}; `
          + 'без цього дозволу <code>release</code> звіт не прийме, а сторінка таку перевірку не записує');
  }
  if (state === 'altered') {
    list.push('з\'ясувати, чому файли в released/ інші; якщо реліз перервано, повторити <code>release</code>');
  }
  const handed = handedOver(latest);
  if (handed) list.push(handed);
  // With no candidate, or a refused one, there is always a next step.
  else if (state === 'none' || state === 'refused') {
    if (attemptsLeft && !review.qualified && !noCall && approved && factoryApproved) list.push(`спершу ${KNOWN_DEFECT}`);
    list.push(attemptsLeft
      ? `запустити агента: <code>execute --paid</code> (платно); реліз прийнятого кандидата — лише після дозволу <code>allow</code>, а для нього потрібне ${beforeAllow(review, noCall)}`
      : 'спроби вичерпано: рішення за людиною');
  }
  if (state === 'defect') {
    list.push(isReleased ? 'рішення людини: цей кандидат уже випущений, а рев’ю підтвердило в ньому дефект'
      : 'рішення людини: цього кандидата випускати не можна, рішення без рев’ю тут не діє');
  }
  if (state === 'review' && review.pending) {
    list.push('повторити записані знахідки без моделі: <code>review --replay</code>; після цього видно, чи потрібне ще рев’ю');
  } else if (state === 'review' && noCall) {
    list.push(`нового виклику рев’ю зараз не буде: ${noCall}; ${review.dropped.length
      ? 'рішення без рев’ю тут не приймається, далі вирішує людина'
      : 'лишається рішення людини без нього: <code>allow … --waive-review</code>'}`);
  } else if (state === 'review') {
    if (!review.qualified) list.push(KNOWN_DEFECT);
    // The report of an attempt under an earlier package is refused: a new check gives its own.
    const report = current === candidate ? 'спроби' : 'нової перевірки (<code>check</code>)';
    list.push(`рев’ю кандидата: <code>review --paid</code> зі звітом ${report} (платно)` + (review.dropped.length
      ? '; рішення без рев’ю тут не приймається' : ', або рішення людини без нього: <code>allow … --waive-review</code>'));
  }
  if (state === 'free') list.push('рішення людини: <code>allow</code>');
  if (state === 'permitted') list.push('реліз: <code>release</code>');
  return list.length ? list.join('; ') : 'нічого';
}

const NAV = [['decision', 'Рішення'], ['defect', 'Відомий дефект'], ['repair', 'Три запуски'], ['player', 'Конвеєр'], ['cases', 'Випадки'],
  ['attempts', 'Код агента'], ['review', 'Рев’ю'], ['drills', 'Дрили'], ['approvals', 'Погодження']];

// The form of a word after a count: 1 (21, 31), 2 to 4 (22 to 24), and everything else.
const formOf = count => count % 10 === 1 && count % 100 !== 11 ? 0
  : [2, 3, 4].includes(count % 10) && ![12, 13, 14].includes(count % 100) ? 1 : 2;
const countedLabel = (view, group) => own(view.about?.counted, group.name)?.[formOf(group.total)] ?? groupLabel(view, group.name);

// One sentence about who wrote the candidate, at what price, and who judged it.
function story(view, records, { candidate, current }) {
  if (!candidate) return '<p class="story">Кандидата ще немає. Вердикт дає контролер, реліз дозволяє людина.</p>';
  const { executor, stages } = candidate.data;
  const model = Array.isArray(executor.modelsUsed) && isString(executor.modelsUsed[0])
    ? ` на моделі${fact(candidate, 'executor.modelsUsed.0')}` : '';
  const time = stages[0]?.stage === 'launch' ? `; запуск моделі тривав${duration(candidate, 'stages.0')}` : '';
  const cost = Number.isFinite(executor.costUsd) ? `, коштував${fact(candidate, 'executor.costUsd')}USD` : ', вартість невідома';
  const judged = (current ?? candidate).data.groups.length
    ? `Перевірка: ${(current ?? candidate).data.groups.map((group, index) =>
      `${fact(current ?? candidate, `groups.${index}.total`)}${text(countedLabel(view, group), 80)}`).join(' та ')}`
    : 'Перевірки випадками не відбулися';
  return `<p class="story">Код написав агент${model}${cost}${time}. ${judged}. Реліз дозволяє людина.</p>`;
}

// The released code is refused by a rule that was approved after its release: said at once, so
// that the refusal does not read as a mistake of the agent.
function newRule(view, { approved, released, releasedCheck }) {
  if (!approved || releasedCheck?.data.verdict !== 'REJECTED') return '';
  if (!(versionOf(releasedCheck.data) > versionOf(released.data))) return '';
  const rule = releasedCheck.data.counterexample ? ` правило${fact(releasedCheck, 'counterexample.rule')}` : ' правило';
  const asks = releasedCheck.data.counterexample ? own(view.about?.rules, releasedCheck.data.counterexample.rule) : undefined;
  return `<p class="why"><strong>Після релізу погоджено нове${rule}</strong> (${versionText(releasedCheck)}).${
    asks ? ` ${text(asks, 200)}` : ''} Випущений код агента був правильним за правилами свого дня і відхилений за новим правилом. Це не помилка агента.</p>`;
}

// What the recorded reviews leave open for the two commands of the release.
function openFindings(records, { review, state, permitted }) {
  const list = [];
  if (review.pending) list.push('Є записані знахідки, які ще не повторені: <code>review --replay</code> без моделі (або <code>allow</code>) повторить їх і запише результат.');
  if (review.earlier) list.push('Є дефект, підтверджений за попереднім пакетом перевірки: <code>allow</code> повторить знахідку проти чинної еталонної версії, і рахується цей результат.');
  if (review.valid === null) {
    for (const record of review.dropped) list.push(`Виклик${fact(record, 'call')}відкинув частину знахідок, кількість:${fact(record, 'dropped')}. Без чинного рев’ю дозволу без рев’ю не буде.`);
  }
  if (review.elsewhere && ['review', 'free', 'permitted'].includes(state)) {
    list.push('Є підтверджений дефект іншого кандидата агента: <code>allow</code> і <code>release</code> спершу перевірять, чи не має його цей кандидат.');
  }
  if (review.qualified && !records.reviews.some(record => record.data.kind === 'candidate')) {
    list.push('Рецензента перевірено: на підготовленій версії з навмисним дефектом він знайшов відомий дефект. Це пройдена кваліфікація, а не дефект кандидата.');
  }
  if (state === 'permitted' && permitted && records.permission.data.review?.waived !== undefined) {
    list.push(waivedWords(records.permission));
  }
  return list.map(line => `<p class="why">${line}</p>`).join('\n');
}

// Why the records speak of earlier rules: the package was approved again after the attempt.
function rulesChanged({ control, approval }, { candidate, current, released, releasedCheck, approved }) {
  if (!candidate || !approved || candidate.data.controlDigest === control) return '';
  if (!(approval.data.approvedAt > candidate.data.finishedAt)) return '';
  const rechecked = released?.data.candidateDigest === candidate.data.candidateDigest && releasedCheck !== null
    ? 'а випущений код перевірено ще раз за чинним'
    : current ? 'а кандидата перевірено ще раз за чинним' : 'а за чинним кандидата ще не перевірено';
  return `<p class="why">Після спроби агента пакет перевірки погоджено знову: вердикт спроби належить попередньому пакету (у записах «попередні правила»), ${rechecked}.</p>`;
}

function candidateTile(root, view, records, found, ledgers) {
  const { control } = records;
  const { candidate, digest, current } = found;
  const sum = (name, value) => total(root, name, value, 'proof/executor');
  const shownRun = current ?? candidate;
  const out = [];
  if (shownRun) {
    const checked = !current ? 'за попередніми правилами; за чинними ще не перевірено'
      : current === candidate ? 'перевірено за чинними правилами' : 'перевірено повторно за чинними правилами';
    out.push(`<p class="big">${verdictFact(shownRun)}</p>`, `<p class="label">${checked}</p>`,
      `<p>код агента, спроба${fact(candidate, 'attempt')}</p>`);
    if (shownRun.data.reason) out.push(`<p>причина:${fact(shownRun, 'reason')}</p>`);
    out.push('<ul class="rows">', counts(view, shownRun), '</ul>');
    if (found.review.confirmed) {
      out.push(`<p class="fail">рев’ю підтвердило дефект цього коду${found.isReleased
        ? `, а його вже випущено${fact(found.released, 'releasedAt')}` : ': він не випускається'}</p>`);
    }
  }
  const row = (label, value) => `<li><span class="label">${label}</span> <span>${value}</span></li>`;
  const more = [];
  more.push('<ul class="rows small">',
    row('кандидат', sum('latestCandidate', digest ? digest.slice(0, 12) : NONE)),
    row('спроба', sum('latestAttempt', candidate ? String(candidate.data.attempt) : NONE)),
    row('вердикт під час спроби', sum('latestVerdict', candidate ? candidate.data.verdict : NONE)),
    row('причина', sum('latestReason', candidate?.data.reason ?? NONE)), '</ul>');
  if (candidate) {
    more.push(`<p class="small">правила спроби (${rulesNote(candidate.data.controlDigest, control)})${fact(candidate, 'controlDigest')}</p>`);
  }
  if (current) more.push(`<p class="small">чинні правила${fact(current, 'controlDigest')}</p>`);
  more.push(`<p class="small">вердикт із запису${total(root, 'currentRecord', current?.file ?? NONE, 'proof')}</p>`);
  return tile('candidate', 'Кандидат', out, ledgers, more);
}

// In which isolation the released code was checked last: by the newest check of it, under any
// rules, or else by the repeated check of the release itself.
function lastChecked({ checks, control }, released) {
  const check = newest(checks.filter(record => record.data.candidateDigest === released.data.candidateDigest));
  if (check) {
    return `<p class="small">востаннє перевірено, ізоляція:${fact(check, 'isolation')}${
      check.data.controlDigest === control ? '' : '(за попередніми правилами)'}</p>`;
  }
  return released.data.recheck?.isolation
    ? `<p class="small">перевірено під час релізу, ізоляція:${fact(released, 'recheck.isolation')}</p>`
    : '<p class="small">у якій ізоляції перевірено під час релізу, запис не каже</p>';
}

function releaseTile(root, records, { released, releasedCheck }, ledgers) {
  const { control, altered } = records;
  const out = [`<p class="big">№${total(root, 'lastRelease', released ? /-(\d+)\.json$/.exec(released.file)[1] : NONE, 'released')}</p>`];
  if (released) {
    out.push(`<p class="label">випущено${fact(released, 'releasedAt')}</p>`,
      `<p>кандидат${fact(released, 'candidateDigest')}</p>`);
    if (releasedCheck) {
      out.push(`<p>чинні правила: ${verdictFact(releasedCheck)}</p>`);
      if (releasedCheck.data.verdict !== 'ACCEPTED') {
        const accepted = records.attempts.filter(record => record.data.verdict === 'ACCEPTED' && record.data.controlDigest === control);
        const repaired = accepted.some(record => !reviewsOf(records, record.data.candidateDigest).confirmed);
        const good = demoOf(records, 'ACCEPTED')?.data.controlDigest === control;
        out.push('<p class="fail">випущена функція не виконує чинні правила</p>');
        if (repaired) out.push('<p class="small">ремонт агента прийнято, але ще не випущено</p>');
        else if (accepted.length) out.push('<p class="fail">ремонт агента пройшов випадки, але рев’ю підтвердило в ньому дефект: його не випускають</p>');
        else if (good) out.push('<p class="small">окрема підготовлена версія виконує чинні правила, але її не випущено: її написали ми, а не агент</p>');
      }
    } else {
      out.push(`<p>за ${released.data.controlDigest === control ? 'чинними' : 'попередніми'} правилами (перевірка під час релізу)${
        fact(released, 'controlDigest')}</p>`);
      if (released.data.controlDigest !== control) out.push('<p class="small">за чинними правилами ще не перевірено</p>');
    }
    if (released.data.review === undefined) out.push('<p class="small">за правилами того дня рев’ю не вимагалося</p>');
    if (reviewsOf(records, released.data.candidateDigest).confirmed) out.push('<p class="fail">рев’ю підтвердило дефект випущеного коду пізніше, після релізу</p>');
    const { review } = released.data;
    if (review?.waived !== undefined) out.push(`<p class="why">${waivedWords(released)}</p>`);
    else if (review?.call !== undefined) out.push(`<p class="small">випущено після рев’ю, виклик${fact(released, 'review.call')}</p>`);
    out.push(lastChecked(records, released));
    out.push(altered ? '<p class="fail"><span class="mark fail">✖</span> файли в released/ не збігаються із записом</p>'
      : '<p class="small"><span class="mark ok">✔</span> файли в released/ збігаються із записом</p>');
  } else {
    out.push('<p class="label">релізу ще не було</p>');
  }
  return tile('release', 'Випущена версія', out, ledgers);
}

function moneyTile(root, records, ledgers) {
  const { policy, attempts } = records;
  const finished = attempts.filter(record => record.data.state === 'FINISHED');
  const count = verdict => finished.filter(record => record.data.verdict === verdict).length;
  const durationMs = finished.reduce((sum, record) => sum + Date.parse(record.data.finishedAt) - Date.parse(record.data.startedAt), 0);
  const { totalUsd, usd, reason, accepted } = records.price;
  const paidReviews = records.reviews.filter(record => record.data.state !== 'FINISHED' || record.data.reviewer.kind === 'claude-code');
  const reviewCosts = paidReviews.map(record => record.data.state === 'FINISHED' ? record.data.reviewer.costUsd : null);
  const reviewUsd = reviewCosts.every(cost => Number.isFinite(cost) && cost > 0)
    ? reviewCosts.reduce((found, cost) => found + cost, 0).toFixed(4) : `${UNKNOWN} COST_UNKNOWN`;
  const calls = total(root, 'reviewCalls', String(records.reviews.length), 'proof/review');
  const sum = (name, value) => total(root, name, value, 'proof/executor');
  const row = (label, value) => `<li><span class="label">${label}</span> <span class="count">${value}</span></li>`;
  // The versions of the requirement under which the attempts of a count got that verdict.
  const versionsOf = verdict => {
    const found = new Map(finished.filter(record => record.data.verdict === verdict)
      .map(record => [versionOf(record.data), record]));
    return found.size ? ` <span class="old">(${[...found.values()].map(versionText).join(', ')})</span>` : '';
  };
  const out = [`<p class="big">${sum('attempts', String(attempts.length))}із${fact(policy, 'executor.maxAttempts')}</p>`,
    '<p class="label">запусків агента з дозволених</p>', '<ul class="rows">',
    row(`прийнято${versionsOf('ACCEPTED')}`, sum('accepted', String(count('ACCEPTED')))),
    row(`відхилено${versionsOf('REJECTED')}`, sum('refused', String(count('REJECTED')))),
    row('без вердикту', sum('notEarned', String(count('NOT_EARNED')))),
    row('не завершено', sum('unfinished', String(attempts.length - finished.length))),
    row('викликів рев’ю', `${calls}${Number.isInteger(policy.data.review?.maxCalls) ? `із${fact(policy, 'review.maxCalls')}` : ''}`),
    row('з них на рев’ю, USD', total(root, 'reviewUsd', reviewUsd, 'proof/review')),
    row('витрачено, USD', sum('spentUsd', totalUsd === null ? `${UNKNOWN} COST_UNKNOWN` : totalUsd.toFixed(4))),
    row(`прийнятих змін${versionsOf('ACCEPTED')}`, sum('acceptedChanges', String(accepted))),
    row(`ціна прийнятої зміни, USD${versionsOf('ACCEPTED')}`, sum('priceUsd', reason ? `${UNKNOWN} ${reason}` : usd.toFixed(4))),
    row('час завершених спроб разом із перевірками', sum('durationMs', seconds(durationMs)))];
  if (attempts.length) {
    const last = finished.at(-1);
    out.push(`<li class="period"><span class="label">період: від</span>${fact(attempts[0], 'startedAt')}${
      last ? `<span class="label">до</span>${fact(last, 'finishedAt')}` : ''}</li>`);
  }
  out.push('</ul>', '<p class="small">відкати: не побудовано</p>');
  return tile('money', 'Спроби й гроші', out, ledgers);
}

// The demo versions that the factory refused and accepted, the control of the check itself.
const demoOf = (records, verdict) => newest(records.demos.filter(record => record.data.verdict === verdict));

function controlTile(view, records, ledgers) {
  const out = [];
  const bad = demoOf(records, 'REJECTED');
  const good = demoOf(records, 'ACCEPTED');
  if (bad) {
    out.push(`<p class="big">${verdictFact(bad)}</p>`,
      `<p class="label">підготовлену демонстраційну дефектну версію відхилено (це не код агента)${earlier(bad, records)}</p>`);
    if (bad.data.counterexample) {
      out.push(`<p>контрприклад${fact(bad, 'counterexample.checkId')}· правило${fact(bad, 'counterexample.rule')}</p>`);
    }
    out.push('<ul class="rows">', counts(view, bad), '</ul>');
  } else {
    out.push('<p class="label">запису про відхилену дефектну версію немає</p>');
  }
  if (good) {
    out.push(`<p>демонстраційна виправлена версія: ${verdictFact(good)}${earlier(good, records)}</p>`, '<ul class="rows">', counts(view, good), '</ul>');
  } else {
    out.push('<p class="label">запису про прийняту виправлену версію немає</p>');
  }
  return tile('control', 'Контроль перевірки', out, ledgers);
}

function decision(root, view, records, found) {
  const [answer, sign, words] = ANSWERS[found.state];
  const ledgers = { 'proof/executor': records.attempts, released: records.releases, 'proof/review': records.reviews };
  const out = ['<section id="decision">', '<div class="header">',
    `<h1>${fact(records.policy, 'requirement')}${view.about?.title ? `<span>${text(view.about.title, 80)}</span>` : ''}</h1>`,
    story(view, records, found),
    `<nav>${NAV.map(([id, label]) => `<a href="#${id}">${label}</a>`).join(' ')}</nav>`, '</div>',
    `<div class="banner ${answer}">`, '<p class="question">Чи можна дозволити цього кандидата?</p>',
    `<p class="answer ${answer}">${total(root, 'answer', `${sign} ${words}`, 'proof')}</p>`,
    newRule(view, found), `<p class="waiting">Що чекає на людину: ${waiting(found)}</p>`, openFindings(records, found), rulesChanged(records, found)];
  if (found.state === 'free' || (found.state === 'review' && !found.review.dropped.length && !found.review.pending)) {
    const waive = found.state === 'review' ? ' --waive-review "причина"' : '';
    out.push(`<p class="command">Команда людини, з теки фабрики: <code>node factory.mjs allow</code>${
      fact(found.candidate, 'candidateDigest', { short: false })}<code>--by "ваше ім'я"${waive}</code></p>`);
  }
  out.push('</div>', '<div class="tiles">',
    candidateTile(root, view, records, found, ledgers),
    releaseTile(root, records, found, ledgers),
    moneyTile(root, records, ledgers),
    controlTile(view, records, ledgers),
    '</div>', '</section>');
  return out.join('\n');
}

// --- runs ------------------------------------------------------------------------------------

const LINKED = /\.(mjs|js|json|py|md|txt)$/;

// Code with line numbers, which the style counts, so that no number stands in the text.
function listing(code) {
  const lines = plain(code, 65536, true).replace(/\n$/, '').split('\n');
  return `<ol class="code">\n${lines.map(line => `<li>${line.replace(/[&<>"']/g, one => ENTITIES[one])}</li>`).join('\n')}\n</ol>`;
}

// The list of every attempt, each one exactly once, with the code it kept.
function attemptList(records) {
  const out = ['<section id="attempts">', '<h2>Запуски агента і його код</h2>'];
  if (!records.attempts.length) out.push(`<p>${NONE} запису</p>`);
  out.push('<ul class="plain">');
  for (const record of records.attempts) {
    const { data } = record;
    out.push(`<li class="run" data-record="${text(record.file)}">`);
    out.push(`<h3>спроба${fact(record, 'attempt')}${link(record.file, 'запис')}</h3>`);
    if (data.state !== 'FINISHED') {
      out.push(`<p>початок${fact(record, 'startedAt')}</p>`, `<p>стан${fact(record, 'state')}— вартість невідома</p>`, '</li>');
      continue;
    }
    out.push(`<p>початок${fact(record, 'startedAt')}· запуск${fact(record, 'runId')}· тривалість${duration(record)}· вартість, USD:${
      Number.isFinite(data.executor.costUsd) ? fact(record, 'executor.costUsd') : ` ${UNKNOWN}`}</p>`);
    out.push(`<p>вердикт: ${verdictFact(record)}${data.reason ? fact(record, 'reason') : ''}(${rulesNote(data.controlDigest, records.control)})</p>`);
    if (data.candidateDigest) out.push(`<p>кандидат${fact(record, 'candidateDigest')}</p>`);
    for (const { path, code } of record.code) {
      out.push(`<details open><summary>Код, який написав агент: <bdi>${text(path)}</bdi></summary>`,
        `<p>${LINKED.test(path) ? link(path, 'файл') : `<bdi>${text(path)}</bdi>`}</p>`, listing(code), '</details>');
    }
    out.push('</li>');
  }
  out.push('</ul>', '</section>');
  return out.join('\n');
}

const STATUS = { passed: ['✔', 'ok', 'пройдено'], failed: ['✖', 'fail', 'не пройдено'] };
// The stages of the engine; a group of checks is named by the pack.
const STAGES = { launch: 'запуск агента', control: 'пакет і погодження', candidate: 'файли кандидата',
  structure: 'правила тексту', isolation: 'самоперевірка контейнера', release: 'реліз' };
const stageLabel = (view, name) => own(STAGES, name) ?? own(view.about?.groups, name) ?? '';
const CLAIM_LIMIT = 500;

function launchNotes(record) {
  const { executor } = record.data;
  const out = [];
  const listed = Array.isArray(executor.steps) && (executor.steps.length > 0 || executor.stepsComplete === true);
  if (Number.isInteger(executor.turns)) out.push(`<p>ходів${fact(record, 'executor.turns')}${listed ? '' : '— внутрішні кроки не записані'}</p>`);
  if (listed) {
    out.push('<p>кроки агента в записаному порядку: інструмент і файл, без часу й тексту</p>', '<ol class="agent">',
      ...executor.steps.map(found => `<li><bdi>${text(found?.tool, 60)}</bdi>${
        found?.file ? ` <bdi>${text(found.file, 200)}</bdi>` : ''}</li>`), '</ol>');
    if (executor.stepsComplete !== true) out.push('<p class="note">перелік кроків неповний</p>');
  }
  out.push(executor.workspaceChanges.length
    ? `<p>змінені файли: ${executor.workspaceChanges.map(path => `<bdi>${text(path, 200)}</bdi>`).join(', ')}</p>`
    : '<p>змінених файлів немає</p>');
  if (Array.isArray(executor.modelsUsed) && executor.modelsUsed.length) {
    out.push(`<p>моделі за відповіддю CLI: ${executor.modelsUsed.map((_, at) => fact(record, `executor.modelsUsed.${at}`)).join(', ')}</p>`);
  }
  if (executor.costReadable === false) out.push(`<p class="note">вартість не прочитана: наступний виклик заблоковано, ціна невідома; межа спроби, USD:${fact(record, 'executor.countedUsd')}</p>`);
  if (executor.claim) {
    // The record keeps at most this much of what the agent said.
    const cut = executor.claim.length >= CLAIM_LIMIT ? ' <span class="old">(скорочено в записі)</span>' : '';
    out.push(`<p class="note">слова агента, на вердикт не впливають:${cut}</p>`, `<pre class="claim">\n${text(executor.claim, 2000, true)}</pre>`);
  }
  return out;
}

// One stage of the conveyor: a mark, a name and a count, then what belongs to it. `key` marks the
// stage whose details are shown before the player is used.
function step(view, record, index, key) {
  const stage = record.data.stages[index];
  const at = `stages.${index}`;
  const [sign, kind, word] = STATUS[stage.status];
  const number = record.data.groups?.findIndex(group => group.name === stage.stage) ?? -1;
  const group = record.data.groups?.[number];
  const count = !group ? '' : group.passed === null ? '<span class="count">відповіді немає</span>'
    : `<span class="count">${fact(record, `groups.${number}.passed`)}із${fact(record, `groups.${number}.total`)}</span>`;
  return [`<li class="step${stage.status === 'failed' ? ' failed' : ''}">`,
    '<div class="chip">', `<span class="mark ${kind}">${sign}</span>`, `<strong>${text(stage.stage, 60)}</strong>`,
    `<span class="gloss">${text(stageLabel(view, stage.stage), 80)}</span>`, `<span class="${kind}">${word}</span>`, count,
    '</div>',
    `<div class="more${key ? ' key' : ''}">`,
    `<p><strong>${text(stage.stage, 60)}</strong> (${text(stage.role, 60)}): ${word}; початок${fact(record, `${at}.startedAt`)}тривалість${duration(record, at)}</p>`];
}

const skipped = (view, name) => [`<li class="step skipped">`, '<div class="chip">', '<span class="mark dim">–</span>',
  `<strong>${text(name, 60)}</strong>`, `<span class="gloss">${text(stageLabel(view, name), 80)}</span>`, '<span class="dim">не запускався</span>',
  '</div>', '</li>'];

// Where the candidate of a run ran. No recorded group means that it never did.
const isolationLine = record => record.data.groups.length
  ? `<p>ізоляція кандидата:${fact(record, 'isolation')}</p>` : '<p>кандидат не запускався</p>';

function playerOf(view, records, run, expected, caseIndex, open) {
  const { record, title, release } = run;
  const { data } = record;
  const failed = data.stages.findIndex(stage => stage.status === 'failed');
  const key = failed === -1 ? 0 : failed;
  // In the summary the numbers are not links, so that a tap anywhere in the row opens the run; the
  // record has a small link of its own.
  const out = [`<details name="run"${open ? ' open' : ''}>`, `<summary>${mark(data.verdict)} ${title} <span class="dim">${
    text(data.verdict)}</span>${releaseFlag(records, record)} <span class="rec">${link(record.file, 'запис')}</span></summary>`,
    '<div class="player" tabindex="0">',
    `<p>вердикт: ${verdictFact(record)}${data.reason ? fact(record, 'reason') : ''}(${rulesNote(data.controlDigest, records.control)}) ${link(record.file, 'запис')}${releaseFlag(records, record)}</p>`,
    '<p class="note">запис, не живий запуск</p>',
    isolationLine(record),
    '<div class="controls" hidden><button type="button" data-do="back">Крок назад</button>'
    + '<button type="button" data-do="play">Відтворити</button><button type="button" data-do="pause">Пауза</button>'
    + '<button type="button" data-do="next">Крок уперед</button> <span class="note">клавіші: стрілки та пробіл</span></div>',
    '<span class="step-status" role="status" aria-live="polite"></span>', '<ol class="steps">'];
  data.stages.forEach((stage, index) => {
    out.push(...step(view, record, index, index === key));
    if (stage.stage === 'launch' && data.executor) out.push(...launchNotes(record));
    if (stage.status === 'failed') {
      if (data.reason) out.push(`<p>зупинка:${fact(record, 'reason')}</p>`);
      if (data.failedChecks.length) {
        const named = data.failedChecks.map(id => caseIndex.has(id)
          ? `<a href="#case-${caseIndex.get(id)}">${text(id, 80)}</a>` : `<bdi>${text(id, 80)}</bdi>`);
        out.push(`<p>не пройдено: ${named.join(', ')}</p>`);
      }
    }
    out.push('</div>', '</li>');
  });
  const present = new Set(data.stages.map(stage => stage.stage));
  for (const name of expected) {
    if (!present.has(name)) out.push(...skipped(view, name));
  }
  if (release) {
    const index = release.data.stages.findIndex(stage => stage.stage === 'release');
    if (index !== -1) {
      const other = release.data.controlDigest === data.controlDigest ? '' : ' <span class="old">за іншими правилами, ніж спроба</span>';
      out.push(...step(view, release, index, false), `<p>${link(release.file, 'запис релізу')}${other}</p>`, '</div>', '</li>');
    }
  }
  out.push('</ol>');
  for (const review of records.reviews.filter(found => found.data.kind === 'candidate' && data.candidateDigest &&
    found.data.candidateDigest === data.candidateDigest)) {
    out.push(`<p>рев’ю цього кандидата: виклик${fact(review, 'call')}${reviewVerdict(review)} ${link(review.file, 'запис')}</p>`);
  }
  out.push('</div>', '</details>');
  return out.join('\n');
}

function runsOf(view, records) {
  const releaseOf = (digest, version) => records.releases
    .filter(record => record.data.candidateDigest === digest && versionOf(record.data) === version).at(-1) ?? null;
  return [
    ...records.attempts.filter(record => record.data.state === 'FINISHED').map(record => ({
      record, label: `спроба агента${fact(record, 'attempt')}`, title: `Спроба агента${fact(record, 'attempt')}`,
      release: record.data.candidateDigest ? releaseOf(record.data.candidateDigest, versionOf(record.data)) : null
    })),
    ...records.demos.map(record => ({
      record, label: `демонстраційна версія ${versionLabel(view, record.name)}`,
      title: `Демонстраційна версія: ${versionLabel(view, record.name)}`
    })),
    // Two checks of the same code differ by their number, their rules and their package.
    ...records.checks.map(record => {
      const which = `${fact(record, 'check')}, ${versionText(record)}, ${rulesNote(record.data.controlDigest, records.control)}, пакет${
        fact(record, 'controlDigest')}`;
      return { record, label: `перевірка випущеного №${which}`, title: `Перевірка випущеного коду №${which}` };
    })
  ];
}

// The versions of another adapter as columns of the cases: the qualification holds what each
// answered by groups and failed ids, and nothing else.
function adapterColumns(view, { qualification }) {
  if (!qualification) return [];
  return qualification.data.versions.flatMap((entry, index) => {
    if (entry?.adapter === undefined) return [];
    const at = `versions.${index}`;
    const adapter = text(need(qualification, `${at}.adapter`, isString), 40);
    const version = versionLabel(view, need(qualification, `${at}.name`, isString));
    const skipped = entry.status === 'not-run-here';
    const seen = skipped ? { groups: [], failedChecks: [] } : {
      groups: need(qualification, `${at}.observed.0.groups`, value => isList(value) && value.every(isObject)),
      failedChecks: need(qualification, `${at}.observed.0.failedChecks`, isStrings)
    };
    const where = skipped ? 'тут не запускалася' : text(own(ISOLATIONS, need(qualification, `${at}.isolation`, isString)) ?? entry.isolation, 80);
    return [{
      label: `кваліфікація: версія ${version}, адаптер <bdi>${adapter}</bdi>, ${where}`,
      record: { file: qualification.file, data: { ...seen, controlDigest: need(qualification, 'controlDigest', isHex), counterexample: null } }
    }];
  });
}

function playerSection(view, records, runs) {
  const accepted = demoOf(records, 'ACCEPTED');
  const expected = accepted ? accepted.data.stages.map(stage => stage.stage) : [];
  const caseIndex = new Map(view.cases.map((item, index) => [item.id, index]));
  // The story to open with is a run that stopped.
  const first = Math.max(0, runs.findIndex(run => run.record.data.verdict === 'REJECTED'));
  const out = ['<section id="player">', '<h2>Конвеєр: записані запуски крок за кроком</h2>'];
  if (!runs.length) out.push(`<p>${NONE} запису</p>`);
  runs.forEach((run, index) => out.push(playerOf(view, records, run, expected, caseIndex, index === first)));
  out.push('</section>');
  return out.join('\n');
}

// --- the cases of the pack -------------------------------------------------------------------

const KINDS = ['plain', 'main', 'alert', 'soft', 'axis', 'hit'];
const SHAPES = { rect: ['x', 'y', 'w', 'h'], line: ['x1', 'y1', 'x2', 'y2'], text: ['x', 'y'] };
function badView(cause) {
  let message = '';
  try { message = cause === undefined ? '' : `: ${cause?.message ?? String(cause)}`; } catch { /* a value without text */ }
  return new Refusal('CONTROL_PACKAGE_INVALID', `pack/view.mjs${message}`);
}

const isShort = (value, max = 80) => typeof value === 'string' && value.length <= max;
// What a view returns is taken as data once: no getter, no shared object.
const asData = value => JSON.parse(JSON.stringify(value));

function assertAbout(about) {
  const valid = isObject(about) && isShort(about.title) &&
    (about.defect === undefined || (isObject(about.defect) && isShort(about.defect.checkId) && isShort(about.defect.headline, 200))) &&
    (about.counted === undefined || (isObject(about.counted) && Object.values(about.counted)
      .every(forms => Array.isArray(forms) && forms.length === 3 && forms.every(value => isShort(value))))) &&
    [about.groups, about.versions].every(names => names === undefined || (isObject(names) && Object.values(names).every(value => isShort(value)))) &&
    (about.rules === undefined || (isObject(about.rules) && Object.values(about.rules).every(value => isShort(value, 200))));
  if (!valid) throw badView(new Error('about() is not {title, defect, groups, versions, rules}'));
}

// What the pack shows of its cases, or why it shows nothing. It runs code of the pack, so it
// is read only when the control approval matched; nothing of it takes part in a verdict.
async function readView(root) {
  const nothing = { why: null, about: null, cases: [], coverage: {} };
  let control;
  let coverage;
  try {
    control = await loadControl(root);
    coverage = await control.checker.coverage();
  } catch (error) {
    return { ...nothing, why: toRefusal(error).reason };
  }
  if (!control.files.has('pack/view.mjs')) return { ...nothing, coverage };
  try {
    const view = await import(`${pathToFileURL(join(root, 'pack', 'view.mjs')).href}?control=${control.controlDigest}`);
    const cases = asData(await view.cases());
    const valid = Array.isArray(cases) && cases.every(item => isObject(item) && isShort(item.id) && isShort(item.rule) &&
      isShort(item.group) && isRelativePath(item.source) && item.input !== undefined && item.expected !== undefined) &&
      new Set(cases.map(item => item.id)).size === cases.length;
    if (!valid) throw new Error('cases() is not a list of cases');
    let about = null;
    if (typeof view.about === 'function') {
      about = asData(view.about());
      assertAbout(about);
    }
    return { why: null, about, cases, coverage, draw: view.draw, say: view.say };
  } catch (error) {
    throw error instanceof Refusal ? error : badView(error);
  }
}

// The answer of a run, taken from a record, may be anything a candidate returned: there a view
// that cannot describe it gives plain data instead. For the answers of the pack it is strict.
const rawAnswer = answer => {
  const found = JSON.stringify(answer) ?? 'undefined';
  return found.length > 79 ? `${found.slice(0, 79).toWellFormed()}…` : found;
};

function sayOf(view, answer) {
  if (typeof view.say !== 'function') return rawAnswer(answer);
  let said;
  try { said = view.say(structuredClone(answer)); } catch (error) { throw badView(error); }
  if (!isShort(said)) throw badView(new Error('say() returned no short text'));
  return said;
}

// An answer taken from a record: plain data where the view cannot describe it.
function saidOf(view, answer) {
  let said;
  try { said = sayOf(view, answer); } catch { said = rawAnswer(answer); }
  return said;
}

// A wrong answer never reads like the expected one.
function recordedSay(view, item, answer) {
  const said = saidOf(view, answer);
  return said === sayOf(view, item.expected) ? `${rawAnswer(answer)} (відрізняється від очікуваної)` : said;
}

function svg(shape) {
  const fields = own(SHAPES, shape?.type);
  if (!fields || !KINDS.includes(shape.kind) || !fields.every(name => Number.isFinite(shape[name]))) {
    throw badView(new Error('draw() returned an odd shape'));
  }
  const at = fields.map(name => `${name === 'w' ? 'width' : name === 'h' ? 'height' : name}="${shape[name]}"`).join(' ');
  if (shape.type !== 'text') return `<${shape.type} class="${shape.kind}" ${at}/>`;
  if (!isShort(shape.text)) throw badView(new Error('draw() returned a shape without a short text'));
  return `<text class="${shape.kind}" ${at}>${text(shape.text, 100)}</text>`;
}

const notDrawn = (caption, why) => `<figure><figcaption>${caption}</figcaption><p class="note">не намальовано: ${why}</p></figure>`;

function drawing(view, item, answer, caption) {
  if (typeof view.draw !== 'function') return '';
  let found;
  try { found = asData(view.draw(structuredClone(item.input), structuredClone(answer))); } catch (error) { throw badView(error); }
  if (isObject(found) && isShort(found.why, 200)) return notDrawn(caption, text(found.why, 250));
  const { width, height, title, shapes, notes = [] } = found ?? {};
  if (!(Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0 && isShort(title) &&
    Array.isArray(shapes) && shapes.length <= 200)) throw badView(new Error('draw() returned an odd size, title or list of shapes'));
  // Words under the drawing, where they wrap on a narrow window.
  if (!(Array.isArray(notes) && notes.length <= 8 && notes.every(note => isShort(note, 300)))) {
    throw badView(new Error('draw() returned odd notes'));
  }
  return [`<figure><figcaption>${caption}</figcaption>`,
    `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${text(title, 100)}">`,
    ...shapes.map(svg), '</svg>', ...notes.map(note => `<p class="note">${text(note, 300)}</p>`), '</figure>'].join('\n');
}

const recordedDrawing = (view, item, answer, caption) => {
  try { return drawing(view, item, answer, caption); } catch { return notDrawn(caption, 'відповідь не вдалося показати'); }
};

// The recorded answer beside the expected one.
const pair = (view, item, answer) => ['<div class="pair">',
  recordedDrawing(view, item, answer, `<span class="mark fail">✖</span> записана відповідь: <bdi>${text(recordedSay(view, item, answer), 100)}</bdi>`),
  drawing(view, item, item.expected, `<span class="mark ok">✔</span> очікувана відповідь: <bdi>${text(sayOf(view, item.expected), 100)}</bdi>`),
  '</div>'].join('\n');

const MARKS = { same: ['✔', 'ok'], diff: ['✖', 'fail'], none: ['–', 'dim'], unknown: ['?', 'wait'] };
const LEGEND = { same: 'збіг з очікуваною', diff: 'інша відповідь', none: 'не запускався або відповіді немає', unknown: 'запис цього не каже' };

// What the records say a run answered to one case. A record holds the failed ids and the counts
// of a group, not the passed ids: when they do not fit the cases of now, nothing is claimed.
// A run under earlier rules may have had another input or expected answer under the same id, so
// nothing of the case of now is said about it.
function outcome(view, records, run, item) {
  const { groups, failedChecks, counterexample, controlDigest: judgedBy } = run.record.data;
  const then = judgedBy !== records.control;
  const group = groups.find(found => found.name === item.group);
  if (!group) return ['none', 'не запускався в цьому записі'];
  if (group.passed === null) return ['none', 'відповіді немає'];
  const members = view.cases.filter(found => found.group === item.group);
  if (group.total !== members.length) return ['unknown', 'не відомо: перелік випадків відтоді змінився'];
  if (failedChecks.includes(item.id)) {
    if (then) {
      return ['diff', counterexample?.checkId === item.id
        ? `не пройдено за тодішніми правилами, відповідь у записі: <bdi>${text(saidOf(view, counterexample.actual), 100)}</bdi>`
        : 'не пройдено за тодішніми правилами, відповідь не записана'];
    }
    return ['diff', counterexample?.checkId === item.id
      ? `інша відповідь (записана): <bdi>${text(recordedSay(view, item, counterexample.actual), 100)}</bdi>`
      : 'не пройдено, відповідь не записана'];
  }
  if (members.filter(found => failedChecks.includes(found.id)).length !== group.total - group.passed) {
    return ['unknown', 'результат цього випадку не записано'];
  }
  return ['same', then ? 'пройдено за тодішніми правилами' : `збігається з очікуваною: <bdi>${text(sayOf(view, item.expected), 100)}</bdi>`];
}

function caseRow(view, records, runs, item, index, shown) {
  const results = runs.map(run => [run, ...outcome(view, records, run, item)]);
  for (const [, kind] of results) shown.add(kind);
  const cells = results.map(([run, kind]) => {
    const [sign, tone] = MARKS[kind];
    const old = run.record.data.controlDigest === records.control ? '' : ' old';
    // The column in words on each cell, for a reader far below the list of columns. The label
    // holds facts; a title takes their text only.
    const column = run.label.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').replace(/ (?=[,.;:)])/g, '').trim();
    return `<span title="${column}"><span class="cell ${tone}${old}">${sign}</span></span>`;
  });
  const recorded = new Map(runs.filter(run => run.record.data.controlDigest === records.control)
    .map(run => run.record.data.counterexample)
    .filter(found => found?.checkId === item.id).map(found => [JSON.stringify(found.actual), found.actual]));
  return [`<details id="case-${index}"${recorded.size ? ' open' : ''}>`,
    `<summary>${text(item.id, 80)} <span class="rule">${text(item.rule, 80)}</span>${cells.join('')}</summary>`,
    `<p>${text(groupLabel(view, item.group), 80)}; ${link(`pack/${item.source}`, `pack/${item.source}`)}</p>`,
    `<p>вхід: <code>${json(item.input)}</code></p>`,
    `<p>очікувано: <code>${json(item.expected)}</code></p>`,
    ...(recorded.size ? [...recorded.values()].map(answer => pair(view, item, answer))
      : [drawing(view, item, item.expected, `з очікуваною відповіддю: <bdi>${text(sayOf(view, item.expected), 100)}</bdi>`)]),
    '<ul class="answers">', ...results.map(([run, kind, words]) =>
      `<li><span class="mark ${MARKS[kind][1]}">${MARKS[kind][0]}</span> ${run.label} — ${words}${earlier(run.record, records)}</li>`),
    '</ul>', '</details>'].join('\n');
}

function caseSection(view, records, runs) {
  const out = ['<section id="cases">', '<h2>Випадки вимоги</h2>'];
  if (view.why) {
    out.push(`<p>Випадки й малюнки не показано: пакет не можна прочитати (${text(view.why, 60)}).</p>`, '</section>');
    return out.join('\n');
  }
  if (!view.cases.length) {
    out.push('<div class="scroll">', '<table>', '<tr><th>правило</th><th>перевірки</th></tr>');
    for (const rule of Object.keys(view.coverage)) {
      out.push(`<tr><td>${text(rule, 40)}</td><td>${view.coverage[rule].map(id => text(id, 80)).join(', ')}</td></tr>`);
    }
    out.push('</table>', '</div>', '</section>');
    return out.join('\n');
  }
  // A run of an earlier list of cases holds counts only: nothing can be said of one case.
  const stale = run => run.record.data.groups.some(group => group.passed !== null &&
    group.total !== view.cases.filter(item => item.group === group.name).length);
  const columns = runs.filter(run => !stale(run));
  const without = runs.filter(stale);
  if (without.length) {
    out.push(`<p class="note">Без стовпця, бо перелік випадків відтоді змінився і по випадках записи не кажуть (є лише лічильники): ${
      without.map(run => `${run.label}${earlier(run.record, records)}`).join('; ')}.</p>`);
  }
  const shown = new Set();
  const rows = view.cases.map((item, index) => caseRow(view, records, columns, item, index, shown));
  const legend = Object.entries(LEGEND).filter(([kind]) => shown.has(kind))
    .map(([kind, words]) => `<span class="${MARKS[kind][1]}">${MARKS[kind][0]}</span> ${words}`).join(', ');
  const dashed = columns.some(run => run.record.data.controlDigest !== records.control)
    ? '; сірий пунктир — запуск за попередніми правилами: ✔ там означає «пройдено за тодішніми»' : '';
  out.push('<p class="note">Стовпці — записані запуски й версії по порядку:</p>', '<ol class="columns">',
    ...columns.map(run => `<li>${run.label}${earlier(run.record, records)}</li>`), '</ol>',
    `<p class="note">${legend}${dashed}. Рядок відкривається.</p>`, '<div class="cases">', ...rows);
  out.push('</div>', '</section>');
  return out.join('\n');
}

// The known defect, large: what the refused version answered beside what the requirement asks.
function defectSection(view, records) {
  const bad = demoOf(records, 'REJECTED');
  const found = bad?.data.counterexample;
  const known = view.about?.defect;
  const headline = known && found?.checkId === known.checkId ? text(known.headline, 200) : 'Підготовлена дефектна версія, яку фабрика відхилила';
  const out = ['<section id="defect">', `<h2>${headline}</h2>`,
    '<p class="note">Це підготовлена демонстраційна версія з навмисним дефектом, а не код агента.</p>'];
  if (!found) {
    out.push(`<p>${NONE} запису про контрприклад</p>`, '</section>');
    return out.join('\n');
  }
  out.push(`<p>Контрприклад${fact(bad, 'counterexample.checkId')}· правило${fact(bad, 'counterexample.rule')}· вердикт ${
    verdictFact(bad)}${earlier(bad, records)}</p>`);
  const item = view.cases.find(one => one.id === found.checkId);
  if (item && bad.data.controlDigest === records.control) out.push(pair(view, item, found.actual));
  else if (view.why) out.push(`<p class="note">Малюнок не показано: пакет не можна прочитати (${text(view.why, 60)}).</p>`);
  else out.push(`<p>записана відповідь: <code>${json(found.actual)}</code></p>`, `<p>очікувана: <code>${json(found.expected)}</code></p>`);
  out.push('</section>');
  return out.join('\n');
}

// --- three runs ------------------------------------------------------------------------------

// The version of the requirement a record names; a record without one is of version 1.
const versionText = record => `вимога версії ${record.data.requirementVersion === undefined ? '1'
  : fact(record, 'requirementVersion')}`;

// The lines of two texts, each as kept, removed or added: the longest common run of lines stays.
function changedLines(before, after) {
  const split = code => plain(code, 65536, true).replace(/\n$/, '').split('\n');
  const [left, right] = [split(before), split(after)];
  if (left.length > 2000 || right.length > 2000) return null;
  const common = Array.from({ length: left.length + 1 }, () => new Array(right.length + 1).fill(0));
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) {
      common[i][j] = left[i] === right[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
    }
  }
  const out = [];
  for (let i = 0, j = 0; i < left.length || j < right.length;) {
    if (i < left.length && j < right.length && left[i] === right[j]) {
      out.push(['kept', left[i]]);
      i += 1;
      j += 1;
    } else if (i < left.length && (j === right.length || common[i + 1][j] >= common[i][j + 1])) out.push(['removed', left[i++]]);
    else out.push(['added', right[j++]]);
  }
  return out;
}

const CHANGE = { kept: line => line, removed: line => `<del>${line}</del>`, added: line => `<ins>${line}</ins>` };

function difference(before, after) {
  const found = changedLines(before, after);
  if (found === null) return '<p class="note">завеликий файл, рядки не порівняно</p>';
  if (found.every(([kind]) => kind === 'kept')) return '<p>жодного зміненого рядка</p>';
  const escaped = line => line.replace(/[&<>"']/g, one => ENTITIES[one]);
  return ['<ol class="code diff">', ...found.map(([kind, line]) => `<li class="${kind}">${CHANGE[kind](escaped(line))}</li>`), '</ol>'].join('\n');
}

const waivedWords = record => `Рев’ю пропущено за рішенням людини: <bdi>${text(record.data.review.waived, 200)}</bdi>`;

// What one recorded call says of the candidate it reviewed.
function callOutcome(records, record, valids) {
  const { data } = record;
  const why = data.reason ? fact(record, 'reason') : ' не записана';
  if (confirmedIn(data)) {
    if (!confirmedUnder(data, records.control)) {
      return 'дефект підтверджено за попереднім пакетом перевірки; повторення за чинним пакетом у записі немає';
    }
    const released = records.releases.find(one => one.data.candidateDigest === data.candidateDigest);
    return `<span class="mark fail">✖</span> підтверджено дефект (REVIEW_FOUND_DEFECT): ${released
      ? `це вже після релізу, код випущено${fact(released, 'releasedAt')}` : 'цей код не випускають'}`;
  }
  if (data.state !== 'FINISHED') return 'виклик не завершений, вартість невідома';
  if (data.findings?.some(finding => finding.outcome === 'NOT_REPEATED')) {
    return `не чинне, причина:${why}; є знахідки, які контролер ще не повторив`;
  }
  const dropped = data.dropped > 0 ? `; відкинуто знахідок:${fact(record, 'dropped')}` : '';
  if (valids.includes(record)) return `<span class="mark ok">✔</span> чинне, підтверджених дефектів немає${dropped}`;
  return data.result === 'NO_CONFIRMED_DEFECT'
    ? `підтверджених дефектів немає, але за чинним налаштуванням рев’ю не чинне${dropped}`
    : `не чинне, причина:${why}${dropped}`;
}

// What the reviews and the human's decision say of the code of one run.
function reviewLines(records, digest) {
  if (!digest) return [];
  const { valids } = reviewsOf(records, digest);
  const lines = records.reviews.filter(record => record.data.kind === 'candidate' && record.data.candidateDigest === digest)
    .map(record => `<p class="why">Рев’ю, виклик${fact(record, 'call')}: ${callOutcome(records, record, valids)}</p>`);
  // A refusal of this code that is noted on the call which holds the finding, of other code.
  for (const record of records.reviews.filter(one => refutedIn(one.data, digest, records.control))) {
    lines.push(`<p class="why">Відхилено за знахідкою рев’ю іншого кандидата, виклик${fact(record, 'call')}</p>`);
  }
  // The decision stands in the release of this code, or in a permission that is still in force.
  const released = records.releases.filter(record => record.data.candidateDigest === digest);
  const open = inForce(records, digest) ? [records.permission] : [];
  const waived = (released.length ? released : open).filter(record => record.data.review?.waived !== undefined).at(-1);
  if (waived) lines.push(`<p class="why">${waivedWords(waived)}</p>`);
  return lines;
}

// What a release of an accepted run lacks or has against it, said beside its verdict and with the
// same weight. Code that was released under rules without a review lacks nothing.
function releaseFlag(records, record) {
  const { verdict, candidateDigest } = record.data;
  // A prepared version is no candidate for a release.
  if (record.name !== undefined || verdict !== 'ACCEPTED' || !candidateDigest) return '';
  const { confirmed, earlier, valid } = reviewsOf(records, candidateDigest);
  const against = words => ` <span class="mark fail">✖</span><span class="fail">${words}</span>`;
  const lacks = words => ` <span class="mark wait">…</span><span class="wait">${words}</span>`;
  if (confirmed) return against('рев’ю: дефект');
  if (earlier) return against('рев’ю: дефект за попереднім пакетом');
  const released = records.releases.filter(one => one.data.candidateDigest === candidateDigest).at(-1);
  if (released && released.data.review?.waived === undefined) return '';
  const waived = released !== undefined ||
    (inForce(records, candidateDigest) && records.permission.data.review.waived !== undefined);
  if (valid !== null) return '';
  return lacks(waived ? 'без рев’ю: рішення людини' : 'без чинного рев’ю');
}

// One run as a card: which rules, which code, what came out.
function card(view, records, title, record, reviews = []) {
  const { data } = record;
  const out = ['<div class="card">', `<h3>${title}</h3>`];
  if (data.state !== 'FINISHED') {
    out.push(`<p>стан${fact(record, 'state')}— вартість невідома</p>`, '</div>');
    return out.join('\n');
  }
  out.push(`<p class="big">${verdictFact(record)}${data.reason ? fact(record, 'reason') : ''}${releaseFlag(records, record)}</p>`,
    `<p>${versionText(record)}, пакет${fact(record, 'controlDigest')}(${rulesNote(data.controlDigest, records.control)})</p>`,
    data.candidateDigest ? `<p>код${fact(record, 'candidateDigest')}</p>` : '<p>коду немає</p>',
    data.groups.length ? isolationLine(record) : '<p>кандидат не запускався</p>',
    '<ul class="rows">', counts(view, record), '</ul>', ...reviews, `<p>${link(record.file, 'запис')}</p>`, '</div>');
  return out.join('\n');
}

// The same released code under the rules it was accepted by and under newer rules that refuse
// it, then every attempt under those newer rules, in order, refused ones included.
function repairOf(view, records, refused) {
  const earlier = records.attempts.filter(record => record.data.state === 'FINISHED' && record.data.verdict === 'ACCEPTED' &&
    record.data.candidateDigest === refused.data.candidateDigest && record.data.controlDigest !== refused.data.controlDigest).at(-1);
  if (!earlier) return [];
  // Every attempt after it under this version of the requirement: a new approval of the control
  // package starts no second story.
  const later = records.attempts.slice(records.attempts.indexOf(earlier) + 1)
    .filter(record => versionOf(record.data) === versionOf(refused.data));
  // Only a later version of the requirement makes the old code one that was right before.
  const newer = versionOf(refused.data) > versionOf(earlier.data);
  const absent = (title, words) => `<div class="card absent">\n<h3>${title}</h3>\n<p>${words}</p>\n</div>`;
  // The refused run is the same code as the earlier one, whose card says what was decided about it.
  const lines = new Map([earlier, ...later].map(record => [record,
    record.data.state === 'FINISHED' ? reviewLines(records, record.data.candidateDigest) : []]));
  const accepted = later.filter(record => record.data.verdict === 'ACCEPTED');
  const run = (title, record) => card(view, records, title, record, [...lines.get(record) ?? [],
    ...(accepted.includes(record) && !lines.get(record).length ? ['<p class="note">Рев’ю цього коду: ще не запускалося.</p>'] : [])]);
  const left = records.attempts.length < records.policy.data.executor.maxAttempts;
  const out = [`<p class="note">${newer ? 'Код був правильним за тодішніми правилами і відхилений за правилом, погодженим пізніше.'
    : 'Той самий код відхилений чинним пакетом перевірки.'}</p>`, '<div class="cards">',
    run(`спроба агента${fact(earlier, 'attempt')}: за тодішніми правилами`, earlier),
    run(refused.data.controlDigest === records.control ? 'той самий код: за новими правилами'
      : 'той самий код: перевірка, що його відхилила', refused),
    ...later.map(record => run(`ремонт, спроба агента${fact(record, 'attempt')}: ${record.data.controlDigest === refused.data.controlDigest
      ? 'ті самі правила, що й відмова' : 'та сама версія вимоги, інший пакет перевірки'}`, record)),
    ...(later.length ? [] : [absent('ремонт: ще не запускався',
      'Агент за цими правилами ще не запускався. Тут з’явиться вердикт його спроби, лічильники випадків і код.')]),
    '</div>',
    ...(accepted.length || later.some(record => lines.get(record).length) ? [] : [
      `<p class="note"><strong>Рев’ю ремонту</strong> (перевірка коду, не запуск): ${left
        ? 'ще не запускалося. Тут з’явиться, що знайшла інша модель і чи відтворив це контролер, або записане рішення людини без рев’ю.'
        : 'прийнятого ремонту немає і спроби вичерпано, тому рев’ювати нічого.'}</p>`])];
  if (!later.some(record => record.code?.length)) out.push('<p class="note">Порівняння коду (змінені рядки) з’явиться разом із ремонтом.</p>');
  const found = refused.data.counterexample;
  const item = found ? view.cases.find(one => one.id === found.checkId) : undefined;
  if (found) {
    out.push(`<h3>Випадок, на якому той самий код відхилено:${fact(refused, 'counterexample.checkId')}· правило${
      fact(refused, 'counterexample.rule')}</h3>`);
    // The record holds no input: under an earlier package the case is drawn only while its expected
    // answer is the recorded one, and the page says where the drawing is from.
    const older = refused.data.controlDigest !== records.control;
    if (item && (!older || JSON.stringify(item.expected) === JSON.stringify(found.expected))) {
      if (older) out.push('<p class="note">Вхід випадку намальовано з чинного пакета; відповідь у записі зроблена за попереднім.</p>');
      out.push(pair(view, item, found.actual));
      for (const record of later.filter(one => one.data.state === 'FINISHED')) {
        const [kind, words] = outcome(view, records, { record }, item);
        out.push(`<p><span class="mark ${MARKS[kind][1]}">${MARKS[kind][0]}</span> спроба${fact(record, 'attempt')}на цьому випадку: ${words}</p>`);
      }
    } else {
      out.push(`<p>записана відповідь: <code>${json(found.actual)}</code></p>`, `<p>очікувана: <code>${json(found.expected)}</code></p>`);
    }
  }
  for (const record of later.filter(one => one.data.state === 'FINISHED' && one.code.length)) {
    const from = record.data.executor.startedFrom?.candidateDigest ?? refused.data.candidateDigest;
    const base = records.attempts.find(one => one.data.candidateDigest === from && one.code?.length) ?? earlier;
    for (const { path, code } of record.code) {
      const name = path.slice(record.data.candidateDir.length + 1);
      const before = base.code.find(file => file.path === `${base.data.candidateDir}/${name}`)?.code ?? '';
      out.push(`<details open><summary>Змінені рядки: спроба${fact(record, 'attempt')}проти коду, з якого вона почала, <bdi>${
        text(name)}</bdi></summary>`, '<p class="note">Знак мінус і закреслення: рядок прибрано; знак плюс: рядок додано.</p>',
        difference(before, code), '</details>');
    }
  }
  return out;
}

function repairSection(view, records) {
  const out = ['<section id="repair">', '<h2>Нове правило: той самий код і його ремонт</h2>'];
  const refusals = new Map();
  for (const record of records.checks.filter(one => one.data.verdict === 'REJECTED')) {
    const found = refusals.get(record.data.candidateDigest);
    refusals.set(record.data.candidateDigest, newest(found ? [found, record] : [record]));
  }
  const runs = [...refusals.values()].flatMap(refused => repairOf(view, records, refused));
  out.push(...(runs.length ? runs : [`<p>${NONE} запису про випущений код, відхилений новими правилами</p>`]), '</section>');
  return out.join('\n');
}

// --- the review ------------------------------------------------------------------------------

const REVIEW_KINDS = { 'known-defect': 'пошук відомого дефекту', candidate: 'перевірка кандидата' };

const reviewVerdict = record => record.data.state !== 'FINISHED' ? `${fact(record, 'state')}— вартість невідома`
  : record.data.result !== null ? fact(record, 'result') : fact(record, 'reason');

// Everything the reviewer wrote is shown as text and decides nothing by itself: the outcome of a
// finding is what the controller got when it repeated it.
function reviewSection(view, records) {
  const out = ['<section id="review">', '<h2>Рев’ю з чистим контекстом</h2>',
    '<p class="note">Інша модель без інструментів бачить лише вимогу, код і кількість відкритих прикладів. Знахідка рахується, тільки коли контролер відтворив її проти еталонної версії.</p>'];
  if (!records.reviews.length) {
    out.push(`<p>${NONE} запису: реліз потребує рев’ю або записаного рішення людини</p>`);
  }
  for (const record of records.reviews) {
    const { data } = record;
    out.push('<div class="run">', `<h3>виклик${fact(record, 'call')}: ${text(own(REVIEW_KINDS, data.kind) ?? data.kind, 60)} ${
      link(record.file, 'запис')}</h3>`, `<p>підсумок:${reviewVerdict(record)}· код${fact(record, 'candidateDigest')}</p>`);
    if (data.kind === 'known-defect' && data.state === 'FINISHED') {
      out.push(`<p class="note">Це перевірка самого рецензента на підготовленій версії з навмисним дефектом, а не на коді агента: ${
        data.result === 'QUALIFIED' ? 'відомий дефект знайдено, кваліфікацію пройдено' : 'кваліфікацію не пройдено'}.</p>`);
    }
    if (data.state === 'FINISHED' || data.findings?.length) {
      const { modelsUsed, costUsd, costReadable } = data.reviewer;
      out.push(`<p>модель, яку просили:${fact(record, 'reviewer.model')}(${fact(record, 'reviewer.kind')})${
        Array.isArray(modelsUsed) && modelsUsed.length
          ? `· за відповіддю CLI: ${modelsUsed.map((_, at) => fact(record, `reviewer.modelsUsed.${at}`)).join(', ')}` : ''
      }· вартість, USD:${Number.isFinite(costUsd) ? fact(record, 'reviewer.costUsd') : ` ${UNKNOWN}`}</p>`);
      if (costReadable === false) out.push(`<p class="note">вартість не прочитана: наступний виклик заблоковано, ціна невідома; межа виклику, USD:${fact(record, 'reviewer.countedUsd')}</p>`);
      if (data.dropped > 0) out.push(`<p class="why">відкинуто знахідок (їх форма або текст не зберігаються):${fact(record, 'dropped')}</p>`);
      else if (!data.findings.length) out.push('<p>знахідок немає</p>');
      data.findings.forEach((finding, index) => out.push(...findingOf(view, record, finding, index)));
      if (data.risks.length) {
        out.push('<p>ризики словами рецензента, не перевірені:</p>', '<ul>', ...data.risks.map(risk => `<li><bdi>${text(risk, 300)}</bdi></li>`), '</ul>');
      }
    }
    out.push('</div>');
  }
  out.push('</section>');
  return out.join('\n');
}

// One finding: what the reviewer wrote, and what the controller got when it repeated it.
function findingOf(view, record, finding, index) {
  const [sign, tone] = finding.outcome === 'CONFIRMED' ? ['✖', 'fail'] : finding.outcome === 'DISPUTED' ? ['–', 'dim'] : ['?', 'wait'];
  const said = (label, value) => value === null || value === undefined ? []
    : [`<li>${label}: <bdi>${text(saidOf(view, value), 100)}</bdi></li>`];
  return [
    `<p><span class="mark ${tone}">${sign}</span>${fact(record, `findings.${index}.outcome`)}· правило <bdi>${text(finding.rule, 20)}</bdi>${
      finding.outcome === 'NOT_REPEATED' ? ' — контролер ще не повторив' : ''}</p>`,
    ...(finding.outcome === 'CONFIRMED' && finding.asExpected === false
      ? ['<p class="note">Рецензент помилився в очікуваній відповіді або в правилі; кандидат однаково відповідає не так, як еталонна версія.</p>'] : []),
    '<ul>', `<li>вхід: <code>${json(finding.input)}</code></li>`,
    ...said('очікував рецензент', finding.expected),
    ...said('відповідь еталонної версії', finding.reference),
    ...said('відповідь кандидата', finding.candidate),
    `<li>слова рецензента: <bdi>${text(finding.why, 500)}</bdi></li>`,
    ...(finding.note ? [`<li>контролер: <bdi>${text(finding.note, 200)}</bdi></li>`] : []), '</ul>'
  ];
}

// What a permission or a release says about the review.
function reviewNote(record) {
  const { review } = record.data;
  if (review?.call !== undefined) return `· рев’ю: виклик${fact(record, 'review.call')}`;
  if (typeof review?.waived === 'string' && review.waived.trim() !== '') {
    return `· рев’ю пропущено за рішенням людини: <bdi>${text(review.waived, 200)}</bdi>`;
  }
  return review === undefined ? '· за правилами того дня рев’ю не вимагалося' : '· запис про рев’ю пошкоджений';
}

// --- drills, qualification, approvals --------------------------------------------------------

function drillSection(view, { drills, qualification, control }) {
  const out = ['<section id="drills">', '<h2>Навчальні відмови (дрили)</h2>'];
  if (!drills) {
    out.push(`<p>${NONE} запису</p>`);
  } else {
    const all = drills.data.failed === 0 && drills.data.notRun === 0;
    out.push(`<p class="summary">${fact(drills, 'passed')}із${fact(drills, 'total')}дрилів пройдено${all ? ': кожна несправність дала очікуваний результат' : ''}</p>`,
      `<p>не пройшли${fact(drills, 'failed')}· NOT RUN HERE, окремо від пройдених:${fact(drills, 'notRun')}· правила${
        fact(drills, 'controlDigest')}(${rulesNote(drills.data.controlDigest, control)})</p>`);
    const rows = drills.data.drills.map((drill, index) => {
      const principles = need(drills, `drills.${index}.principles`, isStrings);
      return { index, principles, first: principles[0] ?? '' };
    }).sort((left, right) => bytewise(left.first, right.first) || left.index - right.index);
    out.push('<details><summary>Усі дрили за пунктами</summary>', '<div class="scroll">', '<table class="drills">',
      '<tr><th>пункти</th><th>дрил</th><th>несправність</th><th>очікувано й отримано</th><th>стан</th></tr>');
    let group = null;
    for (const { index, principles, first } of rows) {
      const at = `drills.${index}`;
      const status = need(drills, `${at}.status`, isString);
      const [sign, tone] = status === 'pass' ? ['✔', 'ok'] : status === 'fail' ? ['✖', 'fail'] : ['–', 'dim'];
      out.push(`<tr class="${first === group ? 'same' : 'first'}"><td class="keep">`,
        ...principles.map((_, position) => fact(drills, `${at}.principles.${position}`)), '</td><td class="keep">',
        fact(drills, `${at}.id`), '</td><td>', text(need(drills, `${at}.fault`, isString), 300), '</td><td class="codes">',
        fact(drills, `${at}.expected`), '<br>', fact(drills, `${at}.observed`), `</td><td class="keep"><span class="mark ${tone}">${sign}</span>`,
        fact(drills, `${at}.status`), '</td></tr>');
      group = first;
    }
    out.push('</table>', '</div>', '</details>');
  }
  out.push('<h2>Кваліфікація перевірки</h2>');
  if (!qualification) {
    out.push(`<p>${NONE} запису</p>`);
  } else {
    out.push(`<p>пройдено:${fact(qualification, 'passed')}· повторів кожної версії:${fact(qualification, 'repeats')}· правила`
      + `${fact(qualification, 'controlDigest')}(${rulesNote(qualification.data.controlDigest, control)})</p>`,
      ...(qualification.data.versions.some(entry => entry?.status === 'not-run-here')
        ? ['<p class="note">Версії, які тут не запускалися, у це «пройдено» не входять.</p>'] : []), '<ul>');
    qualification.data.versions.forEach((entry, index) => {
      const at = `versions.${index}`;
      const expected = `<li>${versionLabel(view, need(qualification, `${at}.name`, isString))}: очікувано${fact(qualification, `${at}.expected.verdict`)}`;
      const adapter = entry?.adapter === undefined ? '' : `· адаптер${fact(qualification, `${at}.adapter`)}`;
      // Not run is never shown as a pass: no count of repeats, and it says so.
      out.push(entry?.status === 'not-run-here'
        ? `${expected}${adapter}· <span class="mark dim">–</span>${fact(qualification, `${at}.status`)} (це не пройдена перевірка)</li>`
        : `${expected}· відмінних повторів${fact(qualification, `${at}.differing`)}${adapter
          && `${adapter}· ізоляція:${fact(qualification, `${at}.isolation`)}`}</li>`);
    });
    out.push('</ul>');
  }
  out.push('</section>');
  return out.join('\n');
}

function approvalSection(records) {
  const { approval, factoryApproval, permission, releases, control, factory, attempts, checks, demos, drills, qualification, policy,
    reviews } = records;
  const out = ['<section id="approvals">', '<h2>Погодження, дозвіл і релізи</h2>', '<ul>'];
  for (const [label, record, field, digest] of [
    ['пакет перевірки', approval, 'controlDigest', control], ['рушій', factoryApproval, 'factoryDigest', factory]
  ]) {
    out.push(record
      ? `<li>${label}: людина погодила${fact(record, 'approvedAt')}${fact(record, field)}· ${record.data[field] === digest ? 'чинне' : 'застаріле'} · ім'я в ${link(record.file, 'записі')}</li>`
      : `<li>${label}: ${NONE} запису</li>`);
  }
  if (permission) {
    // The same test as on the first screen, so that the two places cannot disagree.
    const { permitted } = decide(records);
    out.push(`<li>дозвіл (${permitted ? 'чинний для кандидата' : 'не чинний для кандидата'}): людина дозволила${fact(permission, 'allowedAt')}кандидат${
      fact(permission, 'candidateDigest')}правила${fact(permission, 'controlDigest')}${reviewNote(permission)}· ім'я в ${link(permission.file, 'записі')}</li>`);
  } else {
    out.push(`<li>дозвіл: ${NONE} запису</li>`);
  }
  for (const record of releases) {
    out.push(`<li>реліз:${fact(record, 'releasedAt')}кандидат${fact(record, 'candidateDigest')}правила${fact(record, 'controlDigest')}${
      reviewNote(record)} ${link(record.file, 'запис')}</li>`);
  }
  const files = [policy, ...attempts, ...releases, ...checks, ...reviews, ...demos, drills, qualification, approval, factoryApproval, permission]
    .filter(Boolean);
  out.push('</ul>', '<h2>Записи, з яких зібрано сторінку</h2>', '<ul class="records">',
    ...files.map(record => `<li>${link(record.file, record.file)}</li>`), '</ul>', '</section>');
  return out.join('\n');
}

// --- the file --------------------------------------------------------------------------------

const hash = content => `'sha256-${createHash('sha256').update(content).digest('base64')}'`;

// A number stands on its own line, which shows as a space. The mark that follows it is moved up
// to its line, so that no space stands before it; the line break comes after the mark.
const tight = page => page.replace(/^(<a class="fact" .*<\/a>)\n+([,.;:!?)]+)(?=\s|<|$) ?/gm, '$1$2\n');

// The digest of the reviewer as it is set up now; a pack that does not load has none.
async function reviewerSetup(root) {
  let control;
  try { control = await loadControl(root); } catch { return null; }
  return reviewerNow(control);
}

export async function renderPage(root) {
  const records = { ...readRecords(root), reviewer: await reviewerSetup(root) };
  const view = await readView(root);
  const runs = runsOf(view, records);
  const policy = `default-src 'none'; script-src ${hash(SCRIPT)}; style-src ${hash(STYLE)}; base-uri 'none'; form-action 'none'`;
  return tight([
    '<!doctype html>', '<html lang="uk">', '<head>', '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${policy}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>Фабрика: чи можна дозволити кандидата</title>',
    `<style>${STYLE}</style>`, '</head>', '<body>', '<main>',
    decision(root, view, records, decide(records)),
    defectSection(view, records),
    repairSection(view, records),
    playerSection(view, records, runs),
    caseSection(view, records, [...runs, ...adapterColumns(view, records)]),
    attemptList(records),
    reviewSection(view, records),
    drillSection(view, records),
    approvalSection(records),
    '</main>', `<script>${SCRIPT}</script>`, '</body>', '</html>', ''
  ].join('\n'));
}

export async function writePage(root) {
  const file = join(root, PAGE);
  const html = await renderPage(root);
  writeBytes(file, html);
  return file;
}

// The section and the last number before the first line that differs, or on it.
function firstDifference(onDisk, rendered) {
  const [left, right] = [onDisk.split('\n'), rendered.split('\n')];
  let at = 0;
  while (at < left.length && left[at] === right[at]) at += 1;
  const before = right.slice(0, at + 1);
  const section = before.findLast(line => line.startsWith('<section id="'))?.split('"')[1] ?? 'head';
  const last = before.findLast(line => line.startsWith('<a class="fact"'));
  const [, field, records] = /data-field="([^"]*)" data-records="([^"]*)"/.exec(last ?? '') ?? [];
  return `section ${section}${records ? `, after ${records} ${field}` : ''}`;
}

export async function assertPageCurrent(root) {
  const file = join(root, PAGE);
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) throw new Refusal('PAGE_MISSING', PAGE);
  const onDisk = readFileSync(file);
  const rendered = await renderPage(root);
  if (!onDisk.equals(Buffer.from(rendered))) {
    throw new Refusal('PAGE_MISMATCH', oneLine(firstDifference(onDisk.toString('utf8'), rendered)));
  }
}

// For a refusal that may have written records first. A page that cannot be rebuilt does not
// replace the refusal.
export async function refreshPage(root) {
  await assertPageCurrent(root).catch(() => writePage(root))
    .catch(() => console.warn('warning: the page could not be rebuilt; run: page'));
}
