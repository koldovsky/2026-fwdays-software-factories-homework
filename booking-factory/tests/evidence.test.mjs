// The texts of the repository are bound to the committed evidence: a score, a path or a digest that
// the records do not back is a failing test. It reads the real folder and writes nothing. It
// fails until a human has approved, `evidence` has written proof/ and the texts are filled in.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { editable, readCandidate } from '../lib/check.mjs';
import { REASONS, controlDigest, factoryDigest, treeDigest, walk } from '../lib/control.mjs';
import { runDrills } from '../lib/drills.mjs';
import { price } from '../lib/evidence.mjs';
import { renderPage } from '../lib/page.mjs';
import { assertPageCounts } from '../lib/page-check.mjs';
import { REAL_ROOT, changeJson, copyFactory, json, putJson, read, tempDir } from './helpers.mjs';

const REPOSITORY = join(REAL_ROOT, '..');
const TEXTS = {
  readme: join(REAL_ROOT, 'README.md'),
  assessment: join(REPOSITORY, 'factory-assessment.md')
};
const here = path => join(REAL_ROOT, path);
const load = path => {
  assert.ok(existsSync(here(path)), `${path} does not exist: run approve and evidence first`);
  return json(here(path));
};

const rows = (text = read(TEXTS.assessment)) => {
  const found = [...text.matchAll(/^- (\d\.\d) \| (0|1|2|н\/з) \| (.*)$/gm)]
    .map(([, principle, score, note]) => ({ principle, score, note: note.trim() }));
  assert.equal(new Set(found.map(row => row.principle)).size, 35);
  assert.equal(found.length, 35);
  return found;
};
const scored = (...scores) => rows().filter(row => scores.includes(row.score));
const exists = path => existsSync(join(REPOSITORY, path)) || existsSync(here(path));
// Records of one kind, such as proof/executor/attempt-<n>.json; none is a valid answer.
const records = (folder, prefix) => existsSync(here(folder))
  ? readdirSync(here(folder)).filter(name => new RegExp(`^${prefix}-\\d+\\.json$`).test(name)).map(name => json(here(`${folder}/${name}`)))
  : [];
const releases = () => records('released', 'release').filter(record => record.state === 'FINISHED')
  .sort((left, right) => left.releasedAt.localeCompare(right.releasedAt));
// The newest check of one code. `evidence` checks only the code that stands released, so the newest
// record of an earlier release may be one of earlier rules.
const latestCheck = (digest, checks = records('proof/released', 'check')) => checks
  .filter(check => check.candidateDigest === digest).sort((left, right) => left.check - right.check).at(-1);
// The check of the bytes that stand released now, under the rules as they are now.
const releasedCheck = () => records('proof/released', 'check').find(check =>
  check.controlDigest === controlDigest(REAL_ROOT) && check.candidateDigest === releases().at(-1).candidateDigest);

function assertTwos(found, drills) {
  const twos = found.filter(row => row.score === '2');
  assert.ok(twos.length > 0);
  for (const { principle, note } of twos) {
    const named = [...new Set(note.match(/\bD\d\d[a-z]?/g) ?? [])];
    assert.ok(named.length > 0, `${principle} names no drill`);
    for (const name of named) {
      const lines = drills.filter(drill => drill.id === name || new RegExp(`^${name}[a-z]$`).test(drill.id));
      assert.ok(lines.length > 0, `${principle}: ${name} is not in proof/drills.json`);
      for (const line of lines) {
        assert.equal(line.status, 'pass', `${principle}: ${line.id} did not pass`);
        assert.ok(line.principles.includes(principle), `${line.id} does not list ${principle}`);
      }
    }
  }
}

describe('scores', () => {
  test('every score of 2 names a drill that passed and lists that principle', () => {
    assertTwos(rows(), load('proof/drills.json').drills);
  });

  test('control: a score of 2 on a wrong drill, on none, or on a failed one is refused', () => {
    const text = read(TEXTS.assessment);
    const { drills } = load('proof/drills.json');
    const line = /^- 6\.4 \| [012] \| .*$/m;
    assert.match(text, line);
    for (const note of ['booking-factory/proof/drills.json: D12', 'booking-factory/proof/drills.json: D99', 'booking-factory/summary.html']) {
      assert.throws(() => assertTwos(rows(text.replace(line, `- 6.4 | 2 | ${note}`)), drills), assert.AssertionError, note);
    }
    // The row of 6.4 as a 2, whatever it is scored now: its own note holds, and not with a failed drill.
    const raised = rows(text.replace(/^- 6\.4 \| [012] \|/m, '- 6.4 | 2 |'));
    assertTwos(raised, drills);
    for (const name of ['D51', 'D52', 'D54']) {
      const failed = drills.map(drill => drill.id === name ? { ...drill, status: 'fail' } : drill);
      assert.throws(() => assertTwos(raised, failed), assert.AssertionError, name);
    }
  });

  // 2.4 and 4.4 rest on drills with a stand-in reviewer and, for a score of 2, on a real review:
  // every drill of the list has to be named and passed, and the record the note names has to be one.
  const STAND_IN = { '2.4': ['D27'], '4.4': ['D24', 'D25', 'D26'] };
  const REAL = {
    '2.4': call => call.kind === 'candidate',
    '4.4': call => call.kind === 'known-defect' && call.result === 'QUALIFIED'
  };
  // "D24–D26" names D24, D25 and D26.
  const spelled = note => note.replace(/\bD(\d\d)[–-]D(\d\d)\b/g, (whole, from, to) => Array.from(
    { length: to - from + 1 }, (_, i) => `D${String(Number(from) + i).padStart(2, '0')}`).join(', '));
  const assertReviewScores = (found, drills, reviews) => {
    for (const [principle, needed] of Object.entries(STAND_IN)) {
      const row = found.find(one => one.principle === principle);
      if (row.score !== '1' && row.score !== '2') continue;
      const named = spelled(row.note).match(/\bD\d\d[a-z]?/g) ?? [];
      for (const name of needed) assert.ok(named.includes(name), `${principle} does not name ${name}`);
      for (const name of named) {
        const line = drills.find(drill => drill.id === name);
        assert.ok(line?.status === 'pass' && line.principles.includes(principle), `${principle}: ${name} is not a passed drill of it`);
      }
      if (row.score !== '2') continue;
      const calls = [...row.note.matchAll(/\bcall-(\d+)\.json/g)].map(([, number]) => reviews.find(call => call.call === Number(number)));
      assert.ok(calls.length > 0 && calls.every(call => call?.state === 'FINISHED' && call.reviewer.kind === 'claude-code' &&
        REAL[principle](call)), `${principle} is 2 and does not name the record of its real review`);
    }
  };

  test('2.4 and 4.4 name passed drills and, at 2, a real review; control: each missing proof is refused', () => {
    const { drills } = load('proof/drills.json');
    const reviews = records('proof/review', 'call');
    const found = rows();
    assertReviewScores(found, drills, reviews);
    const noted = (principle, note) => found.map(row => row.principle === principle ? { ...row, note } : row);
    for (const name of ['D27', 'D24', 'D25', 'D26']) {
      const failed = drills.map(drill => drill.id === name ? { ...drill, status: 'fail' } : drill);
      assert.throws(() => assertReviewScores(found, failed, reviews), assert.AssertionError, name);
    }
    for (const [principle, note] of [
      ['2.4', 'D24 proof/review/call-2.json'], ['4.4', 'D99 proof/review/call-1.json'], ['4.4', 'README.md'],
      ['2.4', 'D27'], ['2.4', 'D27 proof/review/call-9.json'], ['2.4', 'D27 proof/review/call-1.json'],
      ['4.4', 'D24–D26'], ['4.4', 'D24–D26 proof/review/call-2.json']
    ]) {
      assert.throws(() => assertReviewScores(noted(principle, note), drills, reviews), assert.AssertionError, note);
    }
    const unfinished = reviews.map(call => ({ ...call, state: 'STARTED' }));
    assert.throws(() => assertReviewScores(found, drills, unfinished), assert.AssertionError);
    assert.throws(() => assertReviewScores(found, drills, []), assert.AssertionError);
  });

  test('every reason code in a note is the expected one of a drill the note names', () => {
    const { drills } = load('proof/drills.json');
    for (const { principle, note } of scored('1', '2')) {
      // "D41a–c" names D41a, D41b and D41c.
      const text = note.replace(/\b(D\d\d)([a-z])[–-]([a-z])\b/g, (whole, id, from, to) => Array.from(
        { length: to.charCodeAt(0) - from.charCodeAt(0) + 1 }, (_, i) => id + String.fromCharCode(from.charCodeAt(0) + i)).join(', '));
      const named = text.match(/\bD\d\d[a-z]?/g) ?? [];
      const expected = drills.filter(drill => named.some(name => drill.id === name || new RegExp(`^${name}[a-z]$`).test(drill.id)))
        .map(drill => drill.expected);
      for (const code of note.match(/\b[A-Z]+(?:_[A-Z]+)*\b/g) ?? []) {
        if (REASONS.includes(code)) assert.ok(expected.includes(code), `${principle}: no named drill expects ${code}`);
      }
    }
  });

  test('every score of 1 or 2 starts with a path, and every path named exists', () => {
    for (const { principle, note } of scored('1', '2')) {
      const first = note.split(/[\s:;,]/)[0].replaceAll('`', '');
      assert.ok(first.includes('/') && exists(first), `${principle} does not start with an existing path: ${first}`);
      for (const path of note.match(/(?:booking-factory|proof|tests|pack|lib|permits|released)\/[\w./-]*\w/g) ?? []) {
        assert.ok(exists(path), `${principle} names a missing path: ${path}`);
      }
    }
  });

  test('2.4, 3.2, 4.4 and 6.2 are 2 only with a finished review by the real CLI', () => {
    const reviews = records('proof/review', 'call').filter(call => call.state === 'FINISHED');
    for (const { principle } of scored('2').filter(row => ['2.4', '3.2', '4.4', '6.2'].includes(row.principle))) {
      assert.ok(reviews.length > 0, `${principle} is 2 without a review record`);
      if (principle === '4.4') assert.ok(reviews.some(call => call.result === 'QUALIFIED'), '4.4 needs a qualified reviewer');
      if (principle === '6.2') {
        assert.ok(reviews.some(call => call.result === 'QUALIFIED') &&
          reviews.some(call => ['NO_CONFIRMED_DEFECT', 'REVIEW_FOUND_DEFECT'].includes(call.result)), '6.2 needs a candidate review');
      }
    }
  });

  test('6.3 is 2 only with a paid attempt of known cost', () => {
    const known = records('proof/executor', 'attempt').some(record =>
      record.state === 'FINISHED' && record.executor?.kind === 'claude-code' && record.executor.costUsd > 0);
    if (scored('2').some(row => row.principle === '6.3')) assert.ok(known, '6.3 is 2 without a paid attempt of known cost');
    else assert.equal(rows().filter(row => row.principle === '6.3').length, 1);
  });
});

// permits/release.json is the permission of the last release, unless the human has given another
// one since: that one is for what comes next.
function assertPermit(last, permit) {
  assert.equal(permit.requirement, last.requirement);
  if (permit.allowedAt > last.releasedAt) return;
  assert.deepEqual([permit.candidateDigest, permit.controlDigest, permit.allowedBy],
    [last.candidateDigest, last.controlDigest, last.allowedBy]);
}

describe('digests and reports', () => {
  const committed = () => ['proof', 'permits', 'released'].flatMap(folder => existsSync(here(folder))
    ? walk(here(folder)).filter(({ path }) => path.endsWith('.json')).map(({ path }) => read(here(`${folder}/${path}`))) : []);

  test('no placeholder is left in the texts', () => {
    for (const path of Object.values(TEXTS)) assert.doesNotMatch(read(path), /\{\{[A-Z_]+\}\}/, path);
  });

  test('every digest in the texts is in a committed record', () => {
    const known = committed().flatMap(text => text.match(/\b[0-9a-f]{64}\b/g) ?? []);
    assert.ok(known.length > 0, 'there is no committed record with a digest');
    for (const path of Object.values(TEXTS)) {
      for (const digest of read(path).match(/\b[0-9a-f]{12,64}\b/g) ?? []) {
        assert.ok(known.some(full => full.startsWith(digest)), `${path}: unknown digest ${digest}`);
      }
    }
  });

  test('the texts show the digests of both demo verdicts', () => {
    const short = name => load(`proof/demo-${name}.json`).candidateDigest.slice(0, 12);
    const [defective, fixed, control] = [short('defective'), short('fixed'), load('proof/demo-fixed.json').controlDigest.slice(0, 12)];
    for (const digest of [defective, fixed, control]) {
      assert.ok(read(TEXTS.readme).includes(digest), `README.md lacks ${digest}`);
    }
    // Each verdict line of the README names its own candidate, under the current rules.
    for (const [verdict, candidate] of [['REJECTED', defective], ['ACCEPTED', fixed]]) {
      const line = new RegExp(`^${verdict} .*candidate ${candidate}  control ${control} `, 'm');
      assert.match(read(TEXTS.readme), line, `README.md lacks the ${verdict} line of ${candidate}`);
    }
  });

  test('the approvals are for the current files', () => {
    assert.equal(load('permits/approval.json').controlDigest, controlDigest(REAL_ROOT));
    assert.equal(load('permits/factory-approval.json').factoryDigest, factoryDigest(REAL_ROOT));
  });

  // released/ holds the release records beside the released files. As `release` reads its result
  // back, the digest is that of the files in the editable paths; nothing else may be there.
  const releasedDigest = () => {
    const { editablePaths } = json(here('pack/policy.json'));
    const files = new Map();
    for (const { path, regular } of walk(here('released'))) {
      assert.ok(regular, `released/${path} is not a regular file`);
      if (editable(editablePaths, path)) files.set(path, readFileSync(here(`released/${path}`)));
      else assert.match(path, /^release-[1-9]\d*\.json$/, `released/${path} is neither a released file nor a release record`);
    }
    return treeDigest(files);
  };

  const candidateDigest = folder => {
    const base = new Map(walk(here('pack/target')).map(({ path }) => [path, Buffer.from(read(here(`pack/target/${path}`)))]));
    return readCandidate(here(folder), { base, ...json(here('pack/policy.json')) }).digest;
  };

  for (const [name, verdict] of [['defective', 'REJECTED'], ['fixed', 'ACCEPTED']]) {
    test(`proof/demo-${name}.json is ${verdict} for the committed bytes and the current rules`, () => {
      const report = load(`proof/demo-${name}.json`);
      assert.equal(report.verdict, verdict);
      assert.equal(report.controlDigest, controlDigest(REAL_ROOT));
      assert.equal(report.candidateDir, `pack/versions/${name}`);
      // The refusal must be the sealed one: the same verdict for another reason proves nothing.
      const { expect } = json(here('pack/versions.json')).versions.find(version => version.name === name);
      assert.deepEqual([report.reason, report.failedChecks], [expect.reason, expect.failedChecks]);
      assert.equal(report.candidateDigest, candidateDigest(report.candidateDir));
    });
  }

  test('proof/drills.json and proof/qualification.json are of the current files and all passed', () => {
    const drills = load('proof/drills.json');
    assert.equal(drills.controlDigest, controlDigest(REAL_ROOT));
    assert.equal(drills.factoryDigest, factoryDigest(REAL_ROOT));
    assert.equal(drills.failed, 0);
    assert.equal(drills.notRun, 0);
    const qualification = load('proof/qualification.json');
    assert.equal(qualification.controlDigest, controlDigest(REAL_ROOT));
    assert.equal(qualification.factoryDigest, factoryDigest(REAL_ROOT));
    assert.equal(qualification.passed, true);
  });

  // Paid records may be older than the last approval; they still have to match their bytes.
  test('every kept candidate matches the digest of its record', () => {
    for (const record of records('proof/executor', 'attempt')) {
      if (record.verdict === 'ACCEPTED') {
        assert.equal(record.candidateDir, `proof/executor/attempt-${record.attempt}`, `attempt ${record.attempt} keeps no candidate`);
      }
      if (record.candidateDir) assert.equal(record.candidateDigest, candidateDigest(record.candidateDir), record.candidateDir);
    }
    const release = releases().at(-1);
    if (release) assert.equal(release.candidateDigest, releasedDigest(), 'released/ differs from its record');
  });

  test('every release is of an accepted attempt, and the permit allows the last one', () => {
    const attempts = records('proof/executor', 'attempt');
    const finished = releases();
    for (const release of finished) {
      const attempt = attempts.find(record => record.runId === release.report);
      assert.ok(attempt, `no attempt record has the report id ${release.report}`);
      assert.deepEqual([attempt.verdict, attempt.candidateDigest, attempt.controlDigest, attempt.requirement],
        ['ACCEPTED', release.candidateDigest, release.controlDigest, release.requirement]);
      assert.equal(release.recheck.verdict, 'ACCEPTED');
      assert.ok(release.recheck.groups.length > 0 && release.recheck.groups.every(group => group.passed === group.total));
    }
    const last = finished.at(-1);
    if (last) assertPermit(last, load('permits/release.json'));
  });

  test('control: the permission of the last release is checked, a later one is not', () => {
    const last = { candidateDigest: 'a', controlDigest: 'c', requirement: 'R', allowedBy: 'n', releasedAt: '2026-01-02T00:00:00.000Z' };
    const own = { ...last, allowedAt: '2026-01-01T00:00:00.000Z' };
    assertPermit(last, own);
    for (const change of [{ candidateDigest: 'b' }, { controlDigest: 'd' }, { allowedBy: 'm' }, { requirement: 'S' }]) {
      assert.throws(() => assertPermit(last, { ...own, ...change }), assert.AssertionError, JSON.stringify(change));
    }
    assertPermit(last, { ...own, candidateDigest: 'b', allowedAt: '2026-01-03T00:00:00.000Z' });
    assert.throws(() => assertPermit(last, { ...own, requirement: 'S', allowedAt: '2026-01-03T00:00:00.000Z' }), assert.AssertionError);
  });

  // Amounts with three or more decimals are measured ones; the limits have two. The price is all
  // paid calls, reviews included, over the accepted changes.
  test('the cost and the price in the texts are those of the paid records; control: a wrong one is found', () => {
    const real = (folder, prefix, holder) => records(folder, prefix).filter(record => record[holder]?.kind === 'claude-code');
    const attempts = real('proof/executor', 'attempt', 'executor');
    const reviews = real('proof/review', 'call', 'reviewer');
    for (const record of attempts) {
      const { costUsd, limits } = record.executor;
      assert.ok(costUsd > 0 && costUsd <= limits.maxUsdPerAttempt, `attempt ${record.attempt}: ${costUsd} USD`);
    }
    const spent = list => list.reduce((sum, cost) => sum + cost, 0);
    const reviewCosts = reviews.map(record => record.reviewer.costUsd);
    const costs = [...attempts.map(record => record.executor.costUsd), ...reviewCosts];
    assert.ok(costs.every(cost => cost > 0));
    const { usd, totalUsd, calls, reviews: reviewed, accepted } = price(REAL_ROOT);
    assert.deepEqual([calls, reviewed], [attempts.length + reviews.length, reviews.length]);
    assert.equal(totalUsd.toFixed(6), spent(costs).toFixed(6));
    assert.equal(accepted, new Set(attempts.filter(record => record.verdict === 'ACCEPTED')
      .map(record => record.requirementVersion ?? 1)).size);
    assert.equal(usd, totalUsd / accepted);
    const amounts = [usd, totalUsd, spent(reviewCosts), ...costs];
    const problems = texts => {
      const found = [];
      for (const [name, text] of Object.entries(texts)) {
        for (const [, shown] of text.matchAll(/(\d+\.\d{3,}) ?USD/g)) {
          const places = shown.split('.')[1].length;
          if (!amounts.some(amount => amount.toFixed(places) === shown)) found.push(`${name}: ${shown} USD is in no record`);
        }
      }
      const row = `${usd.toFixed(4)} USD за прийняту зміну; платних викликів ${calls} (рев'ю ${reviewed}), витрачено ${
        totalUsd.toFixed(4)} USD, прийнятих змін ${accepted} |`;
      if (!texts.readme.includes(row)) found.push('README.md: the row of the price');
      if (!texts.assessment.includes(`Витрачено ${totalUsd.toFixed(4)} USD`)) found.push('factory-assessment.md: the sum spent');
      return found;
    };
    const texts = { readme: read(TEXTS.readme), assessment: read(TEXTS.assessment) };
    assert.deepEqual(problems(texts), []);
    for (const [name, from, to] of [
      ['readme', usd.toFixed(4), totalUsd.toFixed(4)], ['readme', `витрачено ${totalUsd.toFixed(4)}`, 'витрачено 0.9999'],
      ['readme', `платних викликів ${calls}`, `платних викликів ${attempts.length}`],
      ['readme', `прийнятих змін ${accepted}`, `прийнятих змін ${accepted + 1}`],
      ['assessment', totalUsd.toFixed(4), '0.9999']
    ]) {
      const changed = { ...texts, [name]: texts[name].replace(from, to) };
      assert.notEqual(changed[name], texts[name], `${from} is not in the text`);
      assert.ok(problems(changed).length > 0, `${from} -> ${to}`);
    }
  });
});

// The committed page is a view of the committed records: `page` would change nothing.
describe('the committed page', () => {
  test('summary.html is the page of the committed records and passes the recount', async () => {
    assert.ok(existsSync(here('summary.html')), 'summary.html does not exist: run approve, evidence and page first');
    assertPageCounts(REAL_ROOT);
    assert.equal(read(here('summary.html')), await renderPage(REAL_ROOT), 'summary.html differs from the records: run page');
  });
});

// --- the sentences of the texts that carry numbers ---------------------------------------------

// A digest that is in some record satisfies the test above in any sentence. These sentences are
// compared with the one record each of them speaks of.
const short = digest => digest.slice(0, 12);
function recorded() {
  const [first, release] = [releases()[0], releases().at(-1)];
  const attempts = records('proof/executor', 'attempt');
  return {
    control: controlDigest(REAL_ROOT),
    demos: ['defective', 'fixed'].map(name => load(`proof/demo-${name}.json`)),
    attempt: load('proof/executor/attempt-1.json'),
    // The repair: the attempt whose bytes stand released now.
    repair: attempts.find(record => record.runId === release.report),
    release,
    check: load('proof/released/check-1.json'),
    // The newest check of the first released code: the second run.
    refused: latestCheck(first.candidateDigest),
    // The one the texts call current: the released bytes under the rules as they are now.
    current: releasedCheck(),
    drills: load('proof/drills.json').drills,
    totals: read(here('summary.html')).match(/data-rule="total"/g).length,
    checks: records('proof/released', 'check'),
    open: json(here('pack/target/public-cases.json')).cases.length,
    hidden: json(here('pack/holdout-cases.json')).cases.length
  };
}

const counts = record => record.groups.map(group => `${group.passed}/${group.total}`);
const escaped = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// "D05a, D05b" and "D41a–c" in the first column of the drill table of the README.
const idsOf = cell => cell.replace(/(D\d\d)([a-z])–([a-z])/, (whole, id, from, to) => Array.from(
  { length: to.charCodeAt(0) - from.charCodeAt(0) + 1 }, (_, i) => id + String.fromCharCode(from.charCodeAt(0) + i)).join(', '))
  .split(', ');
const sorted = list => [...new Set(list)].sort().join(' ');

function textProblems({ readme, assessment }, found) {
  const problems = [];
  const need = (text, pattern, what) => { if (!pattern.test(text)) problems.push(what); };
  for (const demo of found.demos) {
    const [open, hidden] = counts(demo);
    need(readme, new RegExp(`^${demo.verdict} +${escaped(demo.reason ?? '-')}  candidate ${short(demo.candidateDigest)}  control ${
      short(found.control)}  public ${open}  holdout ${hidden}${demo.failedChecks.map(id => `  ${id}`).join('')}$`, 'm'), `the ${demo.verdict} line`);
  }
  const current = [...readme.matchAll(/чинний control `([0-9a-f]+)`/g)];
  if (!current.length || current.some(([, digest]) => digest !== short(found.control))) problems.push('the current control digest');
  const [open, hidden] = counts(found.attempt);
  need(readme, new RegExp(`\`${found.attempt.verdict}\`, відкриті ${open}, holdout ${hidden}, кандидат \`${
    short(found.attempt.candidateDigest)}\`, control \`${short(found.attempt.controlDigest)}\``), 'the row of the real run');
  const { refused, repair, release } = found;
  const version = release.requirementVersion;
  if (refused?.verdict !== 'REJECTED' || repair?.candidateDigest !== release.candidateDigest) problems.push('the records of the three runs');
  need(readme, new RegExp(`Справжній агент: \`${found.attempt.verdict}\` за версією ${found.attempt.requirementVersion ?? 1
  }; за версією ${version} відхилено; ремонт \`${repair?.verdict}\` \\(\`${short(release.candidateDigest)}\`\\), реліз версії ${
    version}\\.`), 'the real agent line');
  const [checkOpen, checkHidden] = counts(found.check);
  need(readme, new RegExp(`proof/released/check-1\\.json\`: \`${found.check.verdict}\`, відкриті ${checkOpen}, holdout ${checkHidden}, control \`${
    short(found.check.controlDigest)}\``), 'the sentence on the check of the released code');
  const now = found.current;
  const [nowOpen, nowHidden] = now ? counts(now) : [];
  const where = now?.isolation === 'container' ? ', перевірено в контейнері без мережі' : '';
  need(readme, new RegExp(`Чинний запис, \`proof/released/check-${now?.check}\\.json\`: \`${now?.verdict}\`, відкриті ${
    nowOpen}, holdout ${nowHidden}, control \`${short(now?.controlDigest ?? '')}\`${where}\\.`), 'the sentence on the current check of the released code');

  // Every record of a check has its own sentence, the earlier ones too.
  for (const check of found.checks) {
    const [open, hidden] = counts(check);
    need(readme, new RegExp(`proof/released/check-${check.check}\\.json\`: \`${check.verdict}\`, відкриті ${open}, holdout ${
      hidden}, control \`${short(check.controlDigest)}\``), `the sentence on check ${check.check}`);
  }
  for (const [, number, verdict] of readme.matchAll(/\[check-(\d+)\]\(proof\/released\/check-\d+\.json\), `([A-Z_]+)`/g)) {
    if (found.checks.find(check => check.check === Number(number))?.verdict !== verdict) problems.push(`the link to check ${number}`);
  }
  // The second run of the table and every mention of its first refused case and of its counts.
  if (refused) {
    const [open, hidden] = counts(refused);
    const first = refused.failedChecks[0] ?? '-';
    need(readme, new RegExp(`^\\| 2 \\|.*\\| ${open} \\| ${hidden} \\| \`${refused.verdict}\`, \`${refused.reason}\`, перший ${first} \\|.*check-${
      refused.check}\\.json`, 'm'), 'the row of the second run');
    const named = [...readme.matchAll(/(?:перший|випадок —|випадок (?=H)) ?(H\d\d)/g)];
    if (!named.length || named.some(([, id]) => id !== first)) problems.push('the first refused case');
  }
  // The third run is the released repair; the tiles of the page are those of its check.
  if (now && repair) {
    const [open, hidden] = counts(repair);
    need(readme, new RegExp(`^\\| 3 \\|.*ремонт агента \`${short(repair.candidateDigest)}\` \\| ${open} \\| ${hidden} \\| \`${
      repair.verdict}\`.*attempt-${repair.attempt}\\.json.*release-${releases().length}\\.json.*check-${now.check}\\.json`, 'm'), 'the row of the third run');
    for (const group of now.groups) {
      const shown = `«${group.passed} із ${group.total}»`;
      if (!readme.includes(shown)) problems.push(`the page tile ${shown}`);
    }
  }
  need(readme, new RegExp(`${found.open} відкриті приклади та приховані \\(holdout: \\d+ за версією 1, ${found.hidden} за версією 2\\)`), 'the counts of cases');
  need(readme, new RegExp(`${found.open} відкриті й ${found.hidden} прихованих`), 'the counts of cases in the table of the page');
  // What `trace` answers until a release under the current version has its review or waiver.
  need(readme, /вивід закінчується `TRACE INCOMPLETE`/, 'what trace answers');
  const scores = Object.fromEntries(['2', '1', '0', 'н/з'].map(score => [score, rows(assessment).filter(row => row.score === score).length]));
  need(assessment, new RegExp(`Підсумок оцінок:\\*\\* ${Object.entries({ 2: scores[2], 1: scores[1], 0: scores[0], 'н/з': scores['н/з'] })
    .sort(([left], [right]) => ['2', '1', '0', 'н/з'].indexOf(left) - ['2', '1', '0', 'н/з'].indexOf(right))
    .map(([score, count]) => `${score} — ${count}`).join(', ')}\\.`), 'the totals of the scores');

  // A base line has no fault: it is not a row of the table and has no drill number.
  const isBase = drill => drill.id.startsWith('BASE');
  const lines = found.drills.filter(drill => !isBase(drill));
  const numbers = new Set(lines.map(drill => drill.id.slice(0, 3))).size;
  const bases = found.drills.filter(isBase).map(drill => drill.id).join(' і ');
  need(readme, new RegExp(`${numbers} дрил(?:ів)?, ${found.drills.length} рядк(?:и|ів) разом із ${bases}(?![\\w-]| і )`), 'the number of drills');
  const listed = [];
  for (const [, cell, codes, principles] of readme.matchAll(/^\| (D\d\d[^|]*?) \|[^|]*\| ([^|]*?) \| ([\d., ]+?) \|$/gm)) {
    const ids = idsOf(cell);
    listed.push(...ids);
    const of = lines.filter(drill => ids.includes(drill.id));
    const shown = [...codes.matchAll(/`([A-Z_]+)`/g)].map(match => match[1]).filter(code => REASONS.includes(code));
    if (shown.length && sorted(shown) !== sorted(of.map(drill => drill.expected))) problems.push(`the codes of ${cell}`);
    if (sorted(principles.split(', ')) !== sorted(of.flatMap(drill => drill.principles))) problems.push(`the principles of ${cell}`);
  }
  if ([...listed].sort().join() !== lines.map(drill => drill.id).sort().join()) problems.push('the list of drills');

  for (const [name, text] of [['README.md', readme], ['factory-assessment.md', assessment]]) {
    const totals = [...text.matchAll(/(\d+) підсумк/g)];
    if (!totals.length || totals.some(([, value]) => Number(value) !== found.totals)) problems.push(`${name}: the number of recounted totals`);
  }
  need(readme, new RegExp(`Кодів причин ${REASONS.length}\\.`), 'the number of reason codes');
  const without = found.drills.find(drill => drill.id === 'D54')?.without?.observed;
  need(assessment, new RegExp(`перерахунок вимкнено: ${without}\\)`), 'what D54 showed with the recount switched off');
  return problems;
}

describe('the numbers in the texts are those of their records', () => {
  const texts = () => ({ readme: read(TEXTS.readme), assessment: read(TEXTS.assessment) });

  test('README.md and factory-assessment.md', () => {
    assert.deepEqual(textProblems(texts(), recorded()), []);
  });

  // One more than the text says, so that the control holds when a count of the factory changes.
  const more = number => String(Number(number) + 1);
  // A fault per sentence. What is not a fixed wrong value is read from the record it speaks of.
  const wrongSentences = found => {
    const [defective] = found.demos;
    const [, hidden] = counts(defective);
    const [open, passed] = counts(found.refused);
    const first = found.refused.failedChecks[0];
    const [, repaired] = counts(found.current);
    const check = record => `check-${record.check}.json\`: \`${record.verdict}\``;
    const other = verdict => verdict === 'ACCEPTED' ? 'REJECTED' : 'ACCEPTED';
    const turned = record => `check-${record.check}.json\`: \`${other(record.verdict)}\``;
    const shownTile = group => `«${group.passed} із ${group.total}»`;
    return [
      ['readme', `holdout ${hidden}  ${defective.failedChecks[0]}`, `holdout ${found.hidden}/${found.hidden}  ${defective.failedChecks[0]}`],
      ['readme', 'чинний control `', 'чинний control `0'],
      ['readme', `holdout ${counts(found.attempt)[1]}, кандидат`, `holdout 0/${found.hidden}, кандидат`],
      ['readme', 'за версією 2 відхилено; ремонт', 'за версією 2 прийнято; ремонт'],
      ['readme', 'ремонт `ACCEPTED` (`', 'ремонт `ACCEPTED` (`0'],
      ['readme', `| ремонт агента \`${short(found.release.candidateDigest)}\``, '| ремонт агента `000000000000`'],
      ['readme', `| ${repaired} | \`ACCEPTED\` у контейнері`, `| 0/${found.hidden} | \`ACCEPTED\` у контейнері`],
      ...found.checks.map(record => ['readme', check(record), turned(record)]),
      ['readme', check(found.current), `check-${found.check.check}.json\`: \`${found.current.verdict}\``],
      ['readme', `holdout ${repaired}, control`, `holdout 0/${found.hidden}, control`],
      ['readme', ', перевірено в контейнері без мережі.\u0020Попередній', '.\u0020Попередній'],
      ['readme', `[check-3](proof/released/check-3.json), \`${found.refused.verdict}\``,
        `[check-3](proof/released/check-3.json), \`${other(found.refused.verdict)}\``],
      ['readme', `| ${open} | ${passed} | \`${found.refused.verdict}\``, `| ${open} | ${found.hidden}/${found.hidden} | \`${found.refused.verdict}\``],
      ['readme', `перший ${first} |`, 'перший H01 |'],
      ['readme', `випадок — ${first}`, 'випадок — H01'],
      ...found.current.groups.map(group => ['readme', shownTile(group), shownTile({ ...group, passed: group.passed + 1 })]),
      ['readme', `${found.hidden} за версією 2`, `${found.hidden + 1} за версією 2`],
      ['readme', `відкриті й ${found.hidden} прихованих`, `відкриті й ${found.hidden + 1} прихованих`],
      ['readme', 'вивід закінчується `TRACE INCOMPLETE`', 'вивід закінчується `TRACE COMPLETE`'],
      ['assessment', /(?<=Підсумок оцінок:\*\* 2 — )\d+/, more],
      ['readme', /\d+(?= дрил(?:ів)?,)/, more],
      ['readme', '| `APPROVAL_STALE` | 1.1 |', '| `STOPPED` | 1.1 |'],
      ['readme', '| `APPROVAL_STALE` | 1.1 |', '| `APPROVAL_STALE` | 6.4 |'],
      ['readme', /^\| D52 \|.*\n/m, ''],
      ['readme', /\d+(?= рядк(?:и|ів) разом)/, more],
      ['readme', 'разом із BASE і BASE-C', 'разом із BASE'],
      ['readme', /\d+(?= підсумк)/, more],
      ['assessment', /\d+(?= підсумк)/, more],
      ['readme', /(?<=Кодів причин )\d+/, more],
      ['assessment', 'перерахунок вимкнено: ALLOWED', 'перерахунок вимкнено: PAGE_MISMATCH']
    ];
  };
  // A fault counts only by a problem the unchanged texts do not have.
  test('control: each wrong sentence is found', () => {
    const before = new Set(textProblems(texts(), recorded()));
    for (const [name, from, to] of wrongSentences(recorded())) {
      const changed = texts();
      changed[name] = changed[name].replace(from, to);
      assert.notEqual(changed[name], texts()[name], `${from} is not in the text`);
      assert.ok(textProblems(changed, recorded()).some(problem => !before.has(problem)), `${from} -> ${to}`);
    }
  });
});

// What `drills` gives on a machine without Docker, as the README tells the reader. The test
// process has no `docker` on its PATH, so this is that machine.
function noDockerProblems(readme, result) {
  const absent = result.drills.filter(drill => drill.status === 'not-run-here').map(drill => drill.id);
  const list = `${absent.slice(0, -1).join(', ')} і ${absent.at(-1)}`;
  const problems = [];
  const totals = `З Docker усі ${result.total} рядки \`drills\` проходять; без Docker ${result.passed} проходять і ${
    absent.length} не запущено: ${absent.join(', ')}.`;
  if (!readme.includes(totals)) problems.push('the numbers without Docker');
  const lists = [...readme.matchAll(/Дрили ((?:BASE|D\d)[^.`]*?) (?:потребують Docker|та версії Python пишуть)/g)];
  if (!lists.length || lists.some(([, shown]) => shown !== list)) problems.push('the list of drills that need Docker');
  return problems;
}

describe('what the README says of a machine without Docker', () => {
  test('the counts and the lines are those the drills give; control: each wrong one is found', async () => {
    const result = await runDrills(await copyFactory('bare'));
    assert.equal(result.failed, 0);
    const readme = read(TEXTS.readme);
    assert.deepEqual(noDockerProblems(readme, result), []);
    for (const [from, to] of [
      [/(?<=без Docker )\d+/, '38'], [/\d+(?= не запущено)/, '4'], [/(?<=не запущено: BASE-C, D43, D44, )D46, /, ''],
      [/(?<=Дрили BASE-C, D43, D44), D46(?= і D47 потребують)/, '']
    ]) {
      const changed = readme.replace(from, to);
      assert.notEqual(changed, readme, `${from} is not in the text`);
      assert.ok(noDockerProblems(changed, result).length > 0, `${from} -> ${to}`);
    }
  });
});

// --- the checks of the released code, and the page in a copy -----------------------------------

const PARTS = ['factory.mjs', 'lib', 'pack', 'permits', 'proof', 'released', 'summary.html'];
// The committed folder somewhere else, under another name.
function relocated() {
  const root = join(tempDir('factory-relocated-'), 'elsewhere');
  mkdirSync(root);
  for (const part of PARTS) cpSync(here(part), join(root, part), { recursive: true });
  return root;
}

describe('the checks of the released code', () => {
  test('one record for each candidate and control digest, never of anything but the released code', () => {
    const checks = records('proof/released', 'check');
    assert.ok(checks.length > 0);
    assert.equal(new Set(checks.map(check => `${check.candidateDigest} ${check.controlDigest}`)).size, checks.length);
    const releases = records('released', 'release').map(record => record.candidateDigest);
    for (const check of checks) {
      assert.deepEqual([check.role, check.state, check.schema], ['released', 'FINISHED', 1]);
      assert.equal(check.requirement, json(here('pack/policy.json')).requirement);
      assert.ok(releases.includes(check.candidateDigest), 'a check of something that was never released');
      assert.ok(existsSync(here(`proof/released/check-${check.check}.json`)), 'the number is not that of the file');
    }
  });

  // The newest check of every code that was ever released: that of the code released now is under
  // the current rules and passes, and the first release holds what the sealed list of that code says.
  const assertLatestChecks = (checks, released) => {
    assert.equal(new Set(checks.map(check => `${check.candidateDigest} ${check.controlDigest}`)).size, checks.length);
    const latest = [...new Set(released.map(record => record.candidateDigest))].map(digest => latestCheck(digest, checks));
    assert.ok(latest.every(Boolean), 'a released code without a check');
    assert.equal(latestCheck(released.at(-1).candidateDigest, checks).controlDigest, controlDigest(REAL_ROOT));
    const { expect } = json(here('pack/versions.json')).versions.find(version => version.name === 'first-release');
    const firstDigest = treeDigest(new Map([['booking.mjs', readFileSync(here('pack/versions/first-release/booking.mjs'))]]));
    const open = json(here('pack/target/public-cases.json')).cases;
    const hidden = json(here('pack/holdout-cases.json')).cases;
    for (const check of latest) {
      const bytes = new Map(walk(here(check.candidateDir)).map(({ path }) => [path, readFileSync(here(`${check.candidateDir}/${path}`))]));
      assert.equal(treeDigest(bytes), check.candidateDigest);
      const old = check.candidateDigest === firstDigest;
      // The bytes that stand released now are never the refused ones.
      if (check.candidateDigest === released.at(-1).candidateDigest) assert.equal(check.verdict, 'ACCEPTED');
      const failed = old ? expect.failedChecks : [];
      assert.deepEqual([check.verdict, check.reason, check.failedChecks, check.breaches, check.counterexample?.checkId ?? null],
        old ? ['REJECTED', 'COUNTEREXAMPLE', failed, [], failed[0]] : ['ACCEPTED', null, [], [], null]);
      assert.deepEqual(check.groups.map(({ name, passed, total }) => [name, passed, total]),
        [['public', open.length, open.length], ['holdout', hidden.length - failed.length, hidden.length]]);
      // What an answer of the record repeats is public: no hidden input is in it.
      const inputs = [...check.feedback.matchAll(/^input (.*) -> your answer /gm)].map(([, input]) => input);
      for (const input of inputs) assert.ok(open.some(item => JSON.stringify(item.args) === input), input);
    }
  };

  test('the newest check of each released code says what it is by those rules; control: a wrong set is refused', () => {
    const checks = records('proof/released', 'check');
    const released = releases();
    assertLatestChecks(checks, released);
    const now = releasedCheck();
    const changed = change => checks.map(check => check === now || check.check === now.check ? { ...check, ...change } : check);
    for (const [name, wrong] of [
      ['no record of the released code', checks.filter(check => check.check !== now.check)],
      ['two records of it', [...checks, now]],
      ['a refused release', changed({ verdict: 'REJECTED' })],
      ['a failed case', changed({ failedChecks: ['H01'] })],
      ['other bytes', changed({ candidateDir: 'pack/versions/first-release' })]
    ]) {
      assert.throws(() => assertLatestChecks(wrong, released), assert.AssertionError, name);
    }
    assert.throws(() => assertLatestChecks(checks, [...released].reverse()), assert.AssertionError, 'the refused code as the last release');
  });

  test('price does not count a check as an attempt; control: an attempt record changes it', () => {
    const root = relocated();
    const before = price(root);
    rmSync(join(root, 'proof', 'released'), { recursive: true });
    assert.deepEqual(price(root), before);
    assert.deepEqual(price(REAL_ROOT), before);
    const attempt = json(join(root, 'proof', 'executor', 'attempt-1.json'));
    putJson(join(root, 'proof', 'executor', 'attempt-2.json'), { ...attempt, attempt: 2 });
    assert.notDeepEqual(price(root), before);
  });
});

describe('the committed page in another place', () => {
  const page = () => read(here('summary.html'));

  test('a copy under another path and name renders the same bytes; control: a changed record does not', async () => {
    const root = relocated();
    assert.equal(await renderPage(root), page());
    changeJson(join(root, 'proof', 'executor', 'attempt-1.json'), record => { record.executor.claim = 'said later'; });
    assert.notEqual(await renderPage(root), page());
  });

  const problems = html => [
    ...[...html.matchAll(/ href="([^"#]*)"/g)].map(([, to]) => to).filter(to => !existsSync(here(to)) ||
      spawnSync('git', ['-C', REAL_ROOT, 'check-ignore', '-q', '--no-index', to]).status !== 1),
    ...(html.match(/\b(?:https?:|file:|src=|<link|<iframe|@import|url\()/g) ?? [])
  ];

  test('every link opens a file that git does not ignore, and nothing is loaded', () => {
    assert.ok([...page().matchAll(/ href="([^"#]*)"/g)].length > 20);
    assert.deepEqual(problems(page()), []);
  });

  test('control: a missing file, an ignored one and an address are found', () => {
    const bad = '<a href="proof/absent.json"><a href="runs"><img src="https://example.invalid/x">';
    assert.ok(problems(bad).includes('proof/absent.json'));
    assert.ok(problems(bad).includes('src=') && problems(bad).includes('https:'));
  });

  const assertFirstScreen = html => {
    const first = html.slice(html.indexOf('<section id="decision">'), html.indexOf('<section id="defect">'));
    const release = releases().at(-1);
    const check = releasedCheck();
    const states = {
      ACCEPTED: ['ACCEPTED', 'Уже випущено, чинні правила виконує', 'Що чекає на людину: нічого'],
      REJECTED: ['REJECTED', 'випущена функція не виконує чинні правила', 'Це не помилка агента']
    };
    for (const shown of [short(release.candidateDigest), short(controlDigest(REAL_ROOT)), ...states[check.verdict]]) {
      assert.ok(first.includes(shown), shown);
    }
    // Nor does it say anything of the other state.
    for (const gone of states[check.verdict === 'ACCEPTED' ? 'REJECTED' : 'ACCEPTED'].slice(1)) assert.ok(!first.includes(gone), gone);
  };

  test('the first screen shows the candidate, the verdict, the rules, the release and what waits; control: without the last release it is refused', async () => {
    assertFirstScreen(page());
    // The records as they stood before the repair was released.
    const root = relocated();
    const last = releases().length;
    rmSync(join(root, 'released', `release-${last}.json`));
    cpSync(join(root, 'proof', 'executor', 'attempt-1', 'booking.mjs'), join(root, 'released', 'booking.mjs'));
    const before = await renderPage(root);
    assert.throws(() => assertFirstScreen(before), assert.AssertionError);
  });
});
