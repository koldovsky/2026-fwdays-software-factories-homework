// The texts of the repository are bound to the committed evidence: a score, a path or a digest that
// the records do not back is a failing test. It reads the real folder and writes nothing. It
// fails until a human has approved, `evidence` has written proof/ and the texts are filled in.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { readCandidate } from '../lib/check.mjs';
import { REASONS, controlDigest, factoryDigest, walk } from '../lib/control.mjs';
import { REAL_ROOT, json, read } from './helpers.mjs';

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

const rows = () => {
  const found = [...read(TEXTS.assessment).matchAll(/^- (\d\.\d) \| (0|1|2|н\/з) \| (.*)$/gm)]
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

describe('scores', () => {
  test('every score of 2 names a drill that passed and lists that principle', () => {
    const { drills } = load('proof/drills.json');
    const twos = scored('2');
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
      if (record.candidateDir) assert.equal(record.candidateDigest, candidateDigest(record.candidateDir), record.candidateDir);
    }
    const releases = records('released', 'release').filter(record => record.state === 'FINISHED')
      .sort((left, right) => left.releasedAt.localeCompare(right.releasedAt));
    if (releases.length) assert.equal(releases.at(-1).candidateDigest, candidateDigest('released'));
  });
});
