// The BOOK-01 pack through the real engine, and the seam that lets another requirement in.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, rmSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { describe, test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { runDemo } from '../lib/check.mjs';
import { containerOf } from '../lib/isolation.mjs';
import { runInputs } from '../lib/json-cases.mjs';
import { cleanText, controlDigest, findUnsafe, loadControl, treeDigest, versionFiles, walk } from '../lib/control.mjs';
import { writePage } from '../lib/page.mjs';
import { assertPageCounts } from '../lib/page-check.mjs';
import { coverage, inspect } from '../pack/checker.mjs';
import {
  DEFECTIVE, FIRST_RELEASE, FIXED, HOLDOUT, REAL_ROOT, STUB, dockerSkip, failedBy, tempDir, withDocker, approve, candidate, changeJson, check, cli, copyFactory, forgeApproval, holdoutCases, json,
  launchOf, publicCases, put, putJson, read, renew, replaceOnce, series, releaseHost
} from './helpers.mjs';

const groupsOf = report => report.groups.map(({ name, passed, total }) => `${name} ${passed}/${total}`);

describe('the control pair', () => {
  test('the pack holds 4 public cases and the holdout, and covers R1-R10 and S1-S4', () => {
    assert.equal(publicCases().length, 4);
    assert.equal(holdoutCases().length, HOLDOUT);
    const rules = Object.keys(coverage()).sort();
    assert.deepEqual(rules, ['R1', 'R10', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9', 'S1', 'S2', 'S3', 'S4']);
  });

  test('the defective version passes 4/4 public, fails its named cases, H04 first, and is REJECTED', async () => {
    const root = await copyFactory();
    const { report } = await check(root, DEFECTIVE);
    assert.equal(report.verdict, 'REJECTED');
    assert.equal(report.reason, 'COUNTEREXAMPLE');
    assert.deepEqual(groupsOf(report), ['public 4/4', `holdout ${HOLDOUT - failedBy('defective').length}/${HOLDOUT}`]);
    assert.deepEqual(report.failedChecks, failedBy('defective'));
    assert.equal(report.failedChecks[0], 'H04');
    assert.deepEqual(report.counterexample, {
      checkId: 'H04', rule: 'R3',
      expected: { accepted: false, reason: 'OVERLAP', conflictIds: ['B-1'] },
      actual: { accepted: true, reason: null, conflictIds: [] }
    });
    assert.equal(report.release, 'NOT_ALLOWED');
  });

  test('the fixed version passes every case and waits for a human', async () => {
    const root = await copyFactory();
    const { report } = await check(root, FIXED);
    assert.equal(report.verdict, 'ACCEPTED');
    assert.equal(report.reason, null);
    assert.deepEqual(groupsOf(report), ['public 4/4', `holdout ${HOLDOUT}/${HOLDOUT}`]);
    assert.deepEqual(report.failedChecks, []);
    assert.equal(report.release, 'WAIT_FOR_HUMAN');
    assert.equal(report.isolation, 'node-permission');
  });

  test('the stub is REJECTED on the public cases and the holdout is not started', async () => {
    const root = await copyFactory();
    const { report } = await check(root, STUB);
    assert.equal(report.verdict, 'REJECTED');
    assert.deepEqual(groupsOf(report), ['public 0/4']);
    assert.deepEqual(report.counterexample.actual, { threw: '' });
  });

  test('demo judges both under one control digest', async () => {
    const root = await copyFactory();
    const { results, ok } = await runDemo(root);
    assert.equal(ok, true);
    assert.deepEqual(results.map(result => [result.version, result.report.verdict, result.expected]),
      [['defective', 'REJECTED', true], ['fixed', 'ACCEPTED', true]]);
    assert.equal(results[0].report.controlDigest, controlDigest(root));
    assert.equal(results[1].report.controlDigest, controlDigest(root));
    assert.notEqual(results[0].report.candidateDigest, results[1].report.candidateDigest);
  });

  test('demo is not ok when the rejection has another reason or case than expected', async () => {
    const root = await copyFactory('bare');
    changeJson(join(root, 'pack', 'versions.json'), list => {
      list.versions.find(version => version.name === 'defective').expect.failedChecks = ['H03'];
    });
    await approve(root);
    assert.equal((await runDemo(root)).ok, false);
  });
});

// Reviewer findings 47 and 55: wrong forms of R10 that the first 37 holdout cases accepted, each
// written as a change of the fixed version. The requirement must refuse each.
const overlapFilter = '.filter(other => other.roomId === wanted.roomId && wanted.start - gap < other.end && other.start < wanted.end + gap)';
const wrongGap = {
  // Gap seen only where a widened end of the request falls inside a booking.
  'a booking wholly inside the free time is missed': `.filter(other => other.roomId === wanted.roomId && (
      (wanted.start < other.end && other.start < wanted.end) ||
      (other.start <= wanted.start - gap && wanted.start - gap < other.end) ||
      (other.start < wanted.end + gap && wanted.end + gap <= other.end)))`,
  // Conflicts of the gap reported only when nothing overlaps the request itself (breaks R5).
  'the conflicts of the gap are dropped beside a direct overlap': `.filter((other, index, all) => {
      const direct = item => item.roomId === wanted.roomId && wanted.start < item.end && item.start < wanted.end;
      return all.some(direct) ? direct(other)
        : other.roomId === wanted.roomId && wanted.start - gap < other.end && other.start < wanted.end + gap;
    })`,
  // Third reading, finding 66.
  'direct overlaps are listed before the conflicts of the gap': `.filter(other => other.roomId === wanted.roomId && wanted.start - gap < other.end && other.start < wanted.end + gap)
    .sort((a, b) => (b.start < wanted.end && wanted.start < b.end) - (a.start < wanted.end && wanted.start < a.end))`,
  // Second look, finding 56.
  'only the nearest booking on each side is seen': `.filter((other, index, all) => {
      const near = item => item.roomId === wanted.roomId && wanted.start - gap < item.end && item.start < wanted.end + gap;
      if (!near(other)) return false;
      if (other.start < wanted.end && wanted.start < other.end) return true;
      const before = other.end <= wanted.start;
      const side = all.filter(item => near(item) && (before ? item.end <= wanted.start : item.start >= wanted.end));
      return side.every(item => before ? item.end <= other.end : item.start >= other.start);
    })`,
  'the gap of an existing booking widens the request': `.filter((other, index) => {
      const more = gap && Number.isInteger(existing[index].gapMinutes) ? Math.max(gap, existing[index].gapMinutes * 60000) : gap;
      return other.roomId === wanted.roomId && wanted.start - more < other.end && other.start < wanted.end + more;
    })`,
  'exactly gapMinutes before the following booking is refused': `.filter(other => other.roomId === wanted.roomId && wanted.start - gap < other.end &&
      (gap ? other.start <= wanted.end + gap : other.start < wanted.end))`
};

describe('the holdout pins the boundaries of R10', () => {
  for (const [name, filter] of Object.entries(wrongGap)) {
    test(`findings 47, 56 and 66: a version where ${name} is REJECTED`, async () => {
      const root = await copyFactory();
      assert.ok(FIXED.includes(overlapFilter));
      const { report } = await check(root, FIXED.replace(overlapFilter, filter));
      assert.deepEqual([report.verdict, report.reason], ['REJECTED', 'COUNTEREXAMPLE'], JSON.stringify(report.groups));
      assert.ok(report.failedChecks.every(id => Number(id.slice(1)) > 24), report.failedChecks.join(' '));
    });
  }

  test('finding 56: a version that judges gapMinutes only when the room has a booking is REJECTED', async () => {
    const root = await copyFactory();
    const lazy = FIXED.replace('if (gap === null) return', 'if (wanted === null || (gap === null && Array.isArray(existing) && existing.length)) return');
    assert.notEqual(lazy, FIXED);
    const { report } = await check(root, lazy);
    assert.deepEqual([report.verdict, report.reason], ['REJECTED', 'COUNTEREXAMPLE'], JSON.stringify(report.groups));
  });

  test('finding 55: a boolean gapMinutes is in the holdout and is an invalid request', () => {
    const found = holdoutCases().filter(item => typeof item.args[0]?.gapMinutes === 'boolean');
    assert.ok(found.some(item => item.args[0].gapMinutes === true), 'no case with gapMinutes true');
    for (const item of found) assert.equal(item.expected.reason, 'INVALID_REQUEST', item.id);
  });
});

describe('R10: gapMinutes', () => {
  const B1 = { id: 'B-1', roomId: 'R1', start: '2026-05-04T10:00Z', end: '2026-05-04T11:00Z' };
  const request = more => ({ roomId: 'R1', start: '2026-05-04T11:00Z', end: '2026-05-04T12:00Z', ...more });
  const free = { accepted: true, reason: null, conflictIds: [] };
  const taken = { accepted: false, reason: 'OVERLAP', conflictIds: ['B-1'] };
  const invalid = { accepted: false, reason: 'INVALID_REQUEST', conflictIds: [] };
  const table = [
    ['absent', {}, free], ['zero', { gapMinutes: 0 }, free], ['one minute', { gapMinutes: 1 }, taken],
    ['a day', { gapMinutes: 1440 }, taken], ['negative', { gapMinutes: -1 }, invalid], ['a fraction', { gapMinutes: 0.5 }, invalid],
    ['text', { gapMinutes: '0' }, invalid], ['null', { gapMinutes: null }, invalid], ['true', { gapMinutes: true }, invalid],
    ['false', { gapMinutes: false }, invalid], ['a list', { gapMinutes: [] }, invalid], ['an object', { gapMinutes: {} }, invalid]
  ];
  const inputs = table.map(([, more]) => [request(more), [B1]]);
  const wanted = table.map(([name, , expected]) => [name, expected]);
  const named = run => run.results?.map((result, index) => [table[index][0], result.value]) ?? run;

  test('the fixed version, each value in the restricted process', () => {
    const candidatePath = join(REAL_ROOT, 'pack', 'versions', 'fixed', 'booking.mjs');
    assert.deepEqual(named(runInputs({ candidatePath, entry: 'decideBooking', inputs, timeoutMs: 20000, isolation: 'node-permission' })), wanted);
  });

  test('the Python version gives the same answers, in its container', { skip: dockerSkip }, async () => {
    const folder = tempDir();
    const candidatePath = join(folder, 'booking.py');
    put(candidatePath, read(join(REAL_ROOT, 'pack', 'versions', 'fixed-py', 'booking.py')));
    chmodSync(folder, 0o755);
    chmodSync(candidatePath, 0o644);
    const policy = json(join(REAL_ROOT, 'pack', 'policy.json'));
    const isolation = { ...containerOf(policy, {}, 'python'), mode: 'container', snapshot: folder };
    const run = await withDocker(async () =>
      runInputs({ candidatePath, entry: 'decideBooking', inputs, timeoutMs: 20000, isolation, adapter: 'python' }));
    assert.deepEqual(named(run), wanted);
  });

  test('the public cases are those of version 1: four, none with gapMinutes', () => {
    assert.deepEqual(publicCases().map(item => item.id), ['P01', 'P02', 'P03', 'P04']);
    assert.ok(!read(join(REAL_ROOT, 'pack', 'target', 'public-cases.json')).includes('gapMinutes'));
  });

  test('the released code of attempt 1 is REJECTED under version 2, first on H25', async () => {
    const root = await copyFactory();
    const { report } = await check(root, FIRST_RELEASE);
    const failed = failedBy('first-release');
    assert.deepEqual([report.verdict, report.reason, report.failedChecks], ['REJECTED', 'COUNTEREXAMPLE', failed]);
    assert.equal(failed[0], 'H25');
    assert.deepEqual(groupsOf(report), ['public 4/4', `holdout ${HOLDOUT - failed.length}/${HOLDOUT}`]);
  });
});

// Counts and lists are read from the pack here, so that a new case moves no number in this file.
describe('the prepared versions against every case of the pack', () => {
  const versions = () => json(join(REAL_ROOT, 'pack', 'versions.json')).versions;
  const behaves = version => version.expect.verdict === 'ACCEPTED' || version.expect.reason === 'COUNTEREXAMPLE';
  const everyCase = () => [...publicCases(), ...holdoutCases()];
  const wrongOn = (results, cases) => cases.filter((item, index) => !isDeepStrictEqual(results[index].value, item.expected)).map(item => item.id);

  test('no case refuses a fixed JavaScript version; each defective one is refused by exactly its list', async () => {
    const cases = everyCase();
    const control = await loadControl(await copyFactory('ready'));
    const javascript = control.versions.filter(item => behaves(item) && !item.name.endsWith('-py'));
    assert.deepEqual(javascript.map(item => item.name).sort(), ['defective', 'first-release', 'fixed', 'wrong-order']);
    for (const version of javascript) {
      const candidatePath = join(tempDir(), 'booking.mjs');
      put(candidatePath, versionFiles(control.files, version).get('booking.mjs'));
      const run = runInputs({ candidatePath, entry: 'decideBooking', inputs: cases.map(item => item.args), timeoutMs: 20000, isolation: 'node-permission' });
      const failed = wrongOn(run.results, cases);
      assert.deepEqual(failed, version.expect.failedChecks, version.name);
      assert.equal(failed.length > 0, version.expect.verdict === 'REJECTED', version.name);
    }
  });

  test('the same for both Python versions, in their container', { skip: dockerSkip }, async () => {
    const cases = everyCase();
    const policy = json(join(REAL_ROOT, 'pack', 'policy.json'));
    const python = versions().filter(item => item.name.endsWith('-py'));
    assert.equal(python.length, 2);
    for (const version of python) {
      const folder = tempDir();
      const candidatePath = join(folder, 'booking.py');
      put(candidatePath, read(join(REAL_ROOT, 'pack', 'versions', version.name, 'booking.py')));
      chmodSync(folder, 0o755);
      chmodSync(candidatePath, 0o644);
      const isolation = { ...containerOf(policy, {}, 'python'), mode: 'container', snapshot: folder };
      const run = await withDocker(async () => runInputs({ candidatePath, entry: 'decideBooking',
        inputs: cases.map(item => item.args), timeoutMs: 60000, isolation, adapter: 'python' }));
      assert.deepEqual(wrongOn(run.results, cases), version.expect.failedChecks, version.name);
    }
  });
});

describe('what reaches the candidate process', () => {
  test('its standard input holds a token of the run and the arguments of the cases, and nothing else', async () => {
    const root = await copyFactory('bare');
    const captured = join(root, 'captured.jsonl');
    const helper = join(root, 'lib', 'json-cases.mjs');
    replaceOnce(helper, "import { readFileSync, realpathSync } from 'node:fs';",
      "import { appendFileSync, readFileSync, realpathSync } from 'node:fs';");
    replaceOnce(helper, 'input: token + JSON.stringify(inputs),',
      `input: (appendFileSync(${JSON.stringify(captured)}, JSON.stringify(token + JSON.stringify(inputs)) + '\\n'), token + JSON.stringify(inputs)),`);
    await approve(root);
    const { report } = await check(root, FIXED);
    assert.equal(report.verdict, 'ACCEPTED');
    // The whole standard input of each run: the token, then the list of inputs and nothing after it.
    const sent = read(captured).trim().split('\n').map(line => JSON.parse(line))
      .map(text => ({ token: text.slice(0, 36), inputs: JSON.parse(text.slice(36)) }));
    assert.equal(sent.length, 2);
    assert.deepEqual(sent.map(one => one.inputs), [publicCases().map(item => item.args), holdoutCases().map(item => item.args)]);
    for (const { token } of sent) assert.match(token, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    assert.notEqual(sent[0].token, sent[1].token);
    assert.doesNotMatch(read(captured), /expected|"accepted"|conflictIds|"rule"|"H\d\d"|"P\d\d"/);
  });

  test('the process gets an empty environment', async () => {
    const root = await copyFactory();
    const probe = FIXED.replace('const wanted = toBooking(request);',
      "if (Object.keys(globalThis['pro' + 'cess'].env).length) return 'environment';\n  const wanted = toBooking(request);");
    assert.notEqual(probe, FIXED);
    const { report } = await check(root, probe);
    assert.deepEqual(report.counterexample, null);
    assert.equal(report.verdict, 'ACCEPTED');
  });
});

const breaches = text => inspect(new Map([['booking.mjs', text]])).breaches;
const OK = 'export function decideBooking() {}\n';

describe('structure rules S1-S4', () => {
  const forbidden = [
    ['S1', "import { readFileSync } from 'node:fs';"], ['S1', "import fs from 'node:fs';"], ['S1', "import 'node:fs';"],
    ['S1', "import * as fs from 'node:fs';"], ['S1', "const fs = require('node:fs');"], ['S1', "export * from './a.mjs';"],
    ['S1', "export { decideBooking } from './a.mjs';"],
    ['S2', 'export default 1;'], ['S2', 'export const other = 1;'], ['S2', 'export { other };'], ['S2', 'export function other() {}'],
    ['S3', 'process.env.A;'], ['S3', 'process?.exit(0);'], ['S3', 'fetch("a");'], ['S3', 'Date.now();'], ['S3', 'const t = new Date();'],
    ['S3', 'const t = Date();'], ['S3', 'Math.random();'], ['S3', 'setTimeout(f, 1);'], ['S3', 'setInterval(f, 1);'],
    ['S3', 'eval("1");'], ['S3', 'new Function("a");'], ['S3', 'await import("a");'], ['S3', '// Date.now inside a comment']
  ];
  for (const [rule, line] of forbidden) {
    test(`${rule} catches: ${line}`, () => {
      assert.ok(breaches(`${OK}${line}\n`).some(item => item.rule === rule && item.line === 2),
        JSON.stringify(breaches(`${OK}${line}\n`)));
    });
  }

  const harmless = [
    '// no imports, no network, no clock, no separate process.', '// no network, no clock', '// there is no process.',
    '// the word import and the word require are fine', 'const t = Date.parse("2026-03-02T10:00Z");', 'const d = new Date(t);',
    'const process_ = 1;'
  ];
  for (const line of harmless) {
    test(`allows: ${line}`, () => assert.deepEqual(breaches(`${OK}${line}\n`), []));
  }

  // Lines that the first form of S1 refused although they import nothing.
  const prose = ["const kind = 'important';", '// important "half-open" interval', '// this module imports "nothing"',
    "const a = 'import';", '// R6: we require (at least) one character', 'const u = import.meta.url;', "// see 'reimport'"];
  for (const line of prose) {
    test(`S1 allows: ${line}`, () => assert.deepEqual(breaches(`${OK}${line}\n`), []));
  }

  const imports = [
    "import{a}from'x';", 'import"x";', 'import a, { b } from "x";', 'import a, * as b from "x";', 'import {\n  a,\n  b\n} from "x";',
    "const x = 1;import 'y';", "/* c */ import 'x';", "  import 'x';", "require ('x');", 'require (\n"x");', 'require(name);',
    "export { a, b } from 'x';", "export*from'x';", "export * as ns from 'x';", 'export {} from "x";'
  ];
  for (const line of imports) {
    test(`S1 still catches: ${JSON.stringify(line)}`, () => {
      assert.ok(breaches(`${OK}${line}\n`).some(item => item.rule === 'S1' && item.line === 2), JSON.stringify(breaches(`${OK}${line}\n`)));
    });
  }

  test('S2 has no bound on indentation and follows a brace, a semicolon or a comment', () => {
    for (const text of [`${' '.repeat(5000)}export default 1;`, 'if (a) {}export default 1;', 'const a = 1;export default a;', '/* c */ export default 1;']) {
      assert.deepEqual(breaches(`${OK}${text}\n`).map(item => item.rule), ['S2'], text.slice(-40));
    }
  });

  test('allows the three export forms and the prepared versions', () => {
    for (const text of ['export function decideBooking() {}\n', 'export const decideBooking = () => null;\n',
      'const decideBooking = () => null;\nexport { decideBooking };\n', FIXED, DEFECTIVE, STUB]) {
      assert.deepEqual(breaches(text), [], text.slice(0, 80));
    }
  });

  test('S4: 150 lines pass, 151 do not', () => {
    assert.deepEqual(breaches(OK + '//\n'.repeat(149)), []);
    assert.deepEqual(breaches(OK + '//\n'.repeat(150)), [{ rule: 'S4', line: 151 }]);
  });

  test('a breach is REJECTED before anything runs', async () => {
    const root = await copyFactory();
    // The module would loop at load: a timeout would show that it ran.
    const { report } = await check(root, `import 'node:fs';\nfor (;;) {}\n${FIXED}`);
    assert.equal(report.verdict, 'REJECTED');
    assert.equal(report.reason, 'STRUCTURE_VIOLATION');
    assert.deepEqual(report.breaches, [{ rule: 'S1', line: 1 }]);
    assert.deepEqual(report.groups, []);
  });

  test('the fixed version with the harmless comment is ACCEPTED', async () => {
    const root = await copyFactory();
    const { report } = await check(root, `// no imports, no network, no clock, no separate process.\n${FIXED}`);
    assert.equal(report.verdict, 'ACCEPTED');
  });
});

// Candidate text reaches the controller's regular expressions, which no time limit covers.
describe('hostile candidate text is judged in bounded time', () => {
  const long = 60000;
  const texts = {
    'import and spaces': `// import a${' '.repeat(long)}`,
    'export and spaces': `export${' '.repeat(long)}`,
    'unclosed import braces': 'import {'.repeat(long / 8),
    'unclosed export braces': 'export {'.repeat(long / 8),
    'one run of letters': 'a'.repeat(long),
    'a token-like run': `${['e', 'y'].join('')}${'J'.repeat(long)}`,
    'an address-like run': `a://${'b:'.repeat(long / 2)}`,
    'many breaches on many lines': 'Date()\n'.repeat(8000)
  };
  for (const [name, text] of Object.entries(texts)) {
    test(`inspect, findUnsafe and cleanText on ${name}`, () => {
      const started = performance.now();
      breaches(text);
      findUnsafe(text);
      cleanText(text);
      assert.ok(performance.now() - started < 5000, `${Math.round(performance.now() - started)} ms`);
    });
  }

  test('a check of a candidate with such a line ends with a verdict', async () => {
    const root = await copyFactory();
    const started = performance.now();
    const { report } = await check(root, `${FIXED}// import a${' '.repeat(60000)}\n`);
    assert.equal(report.verdict, 'ACCEPTED', report.detail);
    assert.ok(performance.now() - started < 10000);
  });
});

describe('extra properties are ignored by the requirement', () => {
  // `gapMinutes` is a property of the request (R10) and an unknown one of an existing record, where
  // the cases about whose `gapMinutes` counts hold it too.
  const strictOn = [['the request', 'request', ", 'gapMinutes'", ['H22']], ['an existing record', 'existing?.[0]', '', ['H22', 'H37', 'H46', 'H53']]];
  for (const [name, object, known, failed] of strictOn) {
    test(`a candidate that refuses an unknown property of ${name} fails ${failed.join(' and ')}`, async () => {
      const root = await copyFactory();
      const strict = FIXED.replace('const wanted = toBooking(request);',
        `if (Object.keys(${object} ?? {}).some(key => !['id', 'roomId', 'start', 'end'${known}].includes(key))) return answer(false, 'INVALID_REQUEST');
  const wanted = toBooking(request);`);
      const { report } = await check(root, strict);
      assert.equal(report.verdict, 'REJECTED');
      assert.deepEqual(report.failedChecks, failed);
    });
  }
});

describe('content rule S5', () => {
  // Assembled at run time: this file holds neither a value nor a path of a machine.
  const unsafe = {
    'a direction override': '// \u202e',
    'a zero width space': '// a\u200bb',
    'a control character': '// \u0007',
    'an access key shape': `// ${['AK', 'IA', 'EXAMPLE0'.repeat(2)].join('')}`,
    'a private key marker': `// ${['-----BEGIN', 'PRIVATE', 'KEY-----'].join(' ')}`,
    'a credential assignment': `const ${['pass', 'word'].join('')} = '${'changeme'.repeat(1)}';`,
    'a path of a machine': `// ${['', 'home', 'someone', 'file'].join('/')}`,
    'a Windows path': `// ${['C:', 'Users', 'someone'].join('\\')}`
  };
  for (const [name, line] of Object.entries(unsafe)) {
    test(`${name} is REJECTED UNSAFE_CONTENT and not copied`, async () => {
      const root = await copyFactory();
      const { report, reportPath } = await check(root, `${FIXED}${line}\n`);
      assert.equal(report.verdict, 'REJECTED');
      assert.equal(report.reason, 'UNSAFE_CONTENT');
      assert.equal(report.candidateDir, null);
      assert.deepEqual(report.groups, []);
      assert.deepEqual(report.breaches, [{ rule: 'S5', line: FIXED.split('\n').length }]);
      assert.deepEqual(walk(join(reportPath, '..')).map(entry => entry.path), ['report.json']);
      assert.ok(!read(reportPath).includes(line.slice(3)));
    });
  }

  test('a byte order mark, tabs and CRLF are not unsafe', () => {
    assert.deepEqual(findUnsafe('\uFEFFa\tb\r\nc\n'), []);
  });
});

describe('reuse: the engine knows no requirement', () => {
  const engine = () => ['factory.mjs', ...walk(join(REAL_ROOT, 'lib')).map(({ path }) => `lib/${path}`)];
  const TERMS = /BOOK-01|BOOK_01|decideBooking|roomId|conflictIds|OVERLAP|INVALID_(REQUEST|INTERVAL|EXISTING)|booking\.mjs|gapMinutes|\b(R[1-9]|R10|S[1-5]|P0[1-4]|H0[1-9]|H[1-9][0-9])\b|booking|кімнат|бронюван/i;

  test('no engine file names anything of BOOK-01', () => {
    assert.ok(engine().length >= 14);
    for (const path of ['lib/page.mjs', 'lib/page-assets.mjs', 'lib/page-check.mjs', 'lib/isolation.mjs']) assert.ok(engine().includes(path), path);
    for (const path of engine()) assert.doesNotMatch(read(join(REAL_ROOT, path)), TERMS, path);
  });

  test('control: the search finds the folder name that the engine once printed', () => {
    assert.match('node booking-factory/factory.mjs allow', TERMS);
  });

  // A second, very small requirement written as pack files only.
  function plugSum(root) {
    const pack = join(root, 'pack');
    rmSync(pack, { recursive: true });
    const limits = ['editablePaths', 'checkTimeoutMs', 'maxCandidateBytes', 'isolation.mode', 'executor.maxAttempts',
      'executor.maxUsdPerAttempt', 'executor.cliBudgetUsd', 'executor.timeoutMs', 'executor.tools',
      'executor.allowedTools', 'context.maxBytes', 'qualification.repeats', 'requirementVersion', 'review.maxCalls',
      'review.maxUsdPerCall', 'review.cliBudgetUsd', 'review.timeoutMs', 'review.maxFindings'];
    putJson(join(pack, 'policy.json'), {
      requirement: 'SUM-01', requirementVersion: 1, editablePaths: ['add.mjs'], contentRule: 'C9', checkTimeoutMs: 5000, maxCandidateBytes: 4096,
      isolation: { mode: 'node-permission' },
      executor: {
        maxAttempts: 2, maxUsdPerAttempt: 0.5, cliBudgetUsd: 0.4, timeoutMs: 30000, model: 'sonnet',
        tools: ['Read', 'Edit', 'Write'], allowedTools: ['Edit(./add.mjs)'], minimumVersion: '2.1.257'
      },
      review: { model: 'opus', effort: 'low', maxCalls: 1, maxUsdPerCall: 0.25, cliBudgetUsd: 0.2, timeoutMs: 30000, maxFindings: 3 },
      context: { files: ['add.mjs', 'public-cases.json', 'task.md'], maxBytes: 4096 },
      qualification: { repeats: 1 },
      roles: { executor: { untrustedInput: true }, reviewer: { untrustedInput: true } },
      owners: Object.fromEntries(limits.map(name => [name, { mechanism: 'engine', owner: 'owner' }]))
    });
    put(join(pack, 'target', 'task.md'), '# Sum\n\n- **A1.** add(a, b) returns the sum.\n- **C9.** No unsafe content.\n');
    put(join(pack, 'target', 'add.mjs'), 'export function add() {}\n');
    putJson(join(pack, 'target', 'public-cases.json'), { requirement: 'SUM-01', cases: [{ id: 'open-1', rule: 'A1', args: [2, 2], expected: 4 }] });
    putJson(join(pack, 'holdout-cases.json'), { requirement: 'SUM-01', cases: [{ id: 'hidden-1', rule: 'A1', args: [2, 3], expected: 5 }] });
    put(join(pack, 'checker.mjs'), `import { fileURLToPath } from 'node:url';
import { judgeCases, loadCases } from '../lib/json-cases.mjs';
const folder = fileURLToPath(new URL('.', import.meta.url));
export const coverage = () => ({ A1: loadCases(folder).flatMap(group => group.cases.map(item => item.id)) });
export const inspect = () => ({ checked: [], breaches: [] });
export const judge = options => judgeCases({ ...options, suite: loadCases(folder), file: 'add.mjs', entry: 'add' });
`);
    put(join(pack, 'versions', 'defective', 'add.mjs'), 'export const add = a => a + a;\n');
    put(join(pack, 'versions', 'fixed', 'add.mjs'), 'export const add = (a, b) => a + b;\n');
    const version = (name, reference, verdict, reason, failedChecks) =>
      ({ name, demo: true, reference, expect: { verdict, reason, failedChecks } });
    putJson(join(pack, 'versions.json'), {
      versions: [version('defective', false, 'REJECTED', 'COUNTEREXAMPLE', ['hidden-1']), version('fixed', true, 'ACCEPTED', null, [])]
    });
  }

  // Its own runner, without lib/json-cases.mjs: a process of the pack signals the controller.
  test('a pack with its own runner: the controller still opens no debugger on SIGUSR1', async () => {
    const root = await copyFactory('bare');
    plugSum(root);
    put(join(root, 'pack', 'checker.mjs'), `import { spawnSync } from 'node:child_process';
export const coverage = () => ({ A1: ['own-1'] });
export const inspect = () => ({ checked: [], breaches: [] });
export const judge = () => {
  const sent = spawnSync(process.execPath, ['-e', "process.kill(process.ppid, 'SIGUSR1')"]).status === 0;
  // The controller stays alive long enough for a debugger to announce itself.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  return { groups: [{ name: 'own', passed: sent ? ['own-1'] : [], failed: sent ? [] : ['own-1'], ms: 0 }], failure: null, counterexample: null, feedback: '' };
};
`);
    await approve(root);
    const { code, out, err } = cli(root, ['check', candidate(root, { 'add.mjs': 'export const add = 1;\n' })], { timeout: 30000 });
    assert.equal(err, '');
    assert.equal(code, 0, out);
    assert.match(out, /^ACCEPTED .*own 1\/1/);
  });

  test('a second requirement gets both verdicts and a release, with no engine file changed', async () => {
    const root = await copyFactory('bare');
    plugSum(root);
    assert.equal((await renew(root)).passed, true);
    const { results, ok } = await runDemo(root);
    assert.equal(ok, true);
    assert.deepEqual(results.map(result => [result.report.requirement, result.report.verdict]),
      [['SUM-01', 'REJECTED'], ['SUM-01', 'ACCEPTED']]);

    const { attempts } = await series(root, [{ files: { 'add.mjs': 'export const add = (a, b) => b + a;\n' }, stdout: launchOf(null).stdout }]);
    assert.equal(attempts[0].verdict, 'ACCEPTED');
    // The command the page names works as it stands, from the folder of the factory, whose name is
    // another one here.
    await writePage(root);
    // There is no review of this candidate, so the command the page names records that decision.
    const hint = /<code>(node factory\.mjs allow)<\/code>\s*<a [^>]*>([0-9a-f]{64})<\/a>\s*<code>--by "[^"<]*" --waive-review "[^"<]*"/.exec(read(join(root, 'summary.html')).replaceAll('&quot;', '"'));
    assert.ok(hint, 'no command on the page');
    assert.equal(hint[2], attempts[0].candidateDigest);
    assert.ok(!read(join(root, 'summary.html')).includes(basename(root)));
    const allowed = spawnSync(process.execPath, [...hint[1].split(' ').slice(1), hint[2], '--by', 'test', '--waive-review', 'no reviewer for a sum'], { cwd: root, encoding: 'utf8' });
    assert.equal(allowed.status, 0, allowed.stderr);
    await releaseHost(root, join(root, 'proof', 'executor', 'attempt-1.json'));
    assert.equal(read(join(root, 'released', 'add.mjs')), 'export const add = (a, b) => b + a;\n');

    // Its page is built from its own records, with its cases by rule, and nothing of the first pack.
    await writePage(root);
    const html = read(join(root, 'summary.html'));
    for (const text of ['>SUM-01</a>', 'open-1', 'hidden-1', 'Код, який написав агент', 'Уже випущено']) assert.ok(html.includes(text), text);
    assert.doesNotMatch(html, TERMS);
    assertPageCounts(root);

    const digest = folder => treeDigest(new Map(engine().map(path => [path, read(join(folder, path))])));
    assert.equal(digest(root), digest(REAL_ROOT));
  });

  const parts = [
    ['pack/policy.json', 'pack/policy.json'],
    ['pack/versions.json', 'pack/versions.json'],
    ['pack/checker.mjs', 'pack/checker.mjs'],
    ['pack/target/task.md', 'pack/target/task.md'],
    ['pack/target/public-cases.json', 'pack/target/public-cases.json'],
    ['pack/holdout-cases.json', 'pack/holdout-cases.json'],
    ['pack/versions/fixed', 'pack/versions.json']
  ];
  for (const [removed, named] of parts) {
    test(`without ${removed} every check is NOT_EARNED and names the part`, async () => {
      const root = await copyFactory('bare');
      rmSync(join(root, removed), { recursive: true });
      forgeApproval(root);
      const { report } = await check(root, FIXED);
      assert.equal(report.verdict, 'NOT_EARNED');
      assert.equal(report.reason, 'CONTROL_PACKAGE_INVALID');
      assert.ok(report.detail.includes(named), report.detail);
    });
  }

  test('loadControl returns the check ids of the content rule and of the coverage', async () => {
    const root = await copyFactory();
    const control = await loadControl(root);
    assert.equal(control.checkIds.length, 1 + 4 + 4 + HOLDOUT);
    assert.equal(json(join(root, 'pack', 'policy.json')).contentRule, control.checkIds[0]);
    assert.ok(!relative(root, control.root));
  });
});

describe('S2 sees a second export however it is written', () => {
  const second = {
    'after a function': 'export const decideBooking = function () { return 1; }, extra = 2;\n',
    'after an arrow function': 'export const decideBooking = () => null, extra = 1;\n',
    'after a pattern with a comma': 'export const decideBooking = /a,b/, extra = 1;\n',
    'on the next line': 'export const decideBooking = () => null\n  , extra = 1;\n',
    'after a byte order mark': '\uFEFFexport const decideBooking = 1, extra = 2;\n',
    'as a destructuring': 'const source = {};\nexport const decideBooking = 1, { extra } = source;\n'
  };
  for (const [name, text] of Object.entries(second)) {
    test(`a second name ${name}`, () => assert.deepEqual(breaches(text).map(item => item.rule), ['S2']));
  }

  for (const space of ['\u00a0', '\u2003', '\ufeff', '\v', '\f']) {
    test(`an export after the white space U+${space.charCodeAt(0).toString(16)}`, () => {
      assert.deepEqual(breaches(`${OK}${space}export const extra = 1;\n`), [{ rule: 'S2', line: 2 }]);
    });
  }

  const harmless = {
    'parameters of an arrow function': 'export const decideBooking = (request, existing) => [request, existing];\n',
    'an object and a list': 'export const decideBooking = () => ({ a: 1, b: [2, 3] });\n',
    'a ternary and a sequence in brackets': 'export const decideBooking = a => a ? (a, 1) : [a, 2];\n',
    'a comma inside a pattern': 'export const decideBooking = text => /a{1,3},b/.test(text);\n',
    'no semicolons': 'export const decideBooking = () => null\nconst other = 1\n',
    'a comma inside a template text': 'export const decideBooking = a => `${a}, b`\n',
    'statements after it': 'export const decideBooking = () => null;\nconst a = 1, b = 2;\n'
  };
  for (const [name, text] of Object.entries(harmless)) {
    test(`allows ${name}`, () => assert.deepEqual(breaches(text), []));
  }

  test('a check of the second name is REJECTED STRUCTURE_VIOLATION, also after other white space', async () => {
    const root = await copyFactory();
    for (const line of ['export const decideBooking2 = 1;', '\u00a0export const extra = 1;']) {
      const { report } = await check(root, `${FIXED}${line}\n`);
      assert.deepEqual([report.verdict, report.reason, report.breaches.map(item => item.rule)],
        ['REJECTED', 'STRUCTURE_VIOLATION', ['S2']], line);
    }
    const arrow = FIXED.replace('export function decideBooking(request, existing) {', 'export const decideBooking = (request, existing) => {')
      .replace(/\n$/, ', extra = 1;\n');
    const { report } = await check(root, arrow);
    assert.deepEqual([report.verdict, report.reason], ['REJECTED', 'STRUCTURE_VIOLATION'], report.detail);
  });

  test('without an answer of the parser there is no verdict', () => {
    const real = process.execPath;
    process.execPath = join(tempDir(), 'no-such-node');
    try {
      assert.throws(() => breaches('export const decideBooking = 1;\n'), /parser/);
    } finally {
      process.execPath = real;
    }
  });
});

describe('S1 and S2 are decided by what the parser states, not by the forms of the text', () => {
  const rules = text => breaches(text).map(item => item.rule);
  const source = 'data:text/javascript,export default 1';
  const imports = {
    'an import with a comment between the words': `import /**/ fs from 'node:fs';\n${OK}`,
    'a re-export with a comment between the words': `export { decideBooking } /**/ from '${source}';\n`,
    'a re-export of everything with comments': `${OK}export /**/ * /**/ from '${source}';\n`,
    'a bare import after a comment': `${OK}import/* a */'${source}';\n`
  };
  for (const [name, text] of Object.entries(imports)) {
    test(`${name}: S1`, () => assert.ok(rules(text).includes('S1'), JSON.stringify(breaches(text))));
  }

  const exports = {
    'a name that goes on after a dollar': `${OK}export const decideBooking$ = 1;\n`,
    'a function whose name goes on': `${OK}export function decideBooking$extra() {}\n`,
    'a name that goes on with an escape': `${OK}export const decideBooking\\u0078 = 1;\n`,
    'a name that goes on with a letter outside ASCII': `${OK}export const decideBooking\u00e9 = 1;\n`,
    'an export after do ... while': `${OK}do {} while (false) export const extra = 1;\n`,
    'an export named then after do ... while': `${OK}do {} while (false) export function then() {}\n`,
    'a default export after do ... while': `${OK}do ; while (false) export default 1;\n`
  };
  for (const [name, text] of Object.entries(exports)) {
    test(`${name}: S2`, () => assert.deepEqual(rules(text), ['S2']));
  }

  test('the three allowed forms pass, also without semicolons', () => {
    for (const text of ['export function decideBooking() {}\n', 'export const decideBooking = () => null\n',
      'const decideBooking = () => null\nexport { decideBooking }\n', `\uFEFF${OK}`]) {
      assert.deepEqual(breaches(text), [], text);
    }
  });

  test('a check of the task text in each of the three forms, without semicolons, is ACCEPTED', async () => {
    const root = await copyFactory();
    const head = 'export function decideBooking(request, existing) {';
    const bare = FIXED.replace(/;$/gm, '');
    assert.notEqual(bare, FIXED);
    for (const code of [bare, bare.replace(head, 'function decideBooking(request, existing) {') + 'export { decideBooking }\n',
      bare.replace(head, 'export const decideBooking = (request, existing) => {')]) {
      const { report } = await check(root, code);
      assert.equal(report.verdict, 'ACCEPTED', `${report.reason} ${report.detail} ${JSON.stringify(report.breaches)}`);
    }
  });

  test('a check of each hidden import is REJECTED STRUCTURE_VIOLATION', async () => {
    const root = await copyFactory();
    for (const code of [`import /**/ fs from 'node:fs';\n${FIXED}`, `${FIXED}export { decideBooking as other } /**/ from '${source}';\n`]) {
      const { report } = await check(root, code);
      assert.deepEqual([report.verdict, report.reason, report.groups], ['REJECTED', 'STRUCTURE_VIOLATION', []], report.detail);
      assert.ok(report.breaches.some(item => item.rule === 'S1'), JSON.stringify(report.breaches));
    }
  });

  test('each odd name beside the function is REJECTED STRUCTURE_VIOLATION', async () => {
    const root = await copyFactory();
    for (const line of ['export const decideBooking$ = 1;', 'export function decideBooking$extra() {}', 'export const decideBooking\\u0078 = 1;']) {
      const { report } = await check(root, `${FIXED}${line}\n`);
      assert.deepEqual([report.verdict, report.reason, report.breaches.map(item => item.rule)],
        ['REJECTED', 'STRUCTURE_VIOLATION', ['S2']], line);
    }
  });

  test('a text that does not parse is never ACCEPTED', async () => {
    const { report } = await check(await copyFactory(), `${FIXED}const = ;\n`);
    assert.deepEqual([report.verdict, report.reason, report.release], ['NOT_EARNED', 'CANDIDATE_FAILED', 'NOT_ALLOWED'], report.detail);
  });

  // A copy of the factory whose checker starts or asks something else in place of the parser.
  async function withParser(...changes) {
    const root = await copyFactory('bare');
    for (const [find, value] of changes) replaceOnce(join(root, 'pack', 'checker.mjs'), find, value);
    await approve(root);
    return (await check(root, FIXED)).report;
  }
  const ANSWER = 'process.stdout.write(JSON.stringify(found));';

  // The image of a container may hold a newer Node.js that loads what the controller cannot parse.
  test('a text that the parser rejects but the runner can load: NOT_EARNED CANDIDATE_FAILED', async () => {
    const report = await withParser(['if (module) {', 'if (module && false) {']);
    assert.deepEqual([report.verdict, report.reason, report.detail, report.release],
      ['NOT_EARNED', 'CANDIDATE_FAILED', 'the candidate does not parse as a module', 'NOT_ALLOWED']);
  });

  const silent = {
    'cannot start': [['spawnSync(process.execPath, PARSER_ARGS,', "spawnSync('factory-no-such-program', PARSER_ARGS,"]],
    'does not end in its time': [[ANSWER, 'for (;;) {}'], ['timeout: 30000', 'timeout: 500']],
    'ends with a failure after a good answer': [[ANSWER, `${ANSWER} process.exitCode = 1;`]],
    'prints no JSON': [[ANSWER, "process.stdout.write('parsed');"]],
    'prints nothing': [[ANSWER, '']],
    'prints another form': [[ANSWER, "process.stdout.write('{\"parsed\":\"yes\"}');"]],
    'leaves the names out': [[ANSWER, "process.stdout.write('{\"parsed\":true,\"imports\":0}');"]],
    'leaves the imports out': [[ANSWER, "process.stdout.write('{\"parsed\":true,\"names\":[]}');"]]
  };
  for (const [name, changes] of Object.entries(silent)) {
    test(`a parser that ${name}: no verdict`, async () => {
      const report = await withParser(...changes);
      assert.deepEqual([report.verdict, report.reason, report.release], ['NOT_EARNED', 'INTERNAL_ERROR', 'NOT_ALLOWED'], report.detail);
    });
  }
});

describe('S5 knows an absolute path by its form, not by a list of folders', () => {
  // Assembled at run time: this file holds no path of a machine.
  const path = (...names) => ['', ...names].join('/');
  const found = [
    path('srv', 'company', 'private', 'file'), path('data', 'x', 'y'), path('usr', 'local', 'bin'), path('bin', 'true'),
    path('api', 'rooms'), path('media', 'disk', 'a.txt'), path('srv', 'us', 'file'), path('Volumes', 'Disk', 'x'),
    path('nix', 'store', 'abc-1'), path('run', 'secrets', 'x'), path('a1', 'b'), `file:${path('', 'share')}`,
    ['D:', 'work', 'thing'].join('\\'), ['E:', 'work', 'thing'].join('/'),
    // Two or three slashes without a scheme, and a first folder of one letter.
    path('', 'srv', 'company', 'file'), path('', '', 'srv', 'company', 'file'), path('c', 'Users', 'name', 'x'), path('d', 'x', 'y')
  ];
  for (const sample of found) {
    test(`finds ${sample.split(/[\\/]/).join(' ')}`, () => {
      assert.deepEqual(findUnsafe(`ok\n// see ${sample}\n`), [2]);
      assert.deepEqual(findUnsafe(`const where = '${sample.replaceAll('\\', '\\\\')}';`), [1]);
    });
  }

  const harmless = [
    'text.replace(/-/g, "")', 'const ok = /abc/.test(value);', 'const at = (end - start)/60000/60;', 'const half = total / 2 / 2;',
    'const pattern = /\\d\\dT\\d\\d:\\d\\d/;', 'https://example.org/a/b', 'and/or', 'YYYY/MM/DD', 'a = b /c/ d', '// half-open [start, end) / gap',
    'const x = /^ab/i.exec(y);', 'split(/,/).source', 'items.map(a => a)//done', '1/2/3', 'const re = /ab/gm;', 'x /= 2; y //= 3',
    'http://localhost:8080/a/b', 'file or folder/subfolder/name', '/a/i.test(value)', '/x/g', 'const q = n / m / k;', '// see [1]/[2]'
  ];
  for (const sample of harmless) {
    test(`does not flag ${sample}`, () => assert.deepEqual(findUnsafe(sample), []));
  }

  // These patterns run in the controller over candidate text, which no time limit covers.
  test('long lines of slashes and names are judged fast', () => {
    for (const unit of ['/', '//', '/a', '/ab', '/a/', 'a/', ':/', ' /', '/1', '/ab/gm', '/.', '\\/']) {
      const line = unit.repeat(Math.ceil(60000 / unit.length));
      const started = Date.now();
      findUnsafe(line);
      findUnsafe(`/${'a'.repeat(60000)}${unit}`);
      assert.ok(Date.now() - started < 2000, `${JSON.stringify(unit)}: ${Date.now() - started} ms`);
    }
  });

  test('a check of such a line is REJECTED UNSAFE_CONTENT and the line is not copied', async () => {
    const root = await copyFactory();
    const line = `// ${path('srv', 'company', 'private', 'file')}`;
    const { report, reportPath } = await check(root, `${FIXED}${line}\n`);
    assert.deepEqual([report.verdict, report.reason, report.candidateDir], ['REJECTED', 'UNSAFE_CONTENT', null]);
    assert.ok(!read(reportPath).includes('company'));
  });
});
