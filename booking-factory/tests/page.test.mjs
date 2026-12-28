// summary.html: the same records give the same bytes, nothing on it is loaded from an address,
// text of agents, candidates and packs stays text, every number is the number of its record, and
// `allow` refuses a page that shows something else. Everything runs on throw-away copies. With
// PAGE_PREVIEW=<folder> the pages of the states built here are also saved there.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as nodeModule from 'node:module';
import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { homedir, hostname, userInfo } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { controlDigest, isRelativePath, treeDigest, walk, writeApproval } from '../lib/control.mjs';
import { price, readAttempts } from '../lib/evidence.mjs';
import { runInputs } from '../lib/json-cases.mjs';
import { SCRIPT, STYLE } from '../lib/page-assets.mjs';
import { assertPageCounts } from '../lib/page-check.mjs';
import { assertPageCurrent, renderPage, writePage } from '../lib/page.mjs';
import { runReview } from '../lib/review.mjs';
import { defectFinding, passesButWrong } from '../pack/drills.mjs';
import { qualify } from '../lib/qualify.mjs';
import { allowRelease } from '../lib/release.mjs';
import { about, cases as viewCases, draw, say } from '../pack/view.mjs';
import {
  DEFECTIVE, FIXED, HOLDOUT, failedBy, REAL_ROOT, WAIVE, WAIVED, allowPaged, approve, changeJson, check, cli, copyFactory, json, launchOf, put, putJson,
  read, renew, replaceOnce, series, tempDir, checkReleasedHost, releaseHost,
  hostPolicy, publishAsWithDocker, holdoutCases, publicCases, releasedUnderVersionOne, standIn
} from './helpers.mjs';

const page = root => join(root, 'summary.html');
const permitFile = root => join(root, 'permits', 'release.json');
const attemptFile = (root, number) => join(root, 'proof', 'executor', `attempt-${number}.json`);
const engineModule = (root, name) => import(pathToFileURL(join(root, 'lib', name)).href);
const bytes = root => read(page(root));
const sectionOf = (html, id) => {
  const from = html.indexOf(`<section id="${id}">`);
  assert.notEqual(from, -1, `no section ${id}`);
  return html.slice(from, html.indexOf('\n</section>', from));
};
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
const decoded = value => value.replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => ENTITIES[name]);
const facts = html => [...html.matchAll(
  /<a class="fact" data-rule="(\w+)" data-field="([^"]*)" data-records="([^"]*)"(?: href="([^"]*)")? title="[^"]*">([^<]*)<\/a>/g)]
  .map(([, rule, field, records, href, value]) => ({ rule, field, records, href, value: decoded(value) }));
const totalsOf = html => Object.fromEntries(facts(html).filter(item => item.rule === 'total').map(item => [item.field, item.value]));

// --- the worlds ------------------------------------------------------------------------------

const APPROVER = 'Zz-Owner-Marker';

function markPaid(root) {
  for (const number of [1, 2, 3]) {
    if (existsSync(attemptFile(root, number))) changeJson(attemptFile(root, number), record => { record.executor.kind = 'claude-code'; });
  }
}

async function approveBy(root) {
  for (const kind of ['control', 'factory']) await writeApproval(root, { by: APPROVER, kind });
}

const bases = new Map();
function world(name, build) {
  return async () => {
    if (!bases.has(name)) bases.set(name, build());
    const root = tempDir();
    cpSync(await bases.get(name), root, { recursive: true });
    return root;
  };
}

// One refused and one accepted attempt, as if they were paid ones; nothing permitted.
const attempted = world('attempted', async () => {
  const root = await copyFactory('ready');
  await approveBy(root);
  await series(root, [launchOf(DEFECTIVE), launchOf(FIXED)]);
  markPaid(root);
  await writePage(root);
  return root;
});

// The same, then permitted, released and published as `evidence` publishes on a machine with
// Docker: every kind of record exists.
// One review call with a stand-in that gives these findings.
async function paidReview(root, target, findings = [], risks = []) {
  const cli = standIn(root, { launches: [launchOf(null, { result: JSON.stringify({ findings, risks }), total_cost_usd: 0.05 })] });
  return runReview({ root, ...target, command: cli.command, contained: null });
}

// The same as `attempted` after a valid review of the accepted attempt.
const reviewed = world('reviewed', async () => {
  const root = await attempted();
  await paidReview(root, { knownDefect: true }, [defectFinding]);
  await paidReview(root, { report: join(root, 'proof', 'executor', 'attempt-2.json') });
  markPaid(root);
  await writePage(root);
  return root;
});

const full = world('full', async () => {
  const root = await attempted();
  const digest = json(attemptFile(root, 2)).candidateDigest;
  await allowPaged(root, { candidateDigest: digest, by: APPROVER });
  await releaseHost(root, join(root, 'proof', 'executor', 'attempt-2.json'));
  await publishAsWithDocker(root);
  await checkReleasedHost(root);
  await writePage(root);
  return root;
});

// The attempts of `attempted` under a policy without a container, so that the commands `release`
// and `evidence` run the candidate on a machine without Docker too.
const attemptedOnHost = world('attempted-on-host', async () => {
  const root = await copyFactory('ready');
  await hostPolicy(root);
  await approveBy(root);
  await series(root, [launchOf(DEFECTIVE), launchOf(FIXED)]);
  markPaid(root);
  await writePage(root);
  return root;
});

const digestOfSecond = root => json(attemptFile(root, 2)).candidateDigest;

async function preview(name, root) {
  if (!process.env.PAGE_PREVIEW) return;
  const folder = resolve(process.env.PAGE_PREVIEW, name);
  mkdirSync(folder, { recursive: true });
  for (const part of ['summary.html', 'pack', 'permits', 'proof', 'released']) {
    if (existsSync(join(root, part))) cpSync(join(root, part), join(folder, part), { recursive: true });
  }
}

// --- what a page may hold --------------------------------------------------------------------

const TAGS = new Set(('!doctype html head meta title style body section h1 h2 h3 p ul ol li a span code details summary pre ' +
  'table tr th td div strong button figure figcaption svg rect line text script main nav bdi br ins del').split(' '));
const ATTRIBUTES = new Set(('html lang charset http-equiv content name class id href title data-rule data-field data-records ' +
  'data-record data-do hidden type tabindex viewbox width height role aria-label aria-live x y x1 y1 x2 y2 open name').split(' '));

const withoutCode = html => html.replace(/(<style>)[\s\S]*?(<\/style>)/g, '$1$2').replace(/(<script>)[\s\S]*?(<\/script>)/g, '$1$2');
const tagsOf = html => withoutCode(html).match(/<[^>]*>/g) ?? [];

function assertSelfContained(html) {
  const hashOf = content => `'sha256-${createHash('sha256').update(content).digest('base64')}'`;
  const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)];
  const styles = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)];
  assert.equal(scripts.length, 1, 'one script');
  assert.equal(styles.length, 1, 'one style');
  const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html)?.[1];
  assert.equal(policy,
    `default-src 'none'; script-src ${hashOf(scripts[0][1])}; style-src ${hashOf(styles[0][1])}; base-uri 'none'; form-action 'none'`);
  assert.doesNotMatch(scripts[0][1], /fetch|XMLHttpRequest|WebSocket|sendBeacon|innerHTML|outerHTML|insertAdjacent|eval|Function\(|import|location|window\.open|localStorage|https?:/);
  assert.doesNotMatch(styles[0][1], /url\(|@import|https?:/);
  new vm.Script(scripts[0][1]);
  for (const tag of tagsOf(html)) {
    const name = /^<\/?([!a-zA-Z0-9]+)/.exec(tag)?.[1].toLowerCase();
    assert.ok(TAGS.has(name), `tag not allowed: ${tag.slice(0, 80)}`);
    for (const [, attribute, value] of tag.slice(1).matchAll(/\s([^\s"'=<>/]+)(?:="([^"]*)")?/g)) {
      const key = attribute.toLowerCase();
      if (name === '!doctype') continue;
      assert.ok(ATTRIBUTES.has(key), `attribute not allowed: ${key} in ${tag.slice(0, 80)}`);
      if (key === 'href') {
        assert.equal(name, 'a', tag);
        assert.ok(/^#[a-z]+(-\d+)?$/.test(value) || (isRelativePath(value) && !value.startsWith('-')), `address: ${value}`);
      }
      if (key === 'content') assert.doesNotMatch(value, /url=|https?:/i, tag);
    }
  }
}

describe('nothing on the page is loaded from an address', () => {
  test('the pages with all records, with refusals and with no records are self-contained', async () => {
    for (const root of [await full(), await attempted(), await copyFactory('bare')]) {
      await writePage(root);
      assertSelfContained(bytes(root));
    }
  });

  test('control: the same check refuses each way of reaching an address', async () => {
    const html = bytes(await full());
    const faults = {
      'an image': '<img src="https://example.invalid/x.png">',
      'a frame': '<iframe src="a.html"></iframe>',
      'a form target': '<form action="https://example.invalid/"></form>',
      'an external script': '<script src="x.js"></script>',
      'a style sheet link': '<link rel="stylesheet" href="x.css">',
      'an inline handler': '<p onclick="x()">x</p>',
      'a style attribute': '<p style="background: url(x)">x</p>',
      'a protocol-relative link': '<a href="//example.invalid/">x</a>',
      'an absolute link': '<a href="https://example.invalid/">x</a>',
      'a link out of the folder': '<a href="../secret.json">x</a>',
      'a refresh': '<meta http-equiv="refresh" content="0; url=https://example.invalid/">'
    };
    for (const [name, fault] of Object.entries(faults)) {
      assert.throws(() => assertSelfContained(html.replace('<body>', `<body>\n${fault}`)), assert.AssertionError, name);
    }
    assert.throws(() => assertSelfContained(html.replace("'use strict';", "'use strict';\nfetch('a');")), assert.AssertionError);
    assert.throws(() => assertSelfContained(html.replace("'use strict';", "'use strict'; // changed")), assert.AssertionError, 'hash');
    assert.throws(() => assertSelfContained(html.replace(/<meta http-equiv[^>]*>/, '')), assert.AssertionError, 'no policy');
  });

  test('the script and the style on the page are the constants of the assets module', async () => {
    const html = bytes(await full());
    assert.ok(html.includes(`<script>${SCRIPT}</script>`));
    assert.ok(html.includes(`<style>${STYLE}</style>`));
  });
});

// --- determinism -----------------------------------------------------------------------------

const elsewhere = () => ({
  env: { PATH: tempDir('factory-path-'), TZ: 'Pacific/Kiritimati', LANG: 'uk_UA.UTF-8', LC_ALL: 'tr_TR.UTF-8',
    USER: 'zz-user-marker', LOGNAME: 'zz-user-marker', HOME: tempDir('zz-home-marker-'), HOSTNAME: 'zz-host-marker' }
});

function copyElsewhere(root) {
  const other = tempDir('копія з пробілом-');
  cpSync(root, other, { recursive: true });
  return other;
}

describe('the same records give the same bytes', () => {
  test('built twice, and from a copy under another path with another TZ, locale and user', async () => {
    const root = await full();
    const first = bytes(root);
    await writePage(root);
    assert.equal(bytes(root), first);
    const other = copyElsewhere(root);
    rmSync(page(other));
    const run = cli(other, ['page'], elsewhere());
    assert.equal(run.code, 0, run.err);
    assert.match(run.out, /^PAGE  \S.*summary\.html\n$/);
    assert.equal(bytes(other), first);
  });

  test('no folder, user, host, owner name or time of the build is in the file', async () => {
    const root = await full();
    const other = copyElsewhere(root);
    assert.equal(cli(other, ['page'], elsewhere()).code, 0);
    const html = bytes(other);
    const local = [root, other, REAL_ROOT, homedir(), ['', 'tmp', ''].join('/'), 'zz-home-marker', 'zz-user-marker', 'zz-host-marker', APPROVER];
    if (hostname().length > 3) local.push(hostname());
    if (userInfo().username.length > 3) local.push(userInfo().username);
    for (const text of local) assert.ok(!html.includes(text), `the page holds ${text}`);
    // Every time on the page is a number with a record.
    const rest = html.replace(/<a class="fact"[^>]*>[^<]*<\/a>/g, '');
    assert.doesNotMatch(rest, /\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d/);
  });

  test('control: a builder that prints its folder or time zone gives other bytes elsewhere', async () => {
    const root = await attempted();
    replaceOnce(join(root, 'lib', 'page.mjs'), '\'<html lang="uk">\'', '`<html lang="uk" data-x="${root} ${process.env.TZ}">`');
    const other = copyElsewhere(root);
    assert.equal(cli(root, ['page'], { env: { TZ: 'UTC' } }).code, 0);
    assert.equal(cli(other, ['page'], elsewhere()).code, 0);
    assert.notEqual(bytes(other), bytes(root));
    assert.ok(bytes(other).includes(other) && bytes(other).includes('Pacific/Kiritimati'));
  });
});

// --- text stays text -------------------------------------------------------------------------

// Short enough for the smallest limit of the builder (60 characters for a stage name).
const PAYLOAD = `"'></style></pre></a></script><img onerror=x>-->`;
const ESCAPED = '&quot;&#39;&gt;&lt;/style&gt;&lt;/pre&gt;&lt;/a&gt;&lt;/script&gt;&lt;img onerror=x&gt;--&gt;';

// The page built with a harmless word and with the payload in the same place has the same tags:
// the payload made no element, closed none and left no attribute.
async function assertOnlyText(root, place, { escaped = ESCAPED, times = 1, neutral: word = 'NEUTRAL' } = {}) {
  await place(word);
  const neutral = await renderPage(root);
  await place(PAYLOAD);
  const hostile = await renderPage(root);
  assert.ok(hostile.split(escaped).length > times, 'the text did not reach the page');
  assert.deepEqual(tagsOf(hostile).map(tag => tag.replace(/="[^"]*"/g, '=""')),
    tagsOf(neutral).map(tag => tag.replace(/="[^"]*"/g, '=""')));
  assert.ok(!hostile.includes('<img') && !hostile.includes('<!--'));
  assertSelfContained(hostile);
}

const inRecord = (root, file, change) => value => changeJson(join(root, file), record => change(record, value));

describe('text of an agent, a candidate, a record or a pack is only text', () => {
  const places = {
    'the claim of the agent': ['proof/executor/attempt-2.json', (r, v) => { r.executor.claim = v; }],
    'a changed file of the workspace': ['proof/executor/attempt-2.json', (r, v) => { r.executor.workspaceChanges = [v]; }],
    'the model named by the CLI': ['proof/executor/attempt-2.json', (r, v) => { r.executor.modelsUsed = [v]; }],
    'the reason code of an attempt': ['proof/executor/attempt-1.json', (r, v) => { r.reason = v; }],
    'the run id of an attempt': ['proof/executor/attempt-2.json', (r, v) => { r.runId = v; for (const s of r.stages) s.runId = v; }],
    'a failed check id': ['proof/executor/attempt-1.json', (r, v) => { r.failedChecks = [v]; }],
    'the answer of a counterexample': ['proof/executor/attempt-1.json', (r, v) => { r.counterexample.actual = { x: v }; }],
    'a stage name and role': ['proof/executor/attempt-2.json', (r, v) => { r.stages[0].stage = v; r.stages[0].role = v; }],
    'a stage of a demo, which names the expected steps': ['proof/demo-fixed.json', (r, v) => { const last = r.stages.at(-1);
      if (last.stage === 'NEUTRAL') last.stage = v;
      else r.stages.push({ ...last, stage: v });
    }],
    'the fault of a drill': ['proof/drills.json', (r, v) => { r.drills[0].fault = v; }],
    'the cells of a drill': ['proof/drills.json', (r, v) => {
      Object.assign(r.drills[0], { id: v, expected: v, observed: v, status: v, principles: [v] });
    }],
    'a version name of the qualification': ['proof/qualification.json', (r, v) => { r.versions[0].name = v; }],
    'the verdict expected by the qualification': ['proof/qualification.json', (r, v) => { r.versions[0].expected.verdict = v; }]
  };
  for (const [name, [file, change]] of Object.entries(places)) {
    test(name, async () => {
      const root = await full();
      // Drill rows are ordered by their principle, so the harmless word has to sort like the payload.
      const neutral = name === 'the cells of a drill' ? '"NEUTRAL' : 'NEUTRAL';
      await assertOnlyText(root, inRecord(root, file, change), { neutral });
    });
  }

  test('a verdict outside the three known ones stops the build, in every kind of run record', async () => {
    for (const file of ['proof/executor/attempt-2.json', 'proof/demo-fixed.json', 'proof/released/check-1.json']) {
      for (const verdict of [PAYLOAD, 'constructor', 'toString', '__proto__']) {
        const root = await full();
        changeJson(join(root, file), r => { r.verdict = verdict; });
        await assert.rejects(renderPage(root), { reason: 'RECORD_INVALID' }, `${file} ${verdict}`);
      }
    }
  });

  test('a ledger state other than the two known ones stops the build', async () => {
    const root = await attempted();
    changeJson(attemptFile(root, 2), r => { r.state = PAYLOAD; });
    await assert.rejects(renderPage(root), { reason: 'RECORD_INVALID' });
  });

  test('the requirement name of the policy', async () => {
    const root = await full();
    await assertOnlyText(root, value => changeJson(join(root, 'pack', 'policy.json'), p => { p.requirement = value; }));
  });

  test('the kept code of the agent', async () => {
    const root = await full();
    await assertOnlyText(root, value => {
      const code = `${FIXED}// ${value}\n<li class="run" data-record="x">\n</li>\n<a class="fact">\n`;
      put(join(root, 'proof', 'executor', 'attempt-2', 'booking.mjs'), code);
      changeJson(attemptFile(root, 2), r => { r.candidateDigest = treeDigest(new Map([['booking.mjs', Buffer.from(code)]])); });
    });
    // The lines that imitate the page's own markers do not confuse the recount.
    changeJson(join(root, 'proof', 'released', 'check-1.json'), r => { r.candidateDigest = digestOfSecond(root); });
    await writePage(root);
    assertPageCounts(root);
  });

  test('a kept file with a name that is not a plain path stops the build', async () => {
    const root = await attempted();
    put(join(root, 'proof', 'executor', 'attempt-2', '"><img src=x>.mjs'), 'x\n');
    await assert.rejects(renderPage(root), { reason: 'RECORD_INVALID' });
  });

  test('a kept candidate that differs from its record stops the build', async () => {
    const root = await attempted();
    put(join(root, 'proof', 'executor', 'attempt-2', 'booking.mjs'), `${FIXED}// other\n`);
    await assert.rejects(renderPage(root), { reason: 'RECORD_INVALID' });
  });

  test('the feedback of an attempt and the detail of a refusal are not on the page at all', async () => {
    const root = await full();
    const before = await renderPage(root);
    changeJson(attemptFile(root, 1), r => { r.feedback = PAYLOAD; r.detail = PAYLOAD; r.executor.claimRaw = PAYLOAD; });
    assert.equal(await renderPage(root), before);
  });

  test('hidden and direction-changing characters become visible marks', async () => {
    const root = await attempted();
    changeJson(attemptFile(root, 2), r => { r.executor.claim = 'a\u202eb\u200bc\u0007d'; });
    const html = await renderPage(root);
    assert.ok(html.includes('a⟨U+202E⟩b⟨U+200B⟩c⟨U+0007⟩d'));
    assert.doesNotMatch(html, /[\u202e\u200b\u0007]/);
  });

  test('a claim as long as the record keeps is marked as cut; control: a shorter one is not', async () => {
    const root = await attempted();
    for (const [length, marked] of [[500, true], [499, false]]) {
      changeJson(attemptFile(root, 2), r => { r.executor.claim = 'x'.repeat(length); });
      assert.equal((await renderPage(root)).includes('(скорочено в записі)'), marked, `${length}`);
    }
  });

  test('the code is listed line by line, wrapped and read left to right', async () => {
    const root = await attempted();
    // The second listing is that of attempt 2, the fixed version.
    const listed = [...sectionOf(await renderPage(root), 'attempts').matchAll(/<ol class="code">\n([\s\S]*?)\n<\/ol>/g)][1][1].split('\n');
    const lines = FIXED.replace(/\n$/, '').split('\n');
    assert.deepEqual(listed.map(line => decoded(line.replace(/^<li>|<\/li>$/g, ''))), lines);
    // The property is not inherited, so it has to stand on each line, not only on the list.
    const reaches = /^\.code li \{[^}]*direction: ltr; unicode-bidi: bidi-override;/m;
    assert.match(STYLE, reaches);
    assert.doesNotMatch(STYLE.replace(/^\.code li \{.*$/m, ''), reaches);
    assert.match(STYLE, /pre-wrap/);
  });

  // The pack: its case files and its view are shown only under a matching control approval.
  const viewSource = value => `const V = ${JSON.stringify(value)};
export const about = () => ({ title: V, defect: { checkId: 'H04', headline: V }, groups: { [V]: V } });
export const cases = () => [{ id: V, rule: V, group: V, source: 'holdout-cases.json', input: { in: V }, expected: { out: V } }];
export const say = () => V;
export const draw = () => ({ width: 10, height: 10, title: V, shapes: [{ type: 'text', x: 1, y: 1, text: V, kind: 'plain' }] });
`;
  const reasonSource = value => `const V = ${JSON.stringify(value)};
export const cases = () => [{ id: 'H04', rule: 'R3', group: 'holdout', source: 'holdout-cases.json', input: [V], expected: V }];
export const draw = () => ({ why: V });
`;
  for (const [name, source] of [['ids, inputs, answers, short texts and drawing labels of the view', viewSource],
    ['the reason why a case is not drawn, and the answers without say()', reasonSource]]) {
    test(name, async () => {
      const root = await full();
      const reason = name.startsWith('the reason');
      await assertOnlyText(root, async value => {
        put(join(root, 'pack', 'view.mjs'), source(value));
        await approve(root);
      }, { times: reason ? 2 : 6 });
    });
  }

  test('rule names and check ids of a pack without a view', async () => {
    const root = await attempted();
    rmSync(join(root, 'pack', 'view.mjs'));
    const checker = join(root, 'pack', 'checker.mjs');
    const original = read(checker);
    await assertOnlyText(root, async value => {
      put(checker, original.replace('export function coverage(', `export const coverage = () => {
  const found = coverage_();
  return { ...found, R1: [...found.R1, ${JSON.stringify(value)}] };
};
function coverage_(`));
      await approve(root);
    });
  });

  test('control: without the escaping the same text becomes markup', async () => {
    const root = await attempted();
    replaceOnce(join(root, 'lib', 'page.mjs'),
      'const text = (value, max, lines) => plain(value, max, lines).replace(/[&<>"\']/g, one => ENTITIES[one]);',
      'const text = (value, max, lines) => plain(value, max, lines);');
    changeJson(attemptFile(root, 2), r => { r.executor.claim = PAYLOAD; });
    const html = await (await engineModule(root, 'page.mjs')).renderPage(root);
    assert.ok(html.includes('<img onerror=x>'));
    assert.throws(() => assertSelfContained(html), assert.AssertionError);
  });
});

// --- every number names its record -----------------------------------------------------------

const valueAt = (data, field) => field === '.' ? data : field.split('.').reduce((found, name) => found?.[name], data);

// The test's own reading of a shown value.
function assertFact(root, { rule, field, records, value }) {
  const where = `${records} ${field}`;
  // A total over records that do not exist yet counts nothing; it then links nowhere (below).
  if (rule === 'total' && records === 'proof/review' && !existsSync(join(root, records))) {
    return assert.ok(['0', '0.0000'].includes(value), where);
  }
  assert.ok(existsSync(join(root, records)), where);
  if (rule === 'total') return;
  if (field.endsWith('.status') && field.startsWith('drills.')) {
    const states = { pass: 'пройшов', fail: 'не пройшов', 'not-run-here': 'тут не запускався' };
    return assert.equal(value, states[valueAt(json(join(root, records)), field)], where);
  }
  const found = valueAt(json(join(root, records)), field);
  if (rule === 'duration') {
    return assert.equal(value, `${((Date.parse(found.finishedAt) - Date.parse(found.startedAt)) / 1000).toFixed(3)} с`, where);
  }
  assert.notEqual(found, undefined, where);
  if (typeof found === 'boolean') assert.equal(value, found ? 'так' : 'ні', where);
  else if (typeof found === 'number') assert.equal(Number(value), field.endsWith('Usd') ? Number(found.toFixed(4)) : found, where);
  else if (/^[0-9a-f]{64}$/.test(found)) assert.ok(value.length >= 12 && found.startsWith(value), where);
  else if (/^\d{4}-\d\d-\d\dT/.test(found)) assert.equal(value, `${found.slice(0, 10)} ${found.slice(11, 19)} UTC`, where);
  else if (field === 'isolation' || field.endsWith('.isolation')) {
    const labels = { container: 'контейнер без мережі', 'node-permission': 'процес Node.js з обмеженими правами на цій машині' };
    assert.equal(value, labels[found], where);
  } else assert.equal(value, found, where);
}

function assertLinksStay(root, html) {
  const hrefs = [...html.matchAll(/ href="([^"]*)"/g)].map(found => found[1]);
  assert.ok(hrefs.length > 0);
  for (const href of hrefs) {
    if (href.startsWith('#')) {
      assert.ok(html.includes(` id="${href.slice(1)}"`), href);
      continue;
    }
    assert.ok(resolve(root, href).startsWith(`${root}${sep}`), `leaves the folder: ${href}`);
    assert.ok(existsSync(join(root, href)), `missing: ${href}`);
  }
}

// The text of the first screen that is not a fact, a link or a tag.
const looseText = html => sectionOf(html, 'decision').replace(/<a [^>]*>[^<]*<\/a>/g, '').replace(/<[^>]*>/g, ' ');

describe('every number names a record and is the number of that record', () => {
  test('every fact of a page with every kind of record, and every link', async () => {
    const root = await full();
    const html = bytes(root);
    const found = facts(html);
    assert.ok(found.length > 250, `${found.length} facts`);
    assert.equal(found.length, html.split('class="fact"').length - 1, 'a fact the test could not read');
    for (const item of found) assertFact(root, item);
    assertLinksStay(root, html);
  });

  test('the totals are those of the two attempts and the release', async () => {
    const root = await full();
    const durations = [1, 2].map(number => json(attemptFile(root, number)))
      .reduce((sum, r) => sum + Date.parse(r.finishedAt) - Date.parse(r.startedAt), 0);
    assert.deepEqual(totalsOf(bytes(root)), {
      latestAttempt: '2', latestCandidate: digestOfSecond(root).slice(0, 12), latestVerdict: 'ACCEPTED', latestReason: 'немає',
      lastRelease: '1', answer: '✔ Уже випущено, чинні правила виконує', currentRecord: 'proof/released/check-1.json', attempts: '2', accepted: '1', refused: '1', notEarned: '0', unfinished: '0',
      durationMs: `${(durations / 1000).toFixed(3)} с`, spentUsd: '0.2000', acceptedChanges: '1', priceUsd: '0.2000',
      reviewCalls: '0', reviewUsd: '0.0000'
    });
    assert.equal(price(root).totalUsd, 0.2);
  });

  test('control: the fact reading fails on a changed number and the link check on a missing record', async () => {
    const root = await full();
    const found = facts(bytes(root)).find(item => item.field === 'executor.costUsd');
    assert.throws(() => assertFact(root, { ...found, value: '0.0100' }), assert.AssertionError);
    assert.throws(() => assertLinksStay(root, ' href="proof/none.json"'), assert.AssertionError);
    assert.throws(() => assertLinksStay(root, ' href="../x"'), assert.AssertionError);
  });

  test('no digit on the first screen stands outside a fact', async () => {
    for (const root of [await full(), await attempted()]) {
      assert.doesNotMatch(looseText(bytes(root)), /\d/);
    }
    const injected = bytes(await full()).replace('<h2>Спроби й гроші</h2>', '<h2>Спроби й гроші</h2>\n<p>7 спроб</p>');
    assert.match(looseText(injected), /\d/);
  });
});

// --- states of the first screen --------------------------------------------------------------

const answerOf = html => /<p class="answer (\w+)">\s*<a [^>]*>(\S) ([^<]*)<\/a>/.exec(html).slice(1);

describe('the first screen answers by the state of the records', () => {
  test('no approval, no records, only the sealed pack', async () => {
    const root = await copyFactory('bare');
    await writePage(root);
    assert.deepEqual(answerOf(bytes(root)), ['no', '✖', 'Ні: пакет або рушій не погоджено']);
    assert.deepEqual([totalsOf(bytes(root)).attempts, totalsOf(bytes(root)).latestCandidate], ['0', 'немає']);
    assert.ok(sectionOf(bytes(root), 'cases').includes('APPROVAL_MISSING'));
    assertPageCounts(root);
    await preview('no-approval', root);
  });

  test('approved without a candidate', async () => {
    const root = await copyFactory('ready');
    await writePage(root);
    assert.deepEqual(answerOf(bytes(root)), ['wait', '…', 'Кандидата ще немає']);
    await preview('no-records', root);
  });

  test('accepted and free: the full allow command with the full digest', async () => {
    const root = await reviewed();
    assert.deepEqual(answerOf(bytes(root)), ['yes', '✔', 'Перешкод немає, рішення за людиною']);
    const first = sectionOf(bytes(root), 'decision');
    assert.match(first, new RegExp(`factory\\.mjs allow</code>\\s*<a [^>]*>${digestOfSecond(root)}</a>\\s*<code>--by`));
    await preview('accepted-free', root);
  });

  test('permitted, then released', async () => {
    const root = await attempted();
    await allowPaged(root, { candidateDigest: digestOfSecond(root), by: APPROVER });
    await writePage(root);
    assert.deepEqual(answerOf(bytes(root)), ['yes', '✔', 'Дозволено, чекає release']);
    await preview('permitted', root);
    await releaseHost(root, join(root, 'proof', 'executor', 'attempt-2.json'));
    await writePage(root);
    assert.deepEqual(answerOf(bytes(root)), ['yes', '✔', 'Уже випущено, чинні правила виконує']);
    await preview('released', root);
  });

  test('a verdict only under earlier rules is not shown as current', async () => {
    const root = await attempted();
    for (const number of [1, 2]) changeJson(attemptFile(root, number), r => { r.controlDigest = '0'.repeat(64); });
    await writePage(root);
    const html = bytes(root);
    assert.deepEqual(answerOf(html), ['wait', '…', 'Поки ні: вердикт лише за попередніми правилами']);
    assert.ok(sectionOf(html, 'decision').includes('правила спроби (попередні правила)'));
    assert.ok(sectionOf(html, 'decision').includes('за попередніми правилами; за чинними ще не перевірено'));
    assert.ok(!sectionOf(html, 'decision').includes('<p class="label">за чинними правилами</p>'));
    const waits = waitingHtml(html);
    for (const part of ['<code>check</code>', '<code>allow</code>', '<code>review --paid</code>', '<code>release</code>']) {
      assert.ok(waits.includes(part), part);
    }
    await preview('earlier-rules', root);
  });

  const endings = {
    'refused three times': [[launchOf(DEFECTIVE), launchOf(`${DEFECTIVE}\n`), launchOf(`${DEFECTIVE}\n\n`)], 'no',
      { attempts: '3', refused: '3', latestReason: 'COUNTEREXAMPLE' }],
    'unknown cost': [[launchOf(FIXED, { total_cost_usd: undefined })], 'no',
      { attempts: '1', notEarned: '1', latestReason: 'COST_UNKNOWN', spentUsd: 'не визначено COST_UNKNOWN' }],
    'no change': [[launchOf(null), launchOf(null)], 'wait', { attempts: '1', notEarned: '1' }]
  };
  for (const [name, [launches, answer, expected]] of Object.entries(endings)) {
    test(`a series that ends with ${name}`, async () => {
      const root = await copyFactory('ready');
      await series(root, launches);
      markPaid(root);
      await writePage(root);
      const totals = totalsOf(bytes(root));
      for (const [field, value] of Object.entries(expected)) assert.equal(totals[field], value, field);
      assert.equal(answerOf(bytes(root))[0], answer);
      assertPageCounts(root);
      assertSelfContained(bytes(root));
      await preview(name.replaceAll(' ', '-'), root);
    });
  }

  test('an attempt that did not finish', async () => {
    const root = await attempted();
    const { runId, attempt, requirement, controlDigest: digest, startedAt } = json(attemptFile(root, 2));
    putJson(attemptFile(root, 2), { schema: 1, runId, attempt, requirement, controlDigest: digest, startedAt, state: 'STARTED' });
    rmSync(join(root, 'proof', 'executor', 'attempt-2'), { recursive: true });
    await writePage(root);
    assert.deepEqual([totalsOf(bytes(root)).unfinished, totalsOf(bytes(root)).spentUsd], ['1', 'не визначено COST_UNKNOWN']);
    assert.ok(sectionOf(bytes(root), 'attempts').includes('вартість невідома'));
    assertPageCounts(root);
    await preview('unfinished', root);
  });

  const broken = {
    'a ledger with a gap': root => rmSync(attemptFile(root, 1)),
    'a finished record without a verdict': root => changeJson(attemptFile(root, 2), r => { delete r.verdict; }),
    'a record that is not JSON': root => put(join(root, 'proof', 'drills.json'), '{')
  };
  for (const [name, fault] of Object.entries(broken)) {
    test(`${name}: page exits 3 with RECORD_INVALID and the old page stays`, async () => {
      const root = await attempted();
      const before = bytes(root);
      fault(root);
      const run = cli(root, ['page']);
      assert.equal(run.code, 3);
      assert.match(run.err, /^NOT_EARNED {2}RECORD_INVALID/);
      assert.equal(bytes(root), before);
    });
  }
});

// --- the player, without the script ----------------------------------------------------------

const players = html => sectionOf(html, 'player').split('<div class="player" tabindex="0">').slice(1);
const stepsOf = player => [...player.matchAll(
  /<li class="step( failed| skipped)?">\s*<div class="chip">\s*<span class="mark \w+">[^<]*<\/span>\s*<strong>([^<]*)<\/strong>/g)]
  .map(([, kind, name]) => ({ name, failed: kind === ' failed', skipped: kind === ' skipped' }));

describe('the player is complete without its script', () => {
  test('every stage of every recorded run is plain markup, in order, with status and duration', async () => {
    const root = await full();
    const html = bytes(root);
    const files = ['proof/executor/attempt-1.json', 'proof/executor/attempt-2.json', 'proof/demo-defective.json',
      'proof/demo-fixed.json', 'proof/released/check-1.json'];
    const found = players(html);
    assert.equal(found.length, files.length);
    files.forEach((file, index) => {
      const { stages } = json(join(root, file));
      const shown = stepsOf(found[index]).filter(step => step.name !== 'release').map(step => step.name);
      assert.deepEqual(shown.slice(0, stages.length), stages.map(stage => stage.stage), file);
      // Each step that ran has its start time and its duration below it.
      assert.equal(found[index].split('; початок').length - 1, stepsOf(found[index]).filter(step => !step.skipped).length, file);
      for (const stage of stages) {
        const [sign, tone, word] = stage.status === 'failed' ? ['✖', 'fail', 'не пройдено'] : ['✔', 'ok', 'пройдено'];
        const chip = new RegExp(`<span class="mark ${tone}">${sign}</span>\\s*<strong>${stage.stage}</strong>\\s*` +
          `<span class="gloss">[^<]*</span>\\s*<span class="${tone}">${word}</span>`);
        assert.match(found[index], chip, `${file} ${stage.stage}`);
        assert.ok(found[index].includes(`<strong>${stage.stage}</strong> (${stage.role}): ${word};`), `${file} ${stage.stage}`);
      }
      assert.ok(found[index].includes('запис, не живий запуск'), file);
    });
    // The release of attempt 2 closes its player.
    assert.equal(stepsOf(found[1]).at(-1).name, 'release');
    // Only the buttons are hidden: nothing else waits for the script.
    assert.deepEqual(tagsOf(html).filter(tag => / hidden[ >]/.test(tag)), found.map(() => '<div class="controls" hidden>'));
    assert.doesNotMatch(tagsOf(html).join(''), /class="[^"]*\b(later|current)\b/);
  });

  test('a refused run marks the failed step, shows the code, links the case and names the steps not run', async () => {
    const root = await full();
    const refused = players(bytes(root))[0];
    assert.deepEqual(stepsOf(refused).filter(step => step.failed).map(step => step.name), ['holdout']);
    assert.match(refused, /зупинка:\s*<a [^>]*>COUNTEREXAMPLE<\/a>/);
    const anchor = /не пройдено: <a href="#(case-\d+)">H04<\/a>/.exec(refused)?.[1];
    assert.ok(anchor);
    assert.match(sectionOf(bytes(root), 'cases'), new RegExp(`<details id="${anchor}" open>\\n<summary>H04 `));

    const early = await copyFactory('ready');
    await series(early, [launchOf(`import 'node:fs';\n${FIXED}`)]);
    await writePage(early);
    const [player] = players(bytes(early));
    assert.deepEqual(stepsOf(player).filter(step => step.failed).map(step => step.name), ['structure']);
  });

  test('a stage that did not run is marked as not run', async () => {
    const root = await full();
    changeJson(attemptFile(root, 1), r => { r.stages = r.stages.slice(0, 4); r.stages[3].status = 'failed'; });
    const [player] = players(await renderPage(root));
    assert.deepEqual(stepsOf(player).filter(step => step.skipped).map(step => step.name), ['public', 'holdout']);
    assert.equal(player.split('<span class="dim">не запускався</span>').length - 1, 2);
  });

  test('a verdict has a sign and a word', async () => {
    const html = bytes(await full());
    assert.match(html, /<span class="mark ok">✔<\/span>\s*<a [^>]*>ACCEPTED</);
    assert.match(html, /<span class="mark fail">✖<\/span>\s*<a [^>]*>REJECTED</);
  });

  // A small stand-in for the elements the script touches. A real browser is not part of the tests.
  function fakePlayer(failedAt, count = 5) {
    const listeners = {};
    const step = index => {
      const classes = new Set(index === failedAt ? ['step', 'failed'] : ['step']);
      const attributes = new Map();
      return {
        classes, attributes,
        classList: { contains: name => classes.has(name), toggle: (name, on) => on ? classes.add(name) : classes.delete(name) },
        setAttribute: (name, value) => attributes.set(name, value),
        removeAttribute: name => attributes.delete(name),
        querySelector: selector => ({ textContent: selector === '.gloss' ? `Етап ${index + 1}` : `stage-${index + 1}` })
      };
    };
    const steps = Array.from({ length: count }, (_, index) => step(index));
    const buttons = ['back', 'play', 'pause', 'next'].map(name => ({ dataset: { do: name }, addEventListener: (_, run) => { listeners[name] = run; } }));
    const controls = { hidden: true, querySelectorAll: () => buttons };
    const status = { textContent: '' };
    const player = {
      querySelectorAll: () => steps,
      querySelector: selector => ({ '.controls': controls, '.step-status': status })[selector],
      addEventListener: (_, run) => { listeners.key = run; }
    };
    let timer = null;
    vm.runInNewContext(SCRIPT, {
      document: { querySelectorAll: () => [player] },
      setInterval: run => { timer = run; return 1; }, clearInterval: () => { timer = null; }
    });
    const current = () => steps.findIndex(item => item.classes.has('current'));
    const tick = () => { if (timer) timer(); };
    const key = (name, target = player) => listeners.key({ key: name, target, preventDefault() {} });
    return { listeners, controls, current, tick, key, running: () => timer !== null, steps, status };
  }

  test('the script: buttons appear, both steps move, play stops at the failed step', () => {
    const it = fakePlayer(2);
    assert.equal(it.controls.hidden, false);
    assert.equal(it.current(), -1);
    it.listeners.next(); it.listeners.next(); it.listeners.back();
    assert.equal(it.current(), 0);
    it.listeners.play();
    for (let i = 0; i < 6; i += 1) it.tick();
    assert.deepEqual([it.current(), it.running()], [2, false]);
    assert.ok(it.steps[3].classes.has('later') && !it.steps[1].classes.has('later'));
    it.key('ArrowRight');
    assert.equal(it.current(), 3);
    it.key('ArrowLeft');
    assert.equal(it.current(), 2);
  });

  test('the script: play runs to the end, pause and space stop it; space on a button is left to the button', () => {
    const it = fakePlayer(-1);
    it.key(' ');
    assert.ok(it.running());
    it.key(' ');
    assert.ok(!it.running());
    it.key(' ', {});
    assert.ok(!it.running());
    it.listeners.play();
    it.listeners.pause();
    assert.ok(!it.running());
    it.listeners.play();
    for (let i = 0; i < 8; i += 1) it.tick();
    assert.deepEqual([it.current(), it.running()], [4, false]);
  });

  test('factory recovery: each player renders an empty live region before the script runs', async () => {
    const found = players(bytes(await full()));
    assert.ok(found.length > 1);
    for (const player of found) {
      assert.equal(player.match(/class="step-status" role="status" aria-live="polite"><\/span>/g)?.length, 1);
      assert.doesNotMatch(player, /aria-current="step"/);
    }
  });

  test('factory recovery: keyboard, buttons and autoplay announce exactly one current step', () => {
    const it = fakePlayer(2, 4);
    const selected = () => it.steps.flatMap((step, index) => step.attributes.get('aria-current') === 'step' ? [index] : []);
    const verify = (index, suffix = '') => {
      assert.deepEqual(selected(), [index]);
      assert.equal(it.status.textContent, `Крок ${index + 1} із 4. Етап ${index + 1}.${suffix}`);
    };
    assert.deepEqual(selected(), []);
    assert.equal(it.status.textContent, '');
    it.key('ArrowRight');
    verify(0);
    it.listeners.next();
    verify(1);
    it.listeners.back();
    verify(0);
    it.listeners.play();
    verify(1);
    it.tick();
    verify(2, ' Не пройдено.');
    assert.equal(it.running(), false);
    it.tick();
    verify(2, ' Не пройдено.');
    it.key('ArrowRight');
    verify(3);
  });
});

// --- the cases and their drawings ------------------------------------------------------------

const caseBlocks = html => [...sectionOf(html, 'cases').matchAll(/<details id="case-\d+"(?: open)?>[\s\S]*?<\/details>/g)].map(found => found[0]);

describe('the schedule of the pack', () => {
  test('every case is drawn or says why not, with its data', async () => {
    const root = await full();
    const blocks = caseBlocks(bytes(root));
    const cases = viewCases();
    assert.equal(blocks.length, holdoutCases().length + publicCases().length);
    cases.forEach((item, index) => {
      const drawn = draw(item.input, item.expected);
      assert.ok(blocks[index].includes('вхід: <code>') && blocks[index].includes('очікувано: <code>'), item.id);
      if (drawn.why) assert.ok(blocks[index].includes(`не намальовано: ${drawn.why}`) && !blocks[index].includes('<svg'), item.id);
      else assert.ok(blocks[index].includes('<svg '), item.id);
    });
    const undrawn = cases.filter(item => draw(item.input, item.expected).why).length;
    assert.ok(undrawn > 0 && undrawn < cases.length, `${undrawn}`);
  });

  test('the bars of every drawable case stand where the times of the case file put them', () => {
    let checked = 0;
    for (const item of viewCases()) {
      const drawn = draw(item.input, item.expected);
      if (drawn.why) continue;
      checked += 1;
      const [request, existing] = item.input;
      const bookings = [request, ...existing];
      // The free time around a request and the part of a booking inside it are not bookings.
      const bars = drawn.shapes.filter(shape => shape.type === 'rect' && !['soft', 'hit'].includes(shape.kind));
      assert.equal(bars.length, bookings.length, item.id);
      // One scale for all: width per millisecond, and the left edge of each start time.
      const length = booking => Date.parse(booking.end) - Date.parse(booking.start);
      const scale = bars.find(bar => bar.kind === 'main').w / length(request);
      const origin = bars.find(bar => bar.kind === 'main').x - Date.parse(request.start) * scale;
      for (const booking of bookings) {
        assert.ok(bars.some(bar => Math.abs(bar.x - (origin + Date.parse(booking.start) * scale)) < 0.5 &&
          Math.abs(bar.w - length(booking) * scale) < 0.5), `${item.id} ${booking.start}`);
      }
    }
    assert.ok(checked > 10, `${checked}`);
  });

  test('H04: the recorded and the expected answer stand side by side; the request covers B-1', async () => {
    const html = bytes(await full());
    const pair = /<div class="pair">([\s\S]*?)<\/div>/.exec(sectionOf(html, 'defect'))[1];
    const figures = pair.split('</figure>').slice(0, 2);
    assert.match(figures[0], /записана відповідь: <bdi>прийнято<\/bdi>/);
    assert.match(figures[1], /очікувана відповідь: <bdi>OVERLAP \(B-1\)<\/bdi>/);
    assert.ok(!figures[0].includes('class="alert"') && figures[1].includes('class="alert"'));
    const item = viewCases().find(found => found.id === 'H04');
    const [request, [first]] = item.input;
    assert.ok(request.start <= first.start && request.end >= first.end, 'the case file says the request covers B-1');
    const bars = draw(item.input, item.expected).shapes.filter(shape => shape.type === 'rect');
    const [booking, wanted] = [bars.find(bar => bar.kind === 'alert'), bars.find(bar => bar.kind === 'main')];
    assert.ok(wanted.x <= booking.x && wanted.x + wanted.w >= booking.x + booking.w);
  });

  test('say() names each kind of answer', () => {
    assert.equal(say({ accepted: true, reason: null, conflictIds: [] }), 'прийнято');
    assert.equal(say({ accepted: false, reason: 'OVERLAP', conflictIds: ['B-1', 'B-2'] }), 'OVERLAP (B-1, B-2)');
    assert.equal(say({ threw: '' }), 'виняток');
    assert.ok(say({ other: 'x'.repeat(500) }).length <= 80);
  });

  const marker = root => join(root, 'view-ran');
  const marking = root => {
    const view = join(root, 'pack', 'view.mjs');
    put(view, `${read(view)}\nimport { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker(root))}, '');\n`);
  };

  test('without a matching control approval the schedule is left out with the reason and no view code runs', async () => {
    const cases = {
      APPROVAL_MISSING: root => rmSync(join(root, 'permits', 'approval.json')),
      APPROVAL_STALE: () => {}
    };
    for (const [reason, fault] of Object.entries(cases)) {
      const root = await attempted();
      marking(root);
      fault(root);
      const run = cli(root, ['page']);
      assert.equal(run.code, 0, run.err);
      assert.ok(!existsSync(marker(root)), reason);
      assert.ok(sectionOf(bytes(root), 'cases').includes(reason), reason);
      assert.doesNotMatch(bytes(root), /<svg/);
      await preview(reason.toLowerCase().replace('_', '-'), root);
    }
  });

  test('control: with a matching approval the same view code does run', async () => {
    const root = await attempted();
    marking(root);
    await approve(root);
    assert.equal(cli(root, ['page']).code, 0);
    assert.ok(existsSync(marker(root)));
    assert.match(bytes(root), /<svg /);
  });

  test('a pack without view.mjs: a complete page with the check ids of every rule', async () => {
    const root = await attempted();
    rmSync(join(root, 'pack', 'view.mjs'));
    await approve(root);
    await writePage(root);
    const html = bytes(root);
    const cases = sectionOf(html, 'cases');
    for (const item of viewCases()) assert.ok(cases.includes(item.id), item.id);
    for (const id of ['decision', 'attempts', 'player', 'drills', 'approvals']) sectionOf(html, id);
    assert.doesNotMatch(html, /<svg/);
    assertPageCounts(root);
    await preview('no-view', root);
  });

  test('a view without draw and say: the cases as data, no drawing', async () => {
    const root = await attempted();
    const view = join(root, 'pack', 'view.mjs');
    replaceOnce(view, 'export function say(', 'function say(');
    replaceOnce(view, 'export function draw(', 'function draw(');
    await approve(root);
    const html = await renderPage(root);
    assert.equal(caseBlocks(html).length, viewCases().length);
    assert.doesNotMatch(html, /<svg/);
    assert.ok(html.includes('вхід: <code>'));
  });

  const good = "export const cases = () => [{ id: 'H04', rule: 'R3', group: 'holdout', source: 'holdout-cases.json', input: 1, expected: 2 }];\n";
  const drawing = shapes => `${good}export const draw = () => ({ width: 10, height: 10, title: 't', shapes: ${shapes} });\n`;
  const rect = more => drawing(`[{ type: 'rect', x: 1, y: 1, w: 1, h: 1, kind: 'plain'${more} }]`);
  const wrong = {
    'cannot be loaded': 'export const cases = (',
    'throws when imported': "throw new Error('<img src=x>');",
    'has no cases()': 'export const other = 1;',
    'cases() throws': "export const cases = () => { throw new Error('<img src=x>'); };",
    'cases() is not a list': 'export const cases = () => ({});',
    'a case source that leaves pack/': good.replace("'holdout-cases.json'", "'../permits/approval.json'"),
    'a case source that is an address': good.replace("'holdout-cases.json'", "'https://example.invalid/x'"),
    'two cases with one id': good.replace('[{', "[{ id: 'H04', rule: 'R', group: 'g', source: 'a', input: 1, expected: 1 }, {"),
    'say() returns no text': `${good}export const say = () => ({});`,
    'say() returns a long text': `${good}export const say = () => '<'.repeat(81);`,
    'draw() throws': `${good}export const draw = () => { throw new Error('x'); };`,
    'draw() returns nothing': `${good}export const draw = () => undefined;`,
    'a width that is markup': drawing('[]').replace('width: 10', "width: '10\"><img'"),
    'a title that is not text': drawing('[]').replace("title: 't'", 'title: 1'),
    'too many shapes': drawing("Array(201).fill({ type: 'line', x1: 1, y1: 1, x2: 1, y2: 1, kind: 'axis' })"),
    'an unknown shape': drawing("[{ type: 'script', x: 1, y: 1, kind: 'plain' }]"),
    'a shape that is null': drawing('[null]'),
    'a shape type named like a property of every object': drawing("[{ type: 'toString', kind: 'plain' }]"),
    'a shape type named constructor': drawing("[{ type: 'constructor', x: 1, y: 1, kind: 'plain' }]"),
    'a shape type named __proto__': drawing("[{ type: '__proto__', x: 1, y: 1, kind: 'plain' }]"),
    'about() without a title': `${good}export const about = () => ({});`,
    'about() with a long headline': `${good}export const about = () => ({ title: 't', defect: { checkId: 'H04', headline: 'x'.repeat(201) } });`,
    'about() with a group label that is not text': `${good}export const about = () => ({ title: 't', groups: { public: 1 } });`,
    'a kind that is markup': rect(", kind: '\"><img'"),
    'a coordinate that is text': rect(", x: '1\" onload=\"x'"),
    'a coordinate that is not finite': rect(', w: Infinity'),
    'a text shape with a long text': drawing("[{ type: 'text', x: 1, y: 1, text: 'x'.repeat(81), kind: 'plain' }]")
  };
  for (const [name, source] of Object.entries(wrong)) {
    test(`a view that ${name}: CONTROL_PACKAGE_INVALID, the old page stays`, async () => {
      const root = await attempted();
      const before = bytes(root);
      put(join(root, 'pack', 'view.mjs'), source);
      await approve(root);
      await assert.rejects(writePage(root), { reason: 'CONTROL_PACKAGE_INVALID' });
      assert.equal(bytes(root), before);
    });
  }

  test('control: the valid form of those views builds', async () => {
    const root = await attempted();
    put(join(root, 'pack', 'view.mjs'), rect(''));
    await approve(root);
    await writePage(root);
    assert.match(bytes(root), /<rect class="plain" x="1" y="1" width="1" height="1"\/>/);
  });
});

// --- the recount ------------------------------------------------------------------------------

const editPage = (root, change) => {
  const before = bytes(root);
  const after = change(before);
  assert.notEqual(after, before, 'the fault changed nothing');
  put(page(root), after);
};
const setTotal = (name, value) => html => html.replace(new RegExp(`(data-rule="total" data-field="${name}"[^>]*>)[^<]*<`), `$1${value}<`);
const factLine = (html, test) => html.split('\n').find(line => line.startsWith('<a class="fact"') && test(line));
const runEntry = (html, number) => {
  const from = html.indexOf(`<li class="run" data-record="proof/executor/attempt-${number}.json">`);
  return html.slice(from, html.indexOf('\n</li>\n', from) + '\n</li>\n'.length);
};
const refusesCount = (root, what) => assert.throws(() => assertPageCounts(root), error => {
  assert.equal(error.reason, 'PAGE_MISMATCH', error.message);
  assert.match(error.detail, what);
  return true;
});

describe('the recount', () => {
  test('passes on the unchanged page', async () => {
    for (const root of [await full(), await attempted()]) assertPageCounts(root);
  });

  const faults = {
    'an attempt listed twice': [h => h.replace(runEntry(h, 2), runEntry(h, 2).repeat(2)), /list of runs: the page shows "3", the records give "2"/],
    'a forgotten refused attempt': [h => h.replace(runEntry(h, 1), ''), /list of runs: the page shows "1", the records give "2"/],
    'one attempt twice in place of the other': [h => h.replace(runEntry(h, 1), runEntry(h, 2)), /attempt-1\.json in the list of runs: the page shows "0"/],
    'an entry without its verdict': [h => {
      const entry = runEntry(h, 1);
      return h.replace(entry, entry.replace(factLine(entry, line => line.includes('data-field="verdict"')), ''));
    }, /attempt-1\.json in the list of runs: no verdict/],
    'a wrong sum': [setTotal('spentUsd', '0.1000'), /total spentUsd: the page shows "0.1000", the records give "0.2000"/],
    'a wrong count': [setTotal('refused', '2'), /total refused: the page shows "2", the records give "1"/],
    'a wrong latest candidate': [setTotal('latestCandidate', '0'.repeat(12)), /total latestCandidate/],
    'a total twice': [h => h.replace(factLine(h, l => l.includes('data-field="accepted"')), found => `${found}\n${found}`), /total accepted: the page shows "2 values"/],
    'a missing total': [h => h.replace(factLine(h, l => l.includes('data-field="notEarned"')), ''), /total notEarned: the page shows "0 values"/],
    'an unknown total': [h => h.replace(factLine(h, l => l.includes('data-field="accepted"')), found => `${found}\n${found.replace('data-field="accepted"', 'data-field="invented"')}`), /total invented: not one/],
    'a broken fact line': [h => h.replace(' data-field="executor.costUsd"', ''), /a number that cannot be read/],
    'a changed field': [h => h.replace(factLine(h, l => l.includes('attempt-1.json → executor.costUsd')), l => l.replace('>0.1000<', '>0.0100<')), /attempt-1\.json executor\.costUsd: the page shows "0.0100"/],
    'a changed duration': [h => h.replace(factLine(h, l => l.startsWith('<a class="fact" data-rule="duration"')), l => l.replace(/>[^<]*</, '>9.999 с<')), /the page shows "9.999 с"/],
    'a number of a record that does not exist': [h => h.replace(factLine(h, l => l.includes('attempt-1.json → executor.costUsd')),
      l => l.replaceAll('attempt-1.json', 'attempt-9.json')), /attempt-9\.json executor\.costUsd: the record does not exist/],
    'a number linked to another record than it names': [h => h.replace(factLine(h, l => l.includes('attempt-1.json → executor.costUsd')),
      l => l.replace('href="proof/executor/attempt-1.json"', 'href="proof/executor/attempt-2.json"')), /a number that cannot be read/],
    'another answer': [h => h.replace(/(data-field="answer"[^>]*>)[^<]*</, '$1✔ Дозволено, чекає release<'), /total answer/]
  };
  for (const [name, [fault, what]] of Object.entries(faults)) {
    test(`${name}: PAGE_MISMATCH`, async () => {
      const root = await attempted();
      editPage(root, fault);
      refusesCount(root, what);
    });
  }

  test('a record that the page does not hold at all is missed', async () => {
    const root = await attempted();
    const record = json(attemptFile(root, 2));
    putJson(attemptFile(root, 3), { ...record, attempt: 3 });
    refusesCount(root, /total attempts: the page shows "2", the records give "3"/);
  });

  test('no page: PAGE_MISSING', async () => {
    const root = await attempted();
    rmSync(page(root));
    assert.throws(() => assertPageCounts(root), { reason: 'PAGE_MISSING' });
    await assert.rejects(assertPageCurrent(root), { reason: 'PAGE_MISSING' });
  });

  test('it imports nothing of the builder, of the price or of any engine file but control.mjs', () => {
    const source = read(join(REAL_ROOT, 'lib', 'page-check.mjs'));
    const imported = [...source.matchAll(/\bfrom\s+'([^']+)'|\bimport\s*\(?\s*'([^']+)'/g)].map(found => found[1] ?? found[2]);
    assert.deepEqual(imported.sort(), ['./control.mjs', 'node:fs', 'node:path']);
    const control = read(join(REAL_ROOT, 'lib', 'control.mjs'));
    assert.doesNotMatch(control, /from '\.\/(page|evidence)/);
  });

  // The builder is wrong and the byte comparison, which renders with the same builder, agrees.
  const wrongBuilders = {
    'forgets the refused attempt in the list of runs': ['for (const record of records.attempts) {\n    const { data } = record;',
      "for (const record of records.attempts.filter(item => item.data.verdict !== 'REJECTED')) {\n    const { data } = record;", /list of runs/],
    'counts an accepted attempt twice': ["String(count('ACCEPTED'))", "String(count('ACCEPTED') * 2)", /total accepted/],
    'sums the money wrongly': [': totalUsd.toFixed(4)', ': (totalUsd / 2).toFixed(4)', /total spentUsd/]
  };
  for (const [name, [find, replace, what]] of Object.entries(wrongBuilders)) {
    test(`a builder that ${name} passes the byte comparison and fails the recount`, async () => {
      const root = await attempted();
      replaceOnce(join(root, 'lib', 'page.mjs'), find, replace);
      const builder = await engineModule(root, 'page.mjs');
      await builder.writePage(root);
      await builder.assertPageCurrent(root);
      refusesCount(root, what);
    });
  }
});

// --- allow -----------------------------------------------------------------------------------

const HINT = '  this call permitted nothing; run: page, read the page, then repeat allow\n';

async function refusedByPage(root, reason, detail) {
  const before = existsSync(page(root)) ? bytes(root) : null;
  for (const attempt of ['first', 'second']) {
    const run = cli(root, ['allow', digestOfSecond(root), '--by', 'Owner', ...WAIVE]);
    assert.equal(run.code, 3, `${attempt}: ${run.out}${run.err}`);
    assert.match(run.err, new RegExp(`^NOT_EARNED {2}${reason} {2}`), attempt);
    assert.match(run.err, detail, attempt);
    assert.ok(run.err.endsWith(HINT), run.err);
    assert.ok(!existsSync(permitFile(root)), attempt);
    assert.equal(existsSync(page(root)) ? bytes(root) : null, before, `${attempt}: the page changed`);
  }
}

async function thenAllowed(root) {
  assert.equal(cli(root, ['page']).code, 0);
  const run = cli(root, ['allow', digestOfSecond(root), '--by', 'Owner', ...WAIVE]);
  assert.equal(run.code, 0, run.err);
  assert.equal(json(permitFile(root)).candidateDigest, digestOfSecond(root));
}

describe('allow refuses until the page shows what the records give', () => {
  test('without a page: PAGE_MISSING, twice, and the page stays absent', async () => {
    const root = await attempted();
    rmSync(page(root));
    await refusedByPage(root, 'PAGE_MISSING', /summary\.html/);
    await thenAllowed(root);
  });

  test('one number changed by hand: PAGE_MISMATCH names the number and its record', async () => {
    const root = await attempted();
    editPage(root, h => h.replace(factLine(h, l => l.includes('attempt-1.json → executor.costUsd')), l => l.replace('>0.1000<', '>0.0100<')));
    await refusedByPage(root, 'PAGE_MISMATCH', /proof\/executor\/attempt-1\.json executor\.costUsd: the page shows "0\.0100", the records give "0\.1000"/);
    await thenAllowed(root);
  });

  test('a record changed while the page stays: the section and the record are named', async () => {
    const root = await attempted();
    changeJson(attemptFile(root, 1), r => { r.executor.claim = 'another claim'; });
    await refusedByPage(root, 'PAGE_MISMATCH', /section player, after proof\/executor\/attempt-1\.json/);
    await thenAllowed(root);
  });

  test('control: without the byte comparison a changed text of a record is allowed', async () => {
    const root = await attempted();
    replaceOnce(join(root, 'lib', 'release.mjs'), 'await assertPageCurrent(root);', '');
    await writeApproval(root, { by: 'test', kind: 'factory' });
    assert.equal(cli(root, ['page']).code, 0);
    changeJson(attemptFile(root, 1), r => { r.executor.claim = 'another claim'; });
    assert.equal(cli(root, ['allow', digestOfSecond(root), '--by', 'Owner', ...WAIVE]).code, 0);
  });

  test('a builder that counts an attempt twice is caught by the recount; without the call the page is allowed', async () => {
    const root = await attempted();
    replaceOnce(join(root, 'lib', 'page.mjs'), "String(count('REJECTED'))", "String(count('REJECTED') * 2)");
    await writeApproval(root, { by: 'test', kind: 'factory' });
    assert.equal(cli(root, ['page']).code, 0);
    await refusedByPage(root, 'PAGE_MISMATCH', /total refused: the page shows "2", the records give "1"/);
    // `page` with the wrong builder does not help.
    assert.equal(cli(root, ['page']).code, 0);
    await refusedByPage(root, 'PAGE_MISMATCH', /total refused/);
    replaceOnce(join(root, 'lib', 'release.mjs'), 'assertPageCounts(root, reviewerNow(control));', '');
    await writeApproval(root, { by: 'test', kind: 'factory' });
    assert.equal(cli(root, ['page']).code, 0);
    assert.equal(cli(root, ['allow', digestOfSecond(root), '--by', 'Owner', ...WAIVE]).code, 0);
    assert.ok(existsSync(permitFile(root)));
  });

  const approvals = {
    CONFIG_REVIEW_MISSING: root => rmSync(join(root, 'permits', 'factory-approval.json')),
    CONFIG_REVIEW_STALE: root => put(join(root, 'lib', 'page.mjs'), `${read(join(root, 'lib', 'page.mjs'))}\n`)
  };
  for (const [reason, fault] of Object.entries(approvals)) {
    test(`without a current factory approval: ${reason}, even with a matching page`, async () => {
      const root = await attempted();
      fault(root);
      await writePage(root);
      await assert.rejects(allowRelease(root, { candidateDigest: digestOfSecond(root), by: 'Owner', waived: WAIVED }), { reason });
      assert.ok(!existsSync(permitFile(root)));
    });
  }

  test('control: without that gate the engine would permit on an unapproved page builder', async () => {
    const root = await attempted();
    replaceOnce(join(root, 'lib', 'gates.mjs'), 'allow: [factoryApproved]', 'allow: []');
    rmSync(join(root, 'permits', 'factory-approval.json'));
    assert.equal(cli(root, ['page']).code, 0);
    assert.equal(cli(root, ['allow', digestOfSecond(root), '--by', 'Owner', ...WAIVE]).code, 0);
  });

});

// --- rebuild after a write -------------------------------------------------------------------

const BROKEN_VIEW = "export const cases = () => { throw new Error('x'); };\n";

describe('each command that writes a committed record builds the page last', () => {
  // The page is removed first; after the command it must exist and be what the records give.
  async function rebuilds(root, args, code) {
    rmSync(page(root), { force: true });
    const run = cli(root, args);
    assert.equal(run.code, code, run.out + run.err);
    assert.ok(existsSync(page(root)), `${args.join(' ')} left no page`);
    await assertPageCurrent(root);
  }

  test('approve, approve --factory, qualify, allow, release', async () => {
    const root = await attemptedOnHost();
    await rebuilds(root, ['approve', '--by', 'Owner'], 0);
    await rebuilds(root, ['approve', '--factory', '--by', 'Owner'], 0);
    await rebuilds(root, ['qualify'], 0);
    // `allow` needs the page it checks, and leaves one that shows the new permission.
    assert.equal(cli(root, ['page']).code, 0);
    const allowed = cli(root, ['allow', digestOfSecond(root), '--by', 'Owner', ...WAIVE]);
    assert.equal(allowed.code, 0, allowed.err);
    await assertPageCurrent(root);
    assert.deepEqual(answerOf(bytes(root)), ['yes', '✔', 'Дозволено, чекає release']);
    await rebuilds(root, ['release', join(root, 'proof', 'executor', 'attempt-2.json')], 0);
    assert.deepEqual(answerOf(bytes(root)), ['yes', '✔', 'Уже випущено, чинні правила виконує']);
  });

  test('evidence', async () => {
    const root = await attempted();
    await publishAsWithDocker(root);
    await rebuilds(root, ['evidence'], 0);
    assert.ok(bytes(root).includes('data-records="proof/drills.json"'));
  });

  test('control: commands that write no committed record build no page', async () => {
    const root = await attempted();
    rmSync(page(root));
    for (const args of [['check', join(root, 'proof', 'executor', 'attempt-2')], ['demo'], ['price'], ['nonsense'], ['allow']]) {
      cli(root, args);
      assert.ok(!existsSync(page(root)), args.join(' '));
    }
  });

  test('control: with an empty list no command builds the page', async () => {
    const root = await attempted();
    replaceOnce(join(root, 'factory.mjs'), "const WRITES = ['approve', 'qualify', 'evidence', 'allow', 'release'];", 'const WRITES = [];');
    rmSync(page(root));
    assert.equal(cli(root, ['approve', '--by', 'Owner']).code, 0);
    assert.ok(!existsSync(page(root)));
  });

  test('a failed rebuild keeps the record and the exit code and says so', async () => {
    const root = await attempted();
    put(join(root, 'pack', 'view.mjs'), BROKEN_VIEW);
    const notRebuilt = 'PAGE NOT REBUILT  CONTROL_PACKAGE_INVALID  records already written are not affected; run: page\n';
    const before = bytes(root);
    for (const args of [['approve', '--by', 'Owner'], ['approve', '--factory', '--by', 'Owner'], ['qualify']]) {
      const run = cli(root, args);
      assert.equal(run.code, 0, run.err);
      assert.equal(run.err, notRebuilt, args.join(' '));
    }
    assert.equal(json(join(root, 'permits', 'approval.json')).controlDigest, controlDigest(root));
    assert.equal(bytes(root), before);
    // A failed qualification stays exit 1, a refusal stays exit 3.
    replaceOnce(join(root, 'pack', 'versions.json'), JSON.stringify(failedBy('wrong-order')).replaceAll(',', ', '), '["H04"]');
    assert.equal(cli(root, ['approve', '--by', 'Owner']).code, 0);
    const failed = cli(root, ['qualify']);
    assert.deepEqual([failed.code, failed.err], [1, notRebuilt]);
    put(join(root, 'STOP'), '');
    const stopped = cli(root, ['allow', digestOfSecond(root), '--by', 'Owner', ...WAIVE]);
    assert.equal(stopped.code, 3);
    // A refused `allow` wrote nothing, so it rebuilds nothing and says nothing about the page.
    assert.match(stopped.err, /^NOT_EARNED {2}STOPPED {2}.*\n$/);
  });
});

// --- the ledger of the released code ----------------------------------------------------------

const checkFile = (root, number) => join(root, 'proof', 'released', `check-${number}.json`);
const released = world('released', async () => {
  const root = await attempted();
  await allowPaged(root, { candidateDigest: digestOfSecond(root), by: APPROVER });
  await releaseHost(root, join(root, 'proof', 'executor', 'attempt-2.json'));
  await writePage(root);
  return root;
});
const checks = root => existsSync(join(root, 'proof', 'released')) ? readdirSync(join(root, 'proof', 'released')).sort() : [];

describe('the released code checked under the current rules', () => {
  test('nothing before the first release', async () => {
    const root = await attempted();
    assert.equal(await checkReleasedHost(root), null);
    assert.deepEqual(checks(root), []);
  });

  test('one record per candidate and control digest, never counted as a paid attempt', async () => {
    const root = await released();
    const before = [price(root), readAttempts(root).length];
    const { written, ...first } = await checkReleasedHost(root);
    assert.equal(written, true);
    assert.equal((await checkReleasedHost(root)).written, undefined);
    assert.deepEqual([first.check, first.verdict, first.state, first.candidateDir],
      [1, 'ACCEPTED', 'FINISHED', 'proof/executor/attempt-2']);
    assert.equal(first.candidateDigest, digestOfSecond(root));
    assert.equal(first.controlDigest, controlDigest(root));
    assert.equal((await checkReleasedHost(root)).runId, first.runId);
    assert.deepEqual(checks(root), ['check-1.json']);

    put(join(root, 'pack', 'holdout-cases.json'), `${read(join(root, 'pack', 'holdout-cases.json'))}\n`);
    await renew(root);
    const second = await checkReleasedHost(root);
    assert.deepEqual([second.check, second.controlDigest], [2, controlDigest(root)]);
    assert.deepEqual(checks(root), ['check-1.json', 'check-2.json']);
    assert.deepEqual([price(root), readAttempts(root).length], before);
    await writePage(root);
    assert.equal(totalsOf(bytes(root)).attempts, '2');
    assertPageCounts(root);
  });

  test('the first screen shows the check as current, or the release as under earlier rules', async () => {
    const root = await released();
    await checkReleasedHost(root);
    await writePage(root);
    const current = sectionOf(bytes(root), 'decision');
    const releasedPart = html => html.slice(html.indexOf('<h2>Випущена версія</h2>'), html.indexOf('<h2>Спроби й гроші</h2>'));
    assert.match(releasedPart(current), /чинні правила: <span class="mark ok">✔<\/span>\s*<a [^>]*data-records="proof\/released\/check-1\.json"/);
    const lastCheck = /востаннє перевірено, ізоляція:\s*<a [^>]*data-records="proof\/released\/check-1\.json"[^>]*>[^<]*<\/a>\s*(\(за попередніми правилами\))?<\/p>/;
    assert.equal(lastCheck.exec(releasedPart(current))[1], undefined);

    put(join(root, 'pack', 'holdout-cases.json'), `${read(join(root, 'pack', 'holdout-cases.json'))}\n`);
    await renew(root);
    await writePage(root);
    const stale = releasedPart(bytes(root));
    assert.ok(stale.includes('за попередніми правилами (перевірка під час релізу)') && stale.includes('за чинними правилами ще не перевірено'));
    // The check of the earlier rules says only in which isolation the code was checked last, and is marked.
    assert.equal(lastCheck.exec(stale)[1], '(за попередніми правилами)');
    assert.ok(!stale.replace(/<details class="from">[\s\S]*?<\/details>/g, '').replace(lastCheck, '').includes('check-1.json'));
    assert.equal(answerOf(bytes(root))[0], 'wait');
    await preview('released-earlier-rules', root);

    await checkReleasedHost(root);
    await writePage(root);
    assert.match(releasedPart(bytes(root)), /check-2\.json/);
    assert.deepEqual(answerOf(bytes(root)), ['yes', '✔', 'Уже випущено, чинні правила виконує']);
  });

  test('released/ that differs from its record: RECORD_INVALID, no record', async () => {
    const root = await released();
    put(join(root, 'released', 'booking.mjs'), DEFECTIVE);
    await assert.rejects(checkReleasedHost(root), { reason: 'RECORD_INVALID' });
    assert.deepEqual(checks(root), []);
  });

  test('a check that earns no verdict is returned and leaves no record; evidence then exits 1', async () => {
    const root = await copyFactory('bare');
    changeJson(join(root, 'pack', 'policy.json'), p => { p.checkTimeoutMs = 1500; });
    // A container hides the folder the candidate below looks for.
    await hostPolicy(root);
    // Right everywhere except where the released copy is checked.
    const slow = FIXED.replace('const wanted = toBooking(request);',
      "if (new Error().stack.includes(['', 'runs', 'released', ''].join('/'))) for (;;) {}\n  const wanted = toBooking(request);");
    const { report, reportPath } = await check(root, slow);
    await allowPaged(root, { candidateDigest: report.candidateDigest, by: 'Owner' });
    await releaseHost(root, reportPath);
    const found = await checkReleasedHost(root);
    assert.deepEqual([found.verdict, found.reason], ['NOT_EARNED', 'TIMEOUT']);
    assert.deepEqual(checks(root), []);
    await publishAsWithDocker(root);
    const run = cli(root, ['evidence']);
    assert.equal(run.code, 1, run.out + run.err);
    assert.match(run.out, /# released code under the current rules\nNOT_EARNED\s+TIMEOUT/);
    assert.deepEqual(checks(root), []);
  });

  test('a refusal under new rules is a recorded fact: evidence exits 0', async () => {
    const root = await released();
    // The released record now names code that the current cases refuse.
    // No attempt kept these bytes, so the check names no candidate folder.
    const other = `${DEFECTIVE}\n`;
    put(join(root, 'released', 'booking.mjs'), other);
    changeJson(join(root, 'released', 'release-1.json'), r => { r.candidateDigest = treeDigest(new Map([['booking.mjs', Buffer.from(other)]])); });
    // A pack without a container, so that every line runs here and `evidence` writes, not keeps.
    await hostPolicy(root);
    const run = cli(root, ['evidence']);
    assert.equal(run.code, 0, run.out + run.err);
    const record = json(checkFile(root, 1));
    assert.deepEqual([record.verdict, record.reason, record.candidateDir], ['REJECTED', 'COUNTEREXAMPLE', null]);
    // Only a record this run made is listed as written; the second run makes none.
    assert.match(run.out, /^written: .*proof\/released\/check-1\.json/m);
    const again = cli(root, ['evidence']);
    assert.equal(again.code, 0, again.err);
    assert.match(again.out, /^written: /m);
    assert.doesNotMatch(again.out, /^written: .*check-/m);
    await assertPageCurrent(root);
    assertPageCounts(root);
  });

  test('evidence writes no record when the run is not as expected', async () => {
    const root = await released();
    changeJson(join(root, 'pack', 'versions.json'), list => {
      list.versions.find(version => version.name === 'defective').expect.failedChecks = ['H03'];
    });
    // Without a container and with published results, only the demo stands between here and a record.
    await hostPolicy(root);
    await publishAsWithDocker(root);
    const run = cli(root, ['evidence']);
    assert.equal(run.code, 1);
    assert.match(run.out, /NOT PUBLISHED/);
    assert.deepEqual(checks(root), []);
  });
});

// --- the candidate process --------------------------------------------------------------------

describe('a candidate cannot open node:sqlite', () => {
  function attempt(runner, folder) {
    const database = join(folder, 'made.db');
    const candidate = join(folder, 'candidate.mjs');
    put(candidate, `export function probe() {
  const sqlite = globalThis.process.getBuiltinModule('node:sqlite');
  if (!sqlite) return 'absent';
  const db = new sqlite.DatabaseSync(${JSON.stringify(database)});
  db.exec('create table made (a)');
  db.close();
  return 'opened';
}
`);
    const run = runner({ candidatePath: candidate, entry: 'probe', inputs: [[]], timeoutMs: 5000, isolation: 'node-permission' });
    return { run, made: existsSync(database) };
  }

  test('the module is absent and no file appears', () => {
    const { run, made } = attempt(runInputs, tempDir());
    assert.deepEqual(run.results, [{ value: 'absent' }]);
    assert.equal(made, false);
  });

  test('control: without the flag the same candidate writes a file under the permission model', async () => {
    const root = await copyFactory('bare');
    replaceOnce(join(root, 'lib', 'json-cases.mjs'), "'--no-experimental-sqlite', ", '');
    const weakened = await engineModule(root, 'json-cases.mjs');
    const { run, made } = attempt(weakened.runInputs, tempDir());
    assert.deepEqual(run.results, [{ value: 'opened' }]);
    assert.equal(made, true);
  });
});

// --- allow after a refusal --------------------------------------------------------------------

// A page that shows something else than the records give now.
const staleAfter = root => changeJson(attemptFile(root, 1), r => { r.executor.claim = 'said later'; });
const allowArgs = (root, by = 'Owner') => ['allow', digestOfSecond(root), '--by', by, ...WAIVE];

// Each refusal: how to cause it, with what name, and how to take the cause away again.
const appended = file => root => {
  const before = read(join(root, file));
  put(join(root, file), `${before}\n`);
  return () => put(join(root, file), before);
};
const REFUSALS = {
  STOPPED: { fault: root => { put(join(root, 'STOP'), ''); return () => rmSync(join(root, 'STOP')); } },
  PERMISSION_INVALID: { by: '' },
  APPROVAL_STALE: { fault: appended('pack/holdout-cases.json') },
  CONFIG_REVIEW_STALE: { fault: appended('lib/page.mjs') },
  RECORD_INVALID: { fault: root => {
    const file = attemptFile(root, 1);
    const before = read(file);
    put(file, '{');
    return () => put(file, before);
  } }
};

describe('allow never rebuilds the page after a refusal', () => {
  for (const [reason, { fault, by }] of Object.entries(REFUSALS)) {
    for (const present of [true, false]) {
      test(`${reason}, the page ${present ? 'stale' : 'absent'}: untouched, and the next valid allow still refuses`, async () => {
        const root = await attempted();
        if (present) staleAfter(root);
        else rmSync(page(root));
        const before = present ? [bytes(root), statSync(page(root)).ino] : null;
        const undo = fault?.(root);
        const run = cli(root, allowArgs(root, by));
        assert.equal(run.code, 3, run.out + run.err);
        // A missing page is found before any record is read.
        const expected = !present && reason === 'RECORD_INVALID' ? 'PAGE_MISSING' : reason;
        assert.match(run.err, new RegExp(`^NOT_EARNED {2}${expected} {2}`));
        assert.equal(run.err.split('\n').length, expected === 'PAGE_MISSING' ? 3 : 2, run.err);
        assert.ok(!existsSync(permitFile(root)));
        assert.deepEqual(existsSync(page(root)) ? [bytes(root), statSync(page(root)).ino] : null, before);
        undo?.();
        const next = cli(root, allowArgs(root));
        assert.equal(next.code, 3, next.out);
        assert.match(next.err, present ? /^NOT_EARNED {2}PAGE_MISMATCH/ : /^NOT_EARNED {2}PAGE_MISSING/);
        assert.ok(!existsSync(permitFile(root)));
      });
    }
  }

  test('NOT_ACCEPTED with a current page does not write the page again', async () => {
    const root = await attempted();
    const before = statSync(page(root)).ino;
    const run = cli(root, ['allow', json(attemptFile(root, 1)).candidateDigest, '--by', 'Owner', ...WAIVE]);
    assert.match(run.err, /^NOT_EARNED {2}NOT_ACCEPTED/);
    assert.equal(statSync(page(root)).ino, before);
  });

  test('control: with a rebuild after a refused allow, the stale page is permitted by the next call', async () => {
    const root = await attempted();
    replaceOnce(join(root, 'factory.mjs'), '!usage && !refused && ', '!usage && ');
    await writeApproval(root, { by: 'test', kind: 'factory' });
    assert.equal(cli(root, ['page']).code, 0);
    staleAfter(root);
    put(join(root, 'STOP'), '');
    assert.equal(cli(root, allowArgs(root)).code, 3);
    rmSync(join(root, 'STOP'));
    assert.equal(cli(root, allowArgs(root)).code, 0);
  });
});

// --- allow of a refused or unshown digest -----------------------------------------------------

const UNSHOWN = '  note     the page shows no verdict of this candidate under the current rules\n';
const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const EARLIER = '0'.repeat(64);
const LATE = '2099-01-01T00:00:00.000Z';
const demoFile = (root, name) => join(root, 'proof', `demo-${name}.json`);
const permitFor = async (root, candidateDigest) => {
  await writePage(root);
  return allowRelease(root, { candidateDigest, by: 'Owner', waived: WAIVED });
};
const refusedDigest = async (root, digest) => {
  await assert.rejects(permitFor(root, digest), { reason: 'NOT_ACCEPTED' });
  assert.ok(!existsSync(permitFile(root)) || json(permitFile(root)).candidateDigest !== digest);
};
const asRefused = record => Object.assign(record, { verdict: 'REJECTED', reason: 'COUNTEREXAMPLE' });

describe('allow refuses a digest that the newest record under the current rules refuses', () => {
  test('an attempt', async () => {
    const root = await attempted();
    await refusedDigest(root, json(attemptFile(root, 1)).candidateDigest);
  });

  test('a check of the released code', async () => {
    const root = await full();
    changeJson(join(root, 'proof', 'released', 'check-1.json'), r => { asRefused(r).candidateDigest = B; });
    await refusedDigest(root, B);
  });

  test('a demo version', async () => {
    const root = await full();
    changeJson(demoFile(root, 'defective'), r => { r.candidateDigest = A; });
    await refusedDigest(root, A);
  });

  // Any refusal of these bytes under the current rules decides, however old it is.
  test('a refusal decides, also beside a newer acceptance', async () => {
    for (const finishedAt of [LATE, '2000-01-01T00:00:00.000Z']) {
      const root = await full();
      changeJson(demoFile(root, 'defective'), r => { r.candidateDigest = A; r.finishedAt = finishedAt; });
      changeJson(demoFile(root, 'fixed'), r => { r.candidateDigest = A; });
      await refusedDigest(root, A);
    }
  });

  test('a refusal under earlier rules does not decide: allowed, with the note', async () => {
    const root = await full();
    changeJson(demoFile(root, 'defective'), r => { r.candidateDigest = A; r.controlDigest = EARLIER; });
    assert.equal((await permitFor(root, A)).unshown, true);
  });

  test('NOT_EARNED is not a refusal', async () => {
    const root = await attempted();
    changeJson(attemptFile(root, 1), r => { r.verdict = 'NOT_EARNED'; r.reason = 'COST_UNKNOWN'; });
    const permission = await permitFor(root, json(attemptFile(root, 1)).candidateDigest);
    assert.equal(permission.unshown, undefined);
    assert.ok(existsSync(permitFile(root)));
  });

  test('a digest the page does not show is allowed with the note; the page candidate without it', async () => {
    const root = await attempted();
    const unshown = cli(root, ['allow', A, '--by', 'Owner', ...WAIVE]);
    assert.equal(unshown.code, 0, unshown.err);
    assert.ok(unshown.out.endsWith(UNSHOWN), unshown.out);
    const shown = cli(root, allowArgs(root));
    assert.equal(shown.code, 0, shown.err);
    assert.ok(!shown.out.includes('note'), shown.out);
    assert.ok(!('unshown' in json(permitFile(root))));
  });

  test('control: without that refusal the refused digest is allowed', async () => {
    const root = await attempted();
    replaceOnce(join(root, 'lib', 'release.mjs'),
      'const { newest: known, refused } = verdictsOf(root, control.controlDigest, candidateDigest);\n  if (refused) throw',
      'const { newest: known, refused } = verdictsOf(root, control.controlDigest, candidateDigest);\n  if (false) throw');
    await writeApproval(root, { by: 'test', kind: 'factory' });
    assert.equal(cli(root, ['page']).code, 0);
    assert.equal(cli(root, ['allow', json(attemptFile(root, 1)).candidateDigest, '--by', 'Owner', ...WAIVE]).code, 0);
  });
});

// --- the answer of the first screen, recounted ------------------------------------------------

const refusedOnly = world('refused-only', async () => {
  const root = await copyFactory('ready');
  await series(root, [launchOf(DEFECTIVE), launchOf(null)]);
  await writePage(root);
  return root;
});

// The page is built by a changed builder of the copy, which agrees with itself byte by byte.
async function wrongBuilder(root, find, replace) {
  replaceOnce(join(root, 'lib', 'page.mjs'), find, replace);
  // Without a new factory approval the changed engine would only answer "not approved".
  await approve(root, 'factory');
  const builder = await engineModule(root, 'page.mjs');
  await builder.writePage(root);
  await builder.assertPageCurrent(root);
  return builder;
}

const laterRefusedCheck = root => changeJson(join(root, 'proof', 'released', 'check-1.json'), r => { asRefused(r).finishedAt = LATE; });

describe('the recount computes the answer of the first screen itself', () => {
  test('the correct builder says refused', async () => {
    const root = await refusedOnly();
    assert.deepEqual(answerOf(bytes(root)), ['no', '✖', 'Ні: кандидата не прийнято за чинними правилами']);
    assertPageCounts(root);
  });

  test('a decision without the refused branch passes the byte comparison and fails the recount', async () => {
    const root = await refusedOnly();
    await wrongBuilder(root, "else if (current.data.verdict !== 'ACCEPTED') state = 'refused';", '');
    assert.notEqual(answerOf(bytes(root))[0], 'no');
    refusesCount(root, /total answer: the page shows "… Потрібне рев’ю[^"]*", the records give "✖ Ні: кандидата не прийнято/);
    await writeApproval(root, { by: 'test', kind: 'factory' });
    assert.equal(cli(root, ['page']).code, 0);
    const run = cli(root, ['allow', json(attemptFile(root, 1)).candidateDigest, '--by', 'Owner', ...WAIVE]);
    assert.match(run.err, /^NOT_EARNED {2}PAGE_MISMATCH {2}total answer/);
  });

  test('a newer refused check of the released code that the builder forgets is caught', async () => {
    const root = await full();
    laterRefusedCheck(root);
    await writePage(root);
    assert.equal(answerOf(bytes(root))[0], 'no');
    assertPageCounts(root);
    await wrongBuilder(root, '[candidate, ...checks]', '[candidate]');
    assert.equal(answerOf(bytes(root))[0], 'yes');
    refusesCount(root, /total answer/);
  });

  test('a number linked to another record than it names is caught, though the builder agrees', async () => {
    const root = await attempted();
    await wrongBuilder(root, "return anchor('field', field, record.file, record.file,", "return anchor('field', field, record.file, 'pack/policy.json',");
    refusesCount(root, /a number that cannot be read/);
  });

  test('the first differing number is named when it is the differing line itself', async () => {
    const root = await attempted();
    editPage(root, h => h.replace('title="proof/executor/attempt-1.json → executor.costUsd"', 'title="x"'));
    assertPageCounts(root);
    await assert.rejects(assertPageCurrent(root), error => {
      assert.match(error.detail, /after proof\/executor\/attempt-1\.json executor\.costUsd$/);
      return true;
    });
  });
});

// The records of the attempts, as if they had been judged under the control package of now.
async function approveForTheSameRuns(root) {
  await approve(root);
  for (const attempt of [1, 2]) changeJson(attemptFile(root, attempt), r => { r.controlDigest = controlDigest(root); });
}

// A view whose case of interest is H04, with fillers up to the counts of the records: a run whose
// counts differ from the list of cases gets no column, so nothing would be drawn of it.
function casesLike(input, expected) {
  const one = (id, group) => `{ id: '${id}', rule: 'R3', group: '${group}', source: '${group}-cases.json', input: ${input}, expected: ${expected} }`;
  const list = [one('H04', 'holdout'), ...Array.from({ length: holdoutCases().length - 1 }, (_, i) => one(`X${i}`, 'holdout')),
    ...publicCases().map((item, i) => one(`Y${i}`, 'public'))];
  return `export const cases = () => [${list.join(', ')}];`;
}

// --- odd recorded answers ---------------------------------------------------------------------

const EXPECTED_H04 = 'OVERLAP (B-1)';
const ODD = {
  'many emoji': { accepted: false, reason: '😀'.repeat(45), conflictIds: [] },
  'an id that is an object with its own toString': { accepted: false, reason: 'OVERLAP', conflictIds: [{ toString: 1 }] },
  'ids that are not strings': { accepted: false, reason: 'OVERLAP', conflictIds: [1, null, ['B-1']] },
  'accepted with a conflict id': { accepted: true, reason: null, conflictIds: ['B-1'] },
  'the expected answer with an extra key': { accepted: false, reason: 'OVERLAP', conflictIds: ['B-1'], note: 'x' },
  'one id that reads like two': { accepted: false, reason: 'OVERLAP', conflictIds: ['B-1), (B-2'] },
  'a very long reason': { accepted: false, reason: 'X'.repeat(5000), conflictIds: [] },
  'right-to-left letters': { accepted: false, reason: 'שלום עולם مرحبا', conflictIds: ['א'] },
  'characters outside the basic plane only': '𝕏'.repeat(100),
  'a number': 7,
  nothing: null,
  'markup': { accepted: false, reason: PAYLOAD, conflictIds: [PAYLOAD] }
};
const caseBlock = (html, id) => caseBlocks(html).find(found => found.includes(`<summary>${id} <span`));
const answerOdd = (root, actual) => changeJson(attemptFile(root, 1), r => { r.counterexample.actual = actual; });
const captionsOf = html => {
  const block = caseBlock(html, 'H04');
  return [/записана відповідь: <bdi>([\s\S]*?)<\/bdi>/.exec(block)[1], /інша відповідь \(записана\): <bdi>([\s\S]*?)<\/bdi>/.exec(block)[1]]
    .map(decoded);
};

describe('an odd recorded answer still gives a page, and never reads like the expected one', () => {
  for (const [name, actual] of Object.entries(ODD)) {
    test(name, async () => {
      const root = await attempted();
      answerOdd(root, actual);
      await writePage(root);
      const html = bytes(root);
      assertSelfContained(html);
      assertPageCounts(root);
      assert.ok(html.isWellFormed());
      for (const shown of captionsOf(html)) {
        assert.notEqual(shown, EXPECTED_H04);
        assert.notEqual(shown, 'прийнято');
      }
      const said = say(actual);
      assert.ok(said.length <= 80 && said.isWellFormed(), said);
      assert.notEqual(said, EXPECTED_H04);
      // The release path stays open.
      await allowRelease(root, { candidateDigest: digestOfSecond(root), by: 'Owner', waived: WAIVED });
    });
  }

  test('through the real pipeline: a refused attempt with such an answer, then an accepted one is allowed', async () => {
    const root = await copyFactory('ready');
    const odd = "export function decideBooking() { return { accepted: false, reason: '😀'.repeat(45), conflictIds: [{ toString: 1 }] }; }\n";
    await series(root, [launchOf(odd), launchOf(FIXED)]);
    assert.equal(json(attemptFile(root, 1)).verdict, 'REJECTED');
    await writePage(root);
    await allowRelease(root, { candidateDigest: digestOfSecond(root), by: 'Owner', waived: WAIVED });
  });

  // A view that cannot describe one recorded answer.
  const touchy = `${casesLike('1', "'e'")}
export const say = answer => { if (answer !== 'e') throw new Error('odd'); return 'e'; };
export const draw = (input, answer) => { if (answer !== 'e') throw new Error('odd'); return { why: 'no drawing' }; };
`;

  test('a view that throws on a recorded answer: the answer is shown as data, the drawing says so', async () => {
    const root = await attempted();
    put(join(root, 'pack', 'view.mjs'), touchy);
    await approveForTheSameRuns(root);
    await writePage(root);
    const block = caseBlock(bytes(root), 'H04');
    assert.ok(block.includes('не намальовано: відповідь не вдалося показати'));
    assert.ok(block.includes('записана відповідь: <bdi>{&quot;accepted&quot;:true'));
  });

  test('control: without the two fall-backs the same view stops the build', async () => {
    const root = await attempted();
    put(join(root, 'pack', 'view.mjs'), touchy);
    await approveForTheSameRuns(root);
    replaceOnce(join(root, 'lib', 'page.mjs'), 'try { said = sayOf(view, answer); } catch { said = rawAnswer(answer); }', 'said = sayOf(view, answer);');
    replaceOnce(join(root, 'lib', 'page.mjs'), "try { return drawing(view, item, answer, caption); } catch { return notDrawn(caption, 'відповідь не вдалося показати'); }",
      'return drawing(view, item, answer, caption);');
    await assert.rejects((await engineModule(root, 'page.mjs')).renderPage(root), { reason: 'CONTROL_PACKAGE_INVALID' });
  });

  const oneWord = `${casesLike('1', "'e'")}
export const say = () => 'однаково';
export const draw = () => ({ why: 'no drawing' });
`;

  test('two different answers with the same short text are marked as different; control without the mark', async () => {
    const root = await attempted();
    put(join(root, 'pack', 'view.mjs'), oneWord);
    await approveForTheSameRuns(root);
    const marked = caseBlock(await renderPage(root), 'H04');
    assert.ok(marked.includes('(відрізняється від очікуваної)'));
    replaceOnce(join(root, 'lib', 'page.mjs'), 'return said === sayOf(view, item.expected) ?', 'return false ?');
    const plain = caseBlock(await (await engineModule(root, 'page.mjs')).renderPage(root), 'H04');
    assert.ok(plain.includes('записана відповідь: <bdi>однаково</bdi>') && !plain.includes('відрізняється'));
  });
});

// --- names that every object inherits ---------------------------------------------------------

const inheritedNames = async (root, name) => {
  changeJson(attemptFile(root, 2), r => { r.stages[0].stage = name; r.groups[0].name = name; r.stages[4].stage = name === 'constructor' ? 'toString' : 'constructor'; });
  changeJson(join(root, 'proof', 'drills.json'), r => { r.drills[0].status = name; });
};

describe('inherited names are plain words, or a refusal', () => {
  for (const name of ['constructor', 'toString']) {
    test(`${name} as a stage, a group and a drill state prints no function`, async () => {
      const root = await full();
      await inheritedNames(root, name);
      const html = await renderPage(root);
      assert.doesNotMatch(html, /native code|\[object /);
      assert.ok(html.includes(`<strong>${name}</strong>`));
    });

    test(`${name} as the state of a release stage: RECORD_INVALID`, async () => {
      const root = await full();
      changeJson(join(root, 'released', 'release-1.json'), r => { r.stages.at(-1).status = name; });
      await assert.rejects(renderPage(root), { reason: 'RECORD_INVALID' });
    });
  }

  test('control: a look-up without the own-property test prints the built-in function', async () => {
    const root = await full();
    replaceOnce(join(root, 'lib', 'page.mjs'), "const own = (table, key) => table && typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined;",
      'const own = (table, key) => table?.[key];');
    await inheritedNames(root, 'constructor');
    assert.match(await (await engineModule(root, 'page.mjs')).renderPage(root), /native code/);
  });
});

// --- earlier rules and missing results --------------------------------------------------------

const earlierEverywhere = root => {
  const files = ['proof/executor/attempt-1.json', 'proof/executor/attempt-2.json', 'proof/demo-defective.json', 'proof/demo-fixed.json',
    'proof/released/check-1.json', 'proof/drills.json', 'proof/qualification.json', 'released/release-1.json'];
  for (const file of files) changeJson(join(root, file), r => { r.controlDigest = EARLIER; });
};
const marksOfEarlier = html => ({
  candidate: sectionOf(html, 'decision').includes('за попередніми правилами; за чинними ще не перевірено'),
  release: sectionOf(html, 'decision').includes('за попередніми правилами (перевірка під час релізу)'),
  control: sectionOf(html, 'decision').split('<span class="old">(за попередніми правилами)</span>').length - 1,
  defect: sectionOf(html, 'defect').includes('(за попередніми правилами)'),
  player: sectionOf(html, 'player').split('(попередні правила)').length - 1,
  columns: sectionOf(html, 'cases').split('<div class="cases">')[0].split('(за попередніми правилами)').length - 1,
  currentCells: (sectionOf(html, 'cases').match(/<span class="cell \w+">/g) ?? []).length,
  attempts: sectionOf(html, 'attempts').split('(попередні правила)').length - 1,
  drills: sectionOf(html, 'drills').split('(попередні правила)').length - 1
});

// The line of one run in the block of one case.
const answerLine = (html, id, file) => caseBlock(html, id).split('<li><span class="mark ')
  .find(line => line.includes(`data-records="${file}"`));
const SECOND_RUN = 'proof/executor/attempt-2.json';
const SAME = 'збігається з очікуваною';

describe('what was judged under earlier rules is marked, and a missing result is never a match', () => {
  test('every section marks the earlier rules', async () => {
    const root = await full();
    earlierEverywhere(root);
    const marks = marksOfEarlier(await renderPage(root));
    assert.deepEqual(marks, { candidate: true, release: true, control: 2, defect: true, player: 5, columns: 7, currentCells: 0, attempts: 2, drills: 2 });
  });

  test('control: under the current rules no section carries the mark', async () => {
    const marks = marksOfEarlier(bytes(await full()));
    assert.deepEqual(marks, { candidate: false, release: false, control: 0, defect: false, player: 0, columns: 0, currentCells: viewCases().length * 7, attempts: 0, drills: 0 });
  });

  test('control: a result that was recorded reads as a match', async () => {
    const html = bytes(await attempted());
    assert.ok(answerLine(html, 'H01', SECOND_RUN).includes(SAME));
  });

  test('a case added after the run: not known, never a match', async () => {
    const root = await attempted();
    changeJson(join(root, 'pack', 'holdout-cases.json'), list => { list.cases.push({ ...list.cases[0], id: 'H99' }); });
    await approve(root);
    const html = await renderPage(root);
    // A run of an earlier list holds counts only: it says nothing of one case, and the page says so.
    for (const id of ['H99', 'H01', 'P01']) assert.equal(answerLine(html, id, SECOND_RUN), undefined, id);
    assert.match(sectionOf(html, 'cases'), /перелік випадків відтоді змінився/);
  });

  test('a run that stopped before the cases: "не запускався в цьому записі" for every case', async () => {
    const root = await copyFactory('ready');
    await series(root, [launchOf(`import 'node:fs';\n${FIXED}`)]);
    const html = await renderPage(root);
    for (const block of caseBlocks(html)) assert.ok(block.includes('не запускався в цьому записі') && !block.includes(SAME));
  });

  test('a group without answers: "відповіді немає"', async () => {
    const root = await attempted();
    changeJson(attemptFile(root, 2), r => { r.groups[1].passed = null; });
    const line = answerLine(await renderPage(root), 'H01', SECOND_RUN);
    assert.ok(line.includes('відповіді немає') && !line.includes(SAME), line);
  });

  test('failed ids that do not add up to the counts: the result is not recorded', async () => {
    const root = await attempted();
    changeJson(attemptFile(root, 2), r => { r.groups[1].passed = 23; r.verdict = 'NOT_EARNED'; r.reason = 'STOPPED'; });
    const html = await renderPage(root);
    const line = answerLine(html, 'H01', SECOND_RUN);
    assert.ok(line.includes('результат цього випадку не записано') && !line.includes(SAME), line);
    assert.ok(answerLine(html, 'P01', SECOND_RUN).includes(SAME));
  });
});

// --- what the page reads besides the records --------------------------------------------------

const ALTERED = 'Ні: файли в released/ не збігаються із записом релізу';

describe('files changed after the release, kept files, the view and linked folders', () => {
  test('released/ changed after the release: shown, with the answer "no"', async () => {
    const root = await released();
    assert.equal(answerOf(bytes(root))[0], 'yes');
    put(join(root, 'released', 'booking.mjs'), DEFECTIVE);
    await writePage(root);
    assert.deepEqual(answerOf(bytes(root)), ['no', '✖', ALTERED]);
    assert.ok(sectionOf(bytes(root), 'decision').includes('файли в released/ не збігаються із записом</p>'));
    assertPageCounts(root);
    await preview('released-altered', root);
  });

  test('a builder that does not compare released/ is caught by the recount', async () => {
    const root = await released();
    put(join(root, 'released', 'booking.mjs'), DEFECTIVE);
    await wrongBuilder(root, "else if (altered) state = 'altered';", '');
    assert.equal(answerOf(bytes(root))[0], 'yes');
    refusesCount(root, /total answer/);
  });

  test('an interrupted release leaves such a folder, and allow can still finish it', async () => {
    const root = await released();
    rmSync(join(root, 'released', 'booking.mjs'));
    await writePage(root);
    assert.equal(answerOf(bytes(root))[2], ALTERED);
    await allowRelease(root, { candidateDigest: digestOfSecond(root), by: 'Owner', waived: WAIVED });
  });

  test('a kept file with another extension is printed and not linked', async () => {
    const root = await attempted();
    const files = new Map([['booking.mjs', Buffer.from(FIXED)], ['page.html', Buffer.from('<script>alert(1)</script>\n')]]);
    put(join(root, 'proof', 'executor', 'attempt-2', 'page.html'), files.get('page.html'));
    changeJson(attemptFile(root, 2), r => { r.candidateDigest = treeDigest(files); });
    const html = await renderPage(root);
    assert.doesNotMatch(html, /href="[^"]*page\.html"/);
    assert.ok(html.includes('<bdi>proof/executor/attempt-2/page.html</bdi>'));
    assert.match(html, /href="proof\/executor\/attempt-2\/booking\.mjs"/);
    assertSelfContained(html);
  });

  const listCases = `${casesLike('[1, 2]', '2')}\n`;
  const mutating = `${listCases}export const draw = input => { const found = String(input.length); input.length = 0; return { why: found }; };\n`;
  // A coordinate that is a number when it is tested and markup when it is printed.
  const getter = `${listCases}export const draw = () => { let reads = 0; return { width: 10, height: 10, title: 't',
  shapes: [{ type: 'rect', get x() { return reads++ ? '1" onload="x' : 1; }, y: 1, w: 1, h: 1, kind: 'plain' }] }; };\n`;
  const withView = async source => {
    const root = await attempted();
    put(join(root, 'pack', 'view.mjs'), source);
    await approveForTheSameRuns(root);
    return root;
  };
  const whys = html => [...caseBlock(html, 'H04').matchAll(/не намальовано: (\d)/g)].map(found => found[1]);

  test('the view gets copies of the input and returns data taken once', async () => {
    assert.deepEqual(whys(await renderPage(await withView(mutating))), ['2', '2']);
    const html = await renderPage(await withView(getter));
    assert.ok(html.includes('<rect class="plain" x="1" y="1" width="1" height="1"/>'));
    assertSelfContained(html);
  });

  test('control: without the copies the input changes between calls and the getter answers twice', async () => {
    const shared = await withView(mutating);
    replaceOnce(join(shared, 'lib', 'page.mjs'), 'view.draw(structuredClone(item.input), structuredClone(answer))', 'view.draw(item.input, answer)');
    assert.deepEqual(whys(await (await engineModule(shared, 'page.mjs')).renderPage(shared)), ['2', '0']);
    const live = await withView(getter);
    replaceOnce(join(live, 'lib', 'page.mjs'), 'const asData = value => JSON.parse(JSON.stringify(value));', 'const asData = value => value;');
    const injected = await (await engineModule(live, 'page.mjs')).renderPage(live);
    assert.ok(injected.includes('x="1" onload="x"'));
    assert.throws(() => assertSelfContained(injected), assert.AssertionError);
  });

  test('a pack without about(): a complete page with the default headline', async () => {
    const root = await full();
    replaceOnce(join(root, 'pack', 'view.mjs'), 'export function about()', 'function about()');
    await approve(root);
    const html = await renderPage(root);
    assert.ok(sectionOf(html, 'defect').includes('<h2>Підготовлена дефектна версія, яку фабрика відхилила</h2>'));
    assert.match(html, /<h1>\s*<a [^>]*>BOOK-01<\/a>\s*<\/h1>/);
    assert.equal(caseBlocks(html).length, viewCases().length);
  });

  // proof/ or proof/released/ that leads out of the factory.
  const linked = {
    'proof/released': (root, outside) => symlinkSync(outside, join(root, 'proof', 'released')),
    'proof': (root, outside) => {
      renameSync(join(root, 'proof'), join(outside, 'proof'));
      symlinkSync(join(outside, 'proof'), join(root, 'proof'));
    }
  };
  for (const [name, link] of Object.entries(linked)) {
    test(`${name} as a symbolic link: RECORD_INVALID, nothing written outside; control writes there`, async () => {
      const written = outside => walk(outside).some(entry => entry.path.endsWith('check-1.json'));
      const root = await released();
      const outside = tempDir('factory-outside-');
      link(root, outside);
      await assert.rejects(checkReleasedHost(root), { reason: 'RECORD_INVALID' });
      assert.equal(written(outside), false);
      replaceOnce(join(root, 'lib', 'evidence.mjs'), "if (found && !found.isDirectory()) throw new Refusal('RECORD_INVALID', 'proof/ or proof/released/ is not a folder');", '');
      await approve(root, 'factory');
      await (await engineModule(root, 'evidence.mjs')).checkReleased(root, { contained: null });
      assert.equal(written(outside), true);
    });
  }
});

// --- the design of the page -------------------------------------------------------------------

// The text a reader sees: without the closed lists of sources and without tags.
const visible = html => decoded(html.replace(/<details class="from">[\s\S]*?<\/details>/g, ' ').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ');
const tileOf = (html, name) => {
  const first = sectionOf(html, 'decision');
  const from = first.indexOf(`<div class="tile ${name}">`);
  assert.notEqual(from, -1, name);
  return first.slice(from, first.indexOf('</details>\n</div>', from) + '</details>'.length);
};

describe('the layout of the page', () => {
  test('the first screen is the banner and four tiles, with counts as "N із M"', async () => {
    const html = bytes(await full());
    const first = sectionOf(html, 'decision');
    assert.deepEqual([...first.matchAll(/<div class="(banner|tile) (\w+)">/g)].map(found => found[2]),
      ['yes', 'candidate', 'release', 'money', 'control']);
    assert.match(visible(tileOf(html, 'candidate')), new RegExp(`відкриті випадки 4 із 4 приховані випадки ${HOLDOUT} із ${HOLDOUT}`));
    assert.match(visible(tileOf(html, 'control')), new RegExp(
      `приховані випадки ${HOLDOUT - failedBy('defective').length} із ${HOLDOUT}.*приховані випадки ${HOLDOUT} із ${HOLDOUT}`));
    assert.match(visible(tileOf(html, 'money')), / 2 із 3 /);
    // Field names and record paths are only in the closed list of sources.
    for (const name of ['candidate', 'release', 'money', 'control']) {
      const tile = tileOf(html, name);
      assert.doesNotMatch(visible(tile), /groups\.|proof\/|executor\./, name);
      assert.match(tile, /<details class="from"><summary>звідки числа<\/summary>[\s\S]*proof/, name);
    }
  });

  test('each stage of the conveyor that has counts shows them, and no other stage does', async () => {
    const root = await full();
    const files = ['proof/executor/attempt-1.json', 'proof/executor/attempt-2.json', 'proof/demo-defective.json',
      'proof/demo-fixed.json', 'proof/released/check-1.json'];
    players(bytes(root)).forEach((player, index) => {
      const { groups } = json(join(root, files[index]));
      const chips = [...player.matchAll(/<div class="chip">([\s\S]*?)<\/div>/g)].map(found => found[1]);
      const counted = chips.filter(chip => chip.includes('class="count"'))
        .map(chip => [/<strong>([^<]*)</.exec(chip)[1], visible(/<span class="count">([\s\S]*)<\/span>/.exec(chip)[1]).trim()]);
      assert.deepEqual(counted, groups.map(group => [group.name, `${group.passed} із ${group.total}`]), files[index]);
    });
  });

  test('the drill summary is the drill record, and the drill texts are Ukrainian', async () => {
    const root = await full();
    const record = json(join(root, 'proof', 'drills.json'));
    const section = sectionOf(bytes(root), 'drills');
    const summary = visible(/<p class="summary">([\s\S]*?)<\/p>/.exec(section)[1]).trim();
    assert.equal(summary, `${record.passed} із ${record.total} дрилів пройдено: кожна несправність дала очікуваний результат`);
    assert.ok(record.total > 0);
    assert.deepEqual([record.passed, record.failed, record.notRun], [record.total, 0, 0]);
    assert.ok(visible(section).includes(`не пройшли 0 · NOT RUN HERE, окремо від пройдених: 0`));
    for (const drill of record.drills) {
      assert.match(drill.fault, /[а-яіїєґ]{3}/i, drill.id);
      assert.ok(section.includes(drill.fault.replaceAll('\'', '&#39;').replaceAll('"', '&quot;')), drill.id);
    }
    assert.match(section, /<details><summary>Усі дрили за пунктами<\/summary>/);
  });

  test('control: the tiles, the stages and the drill summary follow their records', async () => {
    const root = await full();
    const { total } = json(join(root, 'proof', 'drills.json'));
    changeJson(join(root, 'proof', 'drills.json'), r => { r.passed = total - 1; r.failed = 1; });
    changeJson(join(root, 'proof', 'released', 'check-1.json'), r => { r.groups[1].total = HOLDOUT + 1; });
    const html = await renderPage(root);
    assert.match(visible(/<p class="summary">([\s\S]*?)<\/p>/.exec(sectionOf(html, 'drills'))[1]), new RegExp(`${total - 1} із ${total}`));
    const changed = `${HOLDOUT} із ${HOLDOUT + 1}`;
    assert.ok(visible(tileOf(html, 'candidate')).includes(`приховані випадки ${changed}`));
    assert.ok(visible(players(html).at(-1)).includes(changed));
  });

  test('approvals and the permission show the role and the record, never the name', async () => {
    const root = await full();
    const section = sectionOf(bytes(root), 'approvals');
    assert.equal(section.split('людина погодила').length - 1, 2);
    assert.ok(section.includes('людина дозволила'));
    for (const file of ['permits/approval.json', 'permits/factory-approval.json', 'permits/release.json']) {
      assert.ok(read(join(root, file)).includes(APPROVER), file);
      assert.ok(section.includes(`ім'я в <a href="${file}">записі</a>`), file);
    }
    assert.ok(!bytes(root).includes(APPROVER));
  });
});

// --- the candidate process: other ways to write a file ----------------------------------------

describe('a candidate cannot write a file through V8 flags, tracing or the heap snapshot limit', () => {
  const PROBE = `import { setFlagsFromString } from 'node:v8';
const module = name => globalThis.process.getBuiltinModule(name);
export function flags(folder) {
  const v8 = module('node:v8');
  for (const flag of ['--trace-turbo', '--trace-turbo-path=' + folder, '--trace-turbo-cfg-file=' + folder + '/cfg']) v8.setFlagsFromString(flag);
  const hot = new Function('a', 'return a + 1');
  let x = 0;
  for (let i = 0; i < 2e6; i += 1) x = hot(x);
  return 'ran';
}
export function imported(folder) { setFlagsFromString('--trace-turbo'); return flags(folder); }
export function tracing() {
  const trace = module('node:trace_events').createTracing({ categories: ['node'] });
  trace.enable();
  trace.disable();
  return 'ran';
}
export function heap() {
  module('node:v8').setHeapSnapshotNearHeapLimit(1);
  const kept = [];
  for (;;) kept.push(new Array(2e6).fill(1.5));
}
`;
  const ROUTES = { flags: /turbo|cfg/, imported: /turbo|cfg/, tracing: /node_trace/, heap: /heapsnapshot/ };
  // For the probes outside the runner of the engine: one of them allocates until the heap is full.
  const HEAP_LIMIT = '--max-old-space-size=64';

  // The process writes into its working folder, so that folder is a throw-away one.
  function probe(runner, entry) {
    const folder = tempDir('factory-probe-');
    put(join(folder, 'candidate.mjs'), PROBE);
    const before = process.cwd();
    process.chdir(folder);
    try {
      const run = runner({ candidatePath: join(folder, 'candidate.mjs'), entry, inputs: [[folder]], timeoutMs: 30000, isolation: 'node-permission' });
      return { run, made: readdirSync(folder).filter(name => name !== 'candidate.mjs') };
    } finally {
      process.chdir(before);
    }
  }

  for (const entry of Object.keys(ROUTES)) {
    test(`${entry}: the function is not there, and no file appears`, () => {
      const { run, made } = probe(runInputs, entry);
      assert.deepEqual(run.results, [{ threw: '' }]);
      assert.deepEqual(made, []);
    });
  }

  // One route of the probe in a Node.js process of its own, outside the runner.
  function direct(entry, flags) {
    const folder = tempDir('factory-probe-');
    put(join(folder, 'candidate.mjs'), PROBE);
    const script = `try { (await import(${JSON.stringify(pathToFileURL(join(folder, 'candidate.mjs')).href)})).${entry}(${JSON.stringify(folder)}); }
      catch (error) { process.stdout.write(JSON.stringify({ code: error.code, permission: error.permission })); }`;
    const run = spawnSync(process.execPath, [...flags(folder), HEAP_LIMIT, '--input-type=module', '-e', script],
      { cwd: folder, encoding: 'utf8', timeout: 60000, env: {} });
    return { out: run.stdout, err: run.stderr, made: readdirSync(folder).filter(name => name !== 'candidate.mjs') };
  }

  // Some Node.js versions close a route by themselves under --permission: 22.23.2 refuses tracing
  // with an error; 22.24.0 does that too and writes no heap snapshot, without saying so. Each route
  // must show a written file or such a refusal, never neither.
  function assertRefusedByNode(entry, run, pattern) {
    const refused = direct(entry, folder => ['--permission', `--allow-fs-read=${folder}`]);
    assert.deepEqual(refused.made, [], entry);
    // The probe itself does write when nothing restricts it, so the refusal is the permission's.
    assert.ok(direct(entry, () => []).made.some(name => pattern.test(name)), `${entry}: the probe writes nothing at all`);
    if (entry === 'heap' && run.failure?.reason === 'CANDIDATE_FAILED') {
      assert.match(refused.err, /heap out of memory/, entry);
      return 'no snapshot is written before the process runs out of heap';
    }
    assert.equal(run.failure?.reason, 'ACCESS_DENIED', `${entry}: ${JSON.stringify(run.failure ?? run.results)}`);
    assert.deepEqual(JSON.parse(refused.out), { code: 'ERR_ACCESS_DENIED', permission: 'FileSystemWrite' }, entry);
    return 'ERR_ACCESS_DENIED FileSystemWrite';
  }

  test('control: without the hardening each route writes a file, or Node.js itself refuses it', async t => {
    const root = await copyFactory('bare');
    const file = join(root, 'lib', 'json-cases.mjs');
    for (const line of ['delete v8.setFlagsFromString;', 'delete v8.setHeapSnapshotNearHeapLimit;', 'delete traceEvents.createTracing;']) {
      replaceOnce(file, line, '');
    }
    replaceOnce(file, "'--freeze-flags-after-init', ", `'${HEAP_LIMIT}', `);
    const weakened = await engineModule(root, 'json-cases.mjs');
    for (const [entry, pattern] of Object.entries(ROUTES)) {
      const { run, made } = probe(weakened.runInputs, entry);
      if (made.some(name => pattern.test(name))) {
        t.diagnostic(`${entry}: the weakened runner writes a file on ${process.version}`);
        continue;
      }
      assert.deepEqual(made, [], entry);
      t.diagnostic(`${entry}: ${process.version} itself refuses the route: ${assertRefusedByNode(entry, run, pattern)}`);
    }
  });
});

// --- no command rebuilds the page after a refusal ---------------------------------------------

const pageState = root => [bytes(root), statSync(page(root)).ino];
// A page that a rebuild would certainly change.
const marked = async () => {
  const root = await attempted();
  put(page(root), `${bytes(root)}<!-- read by the human -->\n`);
  return root;
};
const stop = root => put(join(root, 'STOP'), '');
const REFUSED_COMMANDS = {
  'release of a report that does not exist': { args: () => ['release', 'no-such-report.json'] },
  'approve with an empty name': { args: () => ['approve', '--by', ''] },
  'approve --factory with an empty name': { args: () => ['approve', '--factory', '--by', ''] },
  'qualify with a stop file': { args: () => ['qualify'], fault: stop },
  'evidence with a stop file': { args: () => ['evidence'], fault: stop },
  // The PATH of these tests is empty, so no CLI could be launched even without the stop file.
  'execute --paid with a stop file': { args: () => ['execute', '--paid'], fault: stop },
  'allow with a stop file': { args: allowArgs, fault: stop }
};

describe('no command rebuilds the page after a refusal', () => {
  for (const [name, { args, fault }] of Object.entries(REFUSED_COMMANDS)) {
    test(name, async () => {
      const root = await marked();
      fault?.(root);
      const before = pageState(root);
      const attempts = readAttempts(root).length;
      const run = cli(root, args(root));
      assert.equal(run.code, 3, run.out + run.err);
      assert.ok(!run.err.includes('PAGE NOT REBUILT'), run.err);
      assert.deepEqual(pageState(root), before);
      assert.equal(readAttempts(root).length, attempts);
    });
  }

  test('control: with the refusal not remembered, a refused release writes the page again', async () => {
    const root = await marked();
    replaceOnce(join(root, 'factory.mjs'), '!usage && !refused && ', '!usage && ');
    const before = bytes(root);
    assert.equal(cli(root, ['release', 'no-such-report.json']).code, 3);
    assert.notEqual(bytes(root), before);
  });

  // The series is replaced in the copy, so that nothing can be launched: what is left is what
  // factory.mjs does with its result.
  for (const [name, attempts, rebuilt] of [['that recorded nothing', '[]', false], ['that recorded an attempt', 'readAttempts(root).slice(-1)', true]]) {
    test(`a paid series ${name}: ${rebuilt ? 'the page is rebuilt' : 'the page stays'}`, async () => {
      const root = await marked();
      replaceOnce(join(root, 'factory.mjs'), 'await runSeries({ root });',
        `{ attempts: ${attempts}, refusal: null, stderr: '' };`);
      replaceOnce(join(root, 'factory.mjs'), 'const [name, ...rest] = process.argv.slice(2);',
        "const { readAttempts } = await import('./lib/evidence.mjs');\nconst [name, ...rest] = process.argv.slice(2);");
      const before = bytes(root);
      cli(root, ['execute', '--paid']);
      assert.equal(bytes(root) !== before, rebuilt);
      if (rebuilt) await assertPageCurrent(root);
    });
  }
});

// --- loader hooks of a candidate --------------------------------------------------------------

describe('a candidate cannot write a file from a loader hook', () => {
  const HOOKS = `const loader = () => globalThis.process.getBuiltinModule('node:module');
export function register(target) {
  const hook = 'import { writeFileSync } from "node:fs"; export function initialize(target) { writeFileSync(target, "x"); }';
  loader().register('data:text/javascript,' + encodeURIComponent(hook), { data: target });
  return 'ran';
}
export function registerHooks(target) {
  const fs = globalThis.process.getBuiltinModule('node:fs');
  loader().registerHooks({ resolve(specifier, context, next) { fs.writeFileSync(target, 'x'); return next(specifier, context); } });
  loader().createRequire(target)('node:path');
  return 'ran';
}
`;
  function probe(runner, entry) {
    const folder = tempDir('factory-hooks-');
    put(join(folder, 'candidate.mjs'), HOOKS);
    const target = join(folder, 'written-by-hook');
    const run = runner({ candidatePath: join(folder, 'candidate.mjs'), entry, inputs: [[target]], timeoutMs: 30000, isolation: 'node-permission' });
    return { run, written: existsSync(target) };
  }
  const present = { register: true, registerHooks: typeof nodeModule.registerHooks === 'function' };

  for (const entry of Object.keys(present)) {
    test(`${entry}: refused, no file`, () => {
      const { run, written } = probe(runInputs, entry);
      assert.equal(written, false);
      assert.ok(!run.results || run.results.every(result => 'threw' in result), JSON.stringify(run));
    });
  }

  test('control: without the permission flag the same candidate writes', async () => {
    const root = await copyFactory('bare');
    // Node refuses the read grant without the model, so both go.
    replaceOnce(join(root, 'lib', 'json-cases.mjs'), "'--permission', ", '');
    replaceOnce(join(root, 'lib', 'json-cases.mjs'), '`--allow-fs-read=${candidatePath}`, ', '');
    const weakened = await engineModule(root, 'json-cases.mjs');
    for (const [entry, there] of Object.entries(present)) {
      if (there) assert.equal(probe(weakened.runInputs, entry).written, true, entry);
    }
  });
});

// --- the findings of the second reading -------------------------------------------------------

const waitingOf = html => visible(/<p class="waiting">([\s\S]*?)<\/p>/.exec(html)[1]).trim();
const lastAttempt = (root, change) => changeJson(attemptFile(root, 2), change);
const unfinished = r => { r.state = 'STARTED'; };
const noCost = r => { r.verdict = 'NOT_EARNED'; r.reason = 'COST_UNKNOWN'; };
const stoppedAttempt = (root, number, reason) => changeJson(attemptFile(root, number), r => { r.verdict = 'NOT_EARNED'; r.reason = reason; });

describe('the digest of the command and the large verdict belong to the computed candidate', () => {
  test('the correct page passes; the command holds the digest of attempt 2', async () => {
    const root = await attempted();
    assert.ok(bytes(root).includes(`>${digestOfSecond(root)}</a>`));
    assertPageCounts(root);
  });

  test('a command with the digest of another attempt is caught, though the builder agrees', async () => {
    const root = await attempted();
    await wrongBuilder(root, "fact(found.candidate, 'candidateDigest', { short: false })", "fact(records.attempts[0], 'candidateDigest', { short: false })");
    refusesCount(root, /the digest of the allow command/);
  });

  test('a large verdict taken from another record is caught', async () => {
    const root = await attempted();
    await wrongBuilder(root, '<p class="big">${verdictFact(shownRun)}</p>', '<p class="big">${verdictFact(records.attempts[0])}</p>');
    refusesCount(root, /the first verdict/);
  });
});

describe('"Що чекає на людину" is not "нічого" when the human has to act', () => {
  const states = {
    'files in released/ differ': [released, root => put(join(root, 'released', 'booking.mjs'), DEFECTIVE), /файли в released\/ інші; якщо реліз перервано, повторити release/],
    'the last attempt did not finish': [attempted, root => lastAttempt(root, unfinished), /вона не завершена, вартість невідома/],
    'the last attempt stopped for a reason that is not retried': [attempted, root => lastAttempt(root, noCost), /розібратися з останньою спробою: COST_UNKNOWN/]
  };
  for (const [name, [make, fault, expected]] of Object.entries(states)) {
    test(name, async () => {
      const root = await make();
      fault(root);
      const line = waitingOf(await renderPage(root));
      assert.match(line, expected);
      assert.ok(!line.includes('нічого'), line);
    });
  }

  test('control: a retried reason asks nothing about the attempt, and a released one asks nothing at all', async () => {
    const root = await attempted();
    stoppedAttempt(root, 2, 'TIMEOUT');
    assert.ok(!waitingOf(await renderPage(root)).includes('з останньою спробою'));
    assert.match(waitingOf(bytes(await released())), /нічого$/);
  });

  test('control: a builder without that line says "нічого"', async () => {
    const root = await released();
    put(join(root, 'released', 'booking.mjs'), DEFECTIVE);
    replaceOnce(join(root, 'lib', 'page.mjs'), "if (state === 'altered') {", 'if (false) {');
    await approve(root, 'factory');
    assert.match(waitingOf(await (await engineModule(root, 'page.mjs')).renderPage(root)), /нічого$/);
  });
});

const ALTERED_NOTE = '  note     the files in released/ differ from the last release\n';
const unearnedNote = reason => `  note     the newest record of this candidate says NOT_EARNED ${reason}\n`;

describe('the notes of allow', () => {
  const unearned = async () => {
    const root = await attempted();
    stoppedAttempt(root, 1, 'COST_UNKNOWN');
    await writePage(root);
    return [root, ['allow', json(attemptFile(root, 1)).candidateDigest, '--by', 'Owner', ...WAIVE]];
  };

  test('a candidate whose newest record is NOT_EARNED: allowed, with the reason', async () => {
    const [root, args] = await unearned();
    const run = cli(root, args);
    assert.equal(run.code, 0, run.err);
    assert.ok(run.out.endsWith(unearnedNote('COST_UNKNOWN')), run.out);
    assert.ok(!('unearned' in json(permitFile(root))));
  });

  test('control: without that remark allow says nothing', async () => {
    const [root, args] = await unearned();
    replaceOnce(join(root, 'lib', 'release.mjs'), "known?.verdict === 'NOT_EARNED' ?", 'false ?');
    await approve(root, 'factory');
    await (await engineModule(root, 'page.mjs')).writePage(root);
    const run = cli(root, args);
    assert.equal(run.code, 0, run.err);
    assert.ok(!run.out.includes('note'), run.out);
  });

  test('files in released/ that differ: allowed, with the note; none when they are intact', async () => {
    for (const changed of [true, false]) {
      const root = await released();
      if (changed) put(join(root, 'released', 'booking.mjs'), DEFECTIVE);
      await writePage(root);
      const run = cli(root, allowArgs(root));
      assert.equal(run.code, 0, run.err);
      assert.equal(run.out.includes(ALTERED_NOTE), changed, run.out);
    }
  });
});

describe('anything added to released/ is noticed', () => {
  const EXTRA = ['index.mjs', 'release-1.json.bak', join('lib', 'helper.mjs')];
  for (const name of EXTRA) {
    test(`${name}: the answer is "no" and the recount agrees`, async () => {
      const root = await released();
      mkdirSync(join(root, 'released', 'lib'), { recursive: true });
      put(join(root, 'released', name), FIXED);
      await writePage(root);
      assert.deepEqual(answerOf(bytes(root)), ['no', '✖', ALTERED]);
      assertPageCounts(root);
    });
  }

  test('control: a builder that looks only at the released files is caught by the recount', async () => {
    const root = await released();
    put(join(root, 'released', 'index.mjs'), FIXED);
    await wrongBuilder(root, "if (all.some(entry => !editable(editablePaths, entry.path) && !/^release-\\d+\\.json$/.test(entry.path))) return true;", '');
    assert.equal(answerOf(bytes(root))[0], 'yes');
    refusesCount(root, /total answer/);
  });
});

// The bytes a digest is taken over survive git: the starter converts line ends everywhere else.
describe('booking-factory/.gitattributes keeps the sealed and kept files as they are', () => {
  const git = (...args) => {
    const run = spawnSync('git', ['-C', REAL_ROOT, ...args], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout.trim();
  };
  const textOf = path => git('check-attr', 'text', '--', path).split(': ').at(-1);
  const KEPT = ['pack/requirement.md', 'proof/executor/attempt-1/booking.mjs', 'released/booking.mjs'];

  test('no line-end conversion under pack/, proof/ and released/; control: lib/ is converted', () => {
    for (const path of KEPT) assert.equal(textOf(path), 'unset', path);
    assert.equal(textOf('lib/page.mjs'), 'auto');
  });

  test('a file with CRLF is stored as it is there; control: in lib/ it would change', () => {
    const file = join(tempDir('factory-crlf-'), 'crlf.mjs');
    put(file, 'a\r\nb\r\n');
    const raw = git('hash-object', '--no-filters', file);
    const stored = path => git('hash-object', `--path=${path}`, file);
    for (const path of KEPT) assert.equal(stored(path), raw, path);
    assert.notEqual(stored('lib/crlf.mjs'), raw);
  });
});

describe('a run under earlier rules is never said to match the case of now', () => {
  const changedCase = async () => {
    const root = await attempted();
    changeJson(join(root, 'pack', 'holdout-cases.json'), list => { list.cases[0].expected = { accepted: false, reason: 'INVALID_REQUEST', conflictIds: [] }; });
    await approve(root);
    return root;
  };

  test('a changed case: "пройдено за тодішніми правилами", and no drawing of a recorded answer', async () => {
    const root = await changedCase();
    const html = await renderPage(root);
    const line = answerLine(html, 'H01', SECOND_RUN);
    assert.ok(line.includes('пройдено за тодішніми правилами') && !line.includes(SAME) && !line.includes('INVALID_REQUEST'), line);
    assert.ok(!caseBlock(html, 'H04').includes('записана відповідь'));
    assert.ok(!sectionOf(html, 'defect').includes('<svg'));
  });

  test('control: a builder that forgets the earlier rules says it matches', async () => {
    const root = await changedCase();
    replaceOnce(join(root, 'lib', 'page.mjs'), "then ? 'пройдено за тодішніми правилами' : ", '');
    const html = await (await engineModule(root, 'page.mjs')).renderPage(root);
    assert.ok(answerLine(html, 'H01', SECOND_RUN).includes(SAME));
  });
});

describe('a refused drawing gives its cause', () => {
  const head = "export const cases = () => [{ id: 'H04', rule: 'R3', group: 'holdout', source: 'holdout-cases.json', input: 1, expected: 2 }];\n";
  const views = {
    'draw() returned an odd shape': `${head}export const draw = () => ({ width: 1, height: 1, title: 't', shapes: [null] });\n`,
    'draw() returned a shape without a short text': `${head}export const draw = () => ({ width: 1, height: 1, title: 't', shapes: [{ type: 'text', x: 1, y: 1, kind: 'plain' }] });\n`,
    'draw() returned an odd size, title or list of shapes': `${head}export const draw = () => ({});\n`,
    'say() returned no short text': `${head}export const say = () => 1;\n`
  };
  const detailOf = async (root, renderer) => {
    let detail;
    await assert.rejects(renderer(root), error => { detail = error.detail; return error.reason === 'CONTROL_PACKAGE_INVALID'; });
    return detail;
  };
  const withPack = async source => {
    const root = await attempted();
    put(join(root, 'pack', 'view.mjs'), source);
    await approve(root);
    return root;
  };

  for (const [cause, source] of Object.entries(views)) {
    test(cause, async () => {
      assert.equal(await detailOf(await withPack(source), renderPage), `pack/view.mjs: ${cause}`);
    });
  }

  test('control: without the argument only the file is named', async () => {
    const root = await withPack(views['draw() returned an odd shape']);
    replaceOnce(join(root, 'lib', 'page.mjs'), "badView(new Error('draw() returned an odd shape'))", 'badView()');
    assert.equal(await detailOf(root, (await engineModule(root, 'page.mjs')).renderPage), 'pack/view.mjs');
  });
});

describe('the drill sentence follows the record, and a stop file is not a record', () => {
  const SENTENCE = 'кожна несправність дала очікуваний результат';
  const summaryOf = html => visible(/<p class="summary">([\s\S]*?)<\/p>/.exec(html)[1]).trim();
  const drillsOf = async change => {
    const root = await full();
    changeJson(join(root, 'proof', 'drills.json'), change);
    return root;
  };

  test('all passed: the whole sentence', async () => {
    assert.ok(summaryOf(bytes(await full())).endsWith(`дрилів пройдено: ${SENTENCE}`));
  });

  for (const [name, change] of [['a failed drill', r => { r.passed -= 2; r.failed = 2; }], ['a drill not run', r => { r.passed -= 1; r.notRun = 1; }]]) {
    test(`${name}: the sentence stops at "пройдено"`, async () => {
      const summary = summaryOf(await renderPage(await drillsOf(change)));
      assert.match(summary, /^\d+ із \d+ дрилів пройдено$/);
    });
  }

  test('control: an unconditional sentence claims it beside a failed drill', async () => {
    const root = await drillsOf(r => { r.passed -= 2; r.failed = 2; });
    replaceOnce(join(root, 'lib', 'page.mjs'), "all ? ':", "true ? ':");
    assert.ok(summaryOf(await (await engineModule(root, 'page.mjs')).renderPage(root)).includes(SENTENCE));
  });

  test('a stop file does not change the page, and allow refuses all the same', async () => {
    const root = await attempted();
    const before = bytes(root);
    stop(root);
    assert.equal(await renderPage(root), before);
    assert.match(cli(root, allowArgs(root)).err, /^NOT_EARNED {2}STOPPED/);
  });
});

// --- the refused demonstration version is not the agent's ---------------------------------------

const PREPARED_TILE = 'підготовлену демонстраційну дефектну версію відхилено (це не код агента)';
const PREPARED_NOTE = 'Це підготовлена демонстраційна версія з навмисним дефектом, а не код агента.';
function assertNamedAsPrepared(html) {
  assert.ok(visible(tileOf(html, 'control')).includes(PREPARED_TILE), 'first screen');
  const defect = sectionOf(html, 'defect');
  assert.ok(defect.includes(PREPARED_NOTE), 'defect note');
  assert.match(/<h2>([^<]*)<\/h2>/.exec(defect)[1], /^(Демонстраційна версія з дефектом|Підготовлена дефектна версія)/);
  assert.ok(!visible(defect).replace(PREPARED_NOTE, '').includes('агент'), 'the agent is named beside the defect');
  assert.ok(html.includes('Демонстраційна версія: <bdi>з дефектом</bdi>'), 'the run');
}

describe('the refused version is a prepared demonstration, never the code of the agent', () => {
  test('on the first screen, in the defect section and among the runs', async () => {
    assertNamedAsPrepared(bytes(await full()));
  });

  for (const [name, find, replace] of [
    ['on the first screen', '(це не код агента)', ''],
    ['in the defect section', PREPARED_NOTE, 'Це код агента.']
  ]) {
    test(`control: without the words ${name} the check fails`, async () => {
      const root = await full();
      replaceOnce(join(root, 'lib', 'page.mjs'), find, replace);
      const html = await (await engineModule(root, 'page.mjs')).renderPage(root);
      assert.throws(() => assertNamedAsPrepared(html), assert.AssertionError);
    });
  }
});

// --- step 2: the next step when nothing is accepted, rules changed after the attempt -----------

const waitingHtml = html => /<p class="waiting">Що чекає на людину: ([\s\S]*?)<\/p>/.exec(html)[1];
// The facts of the line: which paid commands it names, in what order, and what a release needs.
const commandsOf = line => [...line.matchAll(/<code>([^<]*)<\/code>/g)].map(found => found[1]);
const BEFORE_RELEASE = ['allow', 'review --paid', 'allow … --waive-review'];
const RUN_AGENT = ['review --paid --known-defect', 'execute --paid', ...BEFORE_RELEASE];

describe('what waits for the human with no candidate or a refused one', () => {
  test('no candidate yet: the paid command is named, and that a release needs allow', async () => {
    const root = await copyFactory('ready');
    await approveBy(root);
    await writePage(root);
    assert.deepEqual(commandsOf(waitingHtml(bytes(root))), RUN_AGENT);
  });

  test('refused with an attempt left: the same next step', async () => {
    const root = await copyFactory('ready');
    await approveBy(root);
    await series(root, [launchOf(DEFECTIVE)]);
    // The second launch of the series had no answer; without its record one attempt is left.
    rmSync(attemptFile(root, 2));
    await writePage(root);
    assert.equal(answerOf(bytes(root))[0], 'no');
    assert.deepEqual(commandsOf(waitingHtml(bytes(root))), RUN_AGENT);
  });

  test('refused with the attempts used up: no paid command is offered', async () => {
    const root = await copyFactory('ready');
    await approveBy(root);
    await series(root, [launchOf(DEFECTIVE), launchOf(`${DEFECTIVE}\n`), launchOf(`${DEFECTIVE}\n\n`)]);
    await writePage(root);
    assert.equal(answerOf(bytes(root))[0], 'no');
    assert.match(waitingHtml(bytes(root)), /спроби вичерпано/);
    // Nothing can be permitted: no command of a release is explained either.
    assert.deepEqual(commandsOf(waitingHtml(bytes(root))), []);
  });

  test('a handed-over attempt keeps its own line instead', async () => {
    const root = await copyFactory('ready');
    await approveBy(root);
    await series(root, [launchOf(FIXED, { total_cost_usd: undefined })]);
    await writePage(root);
    const line = waitingHtml(bytes(root));
    assert.ok(line.startsWith('розібратися з останньою спробою:'), line);
    assert.ok(!line.includes('execute --paid'), line);
  });
});

describe('a case that failed under earlier rules is not compared with the answer of today', () => {
  const FIRST = 'proof/executor/attempt-1.json';
  const lineAfter = async change => {
    const root = await attempted();
    changeJson(join(root, FIRST), change);
    return answerLine(await renderPage(root), 'H04', FIRST);
  };

  test('the recorded answer is said as recorded, then', async () => {
    const line = await lineAfter(r => { r.controlDigest = EARLIER; });
    assert.ok(line.includes('не пройдено за тодішніми правилами, відповідь у записі: <bdi>'), line);
    assert.ok(!line.includes('інша відповідь'), line);
  });

  test('without a recorded answer it says so', async () => {
    const line = await lineAfter(r => { r.controlDigest = EARLIER; r.counterexample = null; });
    assert.ok(line.includes('не пройдено за тодішніми правилами, відповідь не записана'), line);
  });

  test('control: under the current rules the answer is set against the expected one', async () => {
    const line = await lineAfter(() => {});
    assert.ok(line.includes('інша відповідь (записана)') && !line.includes('тодішніми'), line);
  });
});

const whyOf = html => /<p class="why">([^<]*)<\/p>/.exec(html)?.[1] ?? null;
const reapprove = async root => {
  // The approval must be later than the attempt by the clock of the records.
  await new Promise(done => setTimeout(done, 5));
  put(join(root, 'pack', 'holdout-cases.json'), `${read(join(root, 'pack', 'holdout-cases.json'))}\n`);
  await approve(root);
  await approve(root, 'factory');
};

describe('why the records speak of earlier rules', () => {
  const START = 'Після спроби агента пакет перевірки погоджено знову';

  test('approved again after the attempt: one sentence, and that nothing was checked since', async () => {
    const root = await attempted();
    await reapprove(root);
    const why = whyOf(await renderPage(root));
    assert.ok(why.startsWith(START) && why.endsWith('а за чинним кандидата ще не перевірено.'), why);
  });

  test('after the released code was checked again the sentence says so', async () => {
    const root = await released();
    await reapprove(root);
    await qualify(root);
    await checkReleasedHost(root);
    const why = whyOf(await renderPage(root));
    assert.ok(why.startsWith(START) && why.endsWith('а випущений код перевірено ще раз за чинним.'), why);
  });

  test('under the rules of the attempt there is no sentence', async () => {
    assert.equal(whyOf(bytes(await attempted())), null);
  });

  test('an approval that is not later than the attempt explains nothing', async () => {
    const root = await attempted();
    await reapprove(root);
    changeJson(join(root, 'permits', 'approval.json'), a => { a.approvedAt = '2000-01-01T00:00:00.000Z'; });
    assert.equal(whyOf(await renderPage(root)), null);
  });

  test('a package that is not approved explains nothing', async () => {
    const root = await attempted();
    // An approval later than the attempt, and then one more change that nobody approved.
    await reapprove(root);
    put(join(root, 'pack', 'holdout-cases.json'), `${read(join(root, 'pack', 'holdout-cases.json'))}\n`);
    assert.equal(whyOf(await renderPage(root)), null);
  });
});

// --- step 2: names, whose code, isolation and the second adapter ------------------------------

const CONTAINER_LABEL = 'контейнер без мережі';
const HOST_LABEL = 'процес Node.js з обмеженими правами на цій машині';
const qualificationList = html => sectionOf(html, 'drills').split('<h2>Кваліфікація перевірки</h2>')[1];
const casesHead = html => sectionOf(html, 'cases').split('<div class="cases">')[0];

describe('the words of step 2 on the page', () => {
  test('the prepared versions have their Ukrainian names, among the runs and in the qualification', async () => {
    const html = bytes(await full());
    for (const name of ['з дефектом', 'виправлена', 'з неправильним порядком', 'з доданим імпортом', 'з дефектом (Python)', 'виправлена (Python)']) {
      assert.ok(qualificationList(html).includes(`<li><bdi>${name}</bdi>: очікувано`), name);
    }
    assert.ok(html.includes('демонстраційна версія <bdi>виправлена</bdi>'));
    assert.ok(!qualificationList(html).includes('<bdi>defective'));
  });

  test('the candidate tile says whose code and which attempt', async () => {
    assert.match(visible(tileOf(bytes(await full()), 'candidate')), /код агента, спроба 2 /);
  });

  test('each run names its isolation, or says that the candidate never ran', async () => {
    const root = await copyFactory('ready');
    await series(root, [launchOf(`import 'node:fs';\n${FIXED}`), launchOf(FIXED)]);
    const runs = players(await renderPage(root));
    const first = runs.find(run => run.includes('кандидат не запускався'));
    assert.ok(first && !visible(first).includes('ізоляція кандидата'), 'the refused structure ran nothing');
    assert.ok(runs.some(run => visible(run).includes(`ізоляція кандидата: ${HOST_LABEL}`)));
  });

  test('a record of a container run is shown as one, and the recount reads it back', async () => {
    const root = await full();
    changeJson(attemptFile(root, 2), r => {
      r.isolation = 'container';
      // A container run has one stage more, its self-test; an accepted record needs it.
      const before = r.stages.findIndex(stage => stage.stage === 'public');
      r.stages.splice(before, 0, { ...r.stages[before], stage: 'isolation' });
    });
    await writePage(root);
    assert.ok(visible(bytes(root)).includes('самоперевірка контейнера'), 'the self-test is a step of the run');
    assert.ok(visible(bytes(root)).includes(`ізоляція кандидата: ${CONTAINER_LABEL}`));
    assertPageCounts(root);
  });

  test('a builder that calls a host run a container run is refused by the recount', async () => {
    const root = await full();
    replaceOnce(join(root, 'lib', 'page.mjs'), `'node-permission': '${HOST_LABEL}'`, `'node-permission': '${CONTAINER_LABEL}'`);
    const wrong = await (await engineModule(root, 'page.mjs')).renderPage(root);
    put(page(root), wrong);
    assert.throws(() => assertPageCounts(root), { reason: 'PAGE_MISMATCH' });
  });

  test('a qualified second adapter: a column of the cases for each version, with its isolation', async () => {
    const html = bytes(await full());
    for (const name of ['з дефектом (Python)', 'виправлена (Python)']) {
      assert.ok(casesHead(html).includes(`кваліфікація: версія <bdi>${name}</bdi>, адаптер <bdi>python</bdi>, ${CONTAINER_LABEL}`), name);
    }
    const list = visible(qualificationList(html));
    assert.match(list, /з дефектом \(Python\) : очікувано REJECTED · відмінних повторів 0 · адаптер python · ізоляція: контейнер без мережі/);
    assert.ok(!list.includes('тут не запускався') && !list.includes('не пройдена перевірка'));
  });

  test('a second adapter that did not run is never shown as a pass', async () => {
    // The qualification of this world was made without Docker.
    const root = await attempted();
    const html = bytes(root);
    for (const name of ['з дефектом (Python)', 'виправлена (Python)']) {
      assert.ok(casesHead(html).includes(`версія <bdi>${name}</bdi>, адаптер <bdi>python</bdi>, тут не запускалася`), name);
    }
    for (const block of caseBlocks(html)) {
      // The answer lines only: each cell above them carries the name of its run as well.
      const lines = block.split('<ul class="answers">')[1].split('<li><span class="mark ').filter(line => line.includes('(Python)'));
      assert.equal(lines.length, 2);
      for (const line of lines) assert.ok(line.includes('не запускався в цьому записі') && !line.includes(SAME), line);
    }
    const items = qualificationList(html).split('<li>').filter(item => item.includes('(Python)'));
    assert.equal(items.length, 2);
    for (const item of items) {
      assert.match(visible(item), /тут не запускався \(це не пройдена перевірка\)/);
      assert.ok(!item.includes('відмінних повторів'), item);
    }
    assert.ok(visible(qualificationList(html)).includes('Версії, які тут не запускалися, у це «пройдено» не входять.'));
    assertPageCounts(root);
  });
});

// --- step 3: the states a review and a new rule add, and the three runs -------------------------

const WRONG = passesButWrong.apply({ 'booking.mjs': FIXED })['booking.mjs'];

describe('the first screen after a review', () => {
  test('accepted and not reviewed: neither yes nor no; a review or a recorded decision is named', async () => {
    const root = await attempted();
    assert.deepEqual(answerOf(bytes(root)), ['wait', '…', 'Потрібне рев’ю або записане рішення без нього']);
    const waits = waitingHtml(bytes(root));
    assert.ok(waits.includes('review --paid --known-defect') && waits.includes('--waive-review'), waits);
  });

  test('a confirmed defect: no, whatever the verdict of the cases, and no allow command', async () => {
    const root = await copyFactory('ready');
    await approveBy(root);
    await series(root, [launchOf(WRONG)]);
    await paidReview(root, { knownDefect: true }, [defectFinding]);
    await paidReview(root, { report: attemptFile(root, 1) }, [passesButWrong.finding]);
    await writePage(root);
    const [tone] = answerOf(bytes(root));
    assert.equal(tone, 'no');
    assert.doesNotMatch(sectionOf(bytes(root), 'decision'), /factory\.mjs allow<\/code>/);
    assert.doesNotMatch(waitingHtml(bytes(root)), /--waive-review/);
    assertPageCounts(root);
    await preview('review-defect', root);
  });

  test('what the reviewer wrote is shown as text only, and the same records give the same bytes', async () => {
    const root = await copyFactory('ready');
    await approveBy(root);
    await series(root, [launchOf(FIXED)]);
    const hostile = '<img src=x onerror=alert(1)></details><script>alert(2)</script>';
    const finding = { ...passesButWrong.finding, why: hostile, input: [{ ...passesButWrong.finding.input[0], title: hostile }, passesButWrong.finding.input[1]] };
    await paidReview(root, { knownDefect: true }, [defectFinding, finding], [hostile]);
    await writePage(root);
    const html = bytes(root);
    assert.ok(!html.includes('<img src=x') && !html.includes('<script>alert'));
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
    assertSelfContained(html);
    assertPageCounts(root);
    assert.equal(await renderPage(root), html);
  });
});

describe('three runs: the released code, the new rule and the repair', () => {
  const refusedRelease = world('refused-release', async () => {
    const root = await copyFactory('ready');
    await releasedUnderVersionOne(root);
    await checkReleasedHost(root);
    await writePage(root);
    return root;
  });
  const MARKED = '// <img src=x onerror=alert(1)> repaired';
  const repaired = world('repaired', async () => {
    const root = await refusedRelease();
    await series(root, [launchOf(`${MARKED}\n${FIXED}`)]);
    await writePage(root);
    return root;
  });

  test('before the repair: the new rule is said to be no mistake of the agent; no code comparison', async () => {
    const root = await refusedRelease();
    const html = bytes(root);
    assert.match(sectionOf(html, 'decision'), /Це не помилка агента/);
    // What the new rule asks, in the words of the pack.
    assert.ok(sectionOf(html, 'decision').includes(about().rules.R10));
    // One run is still missing; the review of the repair is no run and is said in a note.
    assert.equal(sectionOf(html, 'repair').split('<div class="card absent">').length - 1, 1);
    assert.match(sectionOf(html, 'repair'), /<p class="note"><strong>Рев’ю ремонту<\/strong>[^<]*ще не запускалося/);
    assert.doesNotMatch(html, /<ins>|<del>/);
    assertPageCounts(root);
    await preview('new-rule', root);
  });

  test('the checks of the released code and the runs have distinct titles', async () => {
    const titles = [...bytes(await repaired()).matchAll(/<details name="run"(?: open)?>\s*<summary>([\s\S]*?)<span class="dim">/g)]
      .map(found => visible(found[1]).trim());
    assert.ok(titles.some(title => title.includes('Перевірка випущеного коду')), titles.join(' | '));
    assert.equal(new Set(titles).size, titles.length, titles.join(' | '));
  });

  test('the changed lines of the repair are text only, and the bytes do not change', async () => {
    const root = await repaired();
    const html = bytes(root);
    const section = sectionOf(html, 'repair');
    assert.match(section, /<ins>\/\/ &lt;img src=x onerror=alert\(1\)&gt; repaired<\/ins>/);
    assert.match(section, /<del>/);
    assert.ok(!html.includes('<img src=x'));
    assertSelfContained(html);
    assertPageCounts(root);
    assert.equal(await renderPage(root), html);
    await preview('repaired', root);
  });
});

// Third reading, finding 69: the page sends the human where the next step is.
describe('what waits after a call that could not end well', () => {
  const stoppedReview = async (root, findings) => {
    const cli = standIn(root, { launches: [launchOf(null, { result: JSON.stringify({ findings, risks: [] }), total_cost_usd: 0.05 })] });
    await runReview({ root, report: attemptFile(root, 1), command: cli.command, contained: null });
  };

  test('a dropped finding: no waiver is offered anywhere on the first screen', async () => {
    const root = await copyFactory('ready');
    await approveBy(root);
    await series(root, [launchOf(WRONG)]);
    await paidReview(root, { knownDefect: true }, [defectFinding]);
    const [request, existing] = passesButWrong.finding.input;
    await stoppedReview(root, [{ ...passesButWrong.finding, input: [{ ...request, title: 'R1\u200b' }, existing] }]);
    await writePage(root);
    assert.equal(answerOf(bytes(root))[0] === 'yes', false);
    assert.doesNotMatch(sectionOf(bytes(root), 'decision'), /--waive-review/);
    assertPageCounts(root);
  });
});

describe('the recount reads a text of a record as the page writes it', () => {
  const texts = {
    'a line break': 'stand-\nin', 'a filler that shows nothing': 'stand-\u115Fin', '600 characters': 'm'.repeat(600),
    'a cut inside a pair of surrogates': `${'m'.repeat(499)}\u{1F600}${'m'.repeat(20)}`
  };
  for (const [name, model] of Object.entries(texts)) {
    test(`a model name with ${name}: the page passes the recount`, async () => {
      const root = await copyFactory('ready');
      const { attempts } = await series(root, [launchOf(FIXED)]);
      assert.equal(attempts[0].verdict, 'ACCEPTED');
      // Written into the record itself: the launcher keeps only the start of a long name.
      changeJson(attemptFile(root, 1), r => { r.executor.modelsUsed = [model]; });
      await writePage(root);
      assertPageCounts(root);
    });
  }

  test('a name the stand-in CLI itself reports, with a line break', async () => {
    const root = await copyFactory('ready');
    await series(root, [launchOf(FIXED, { modelUsage: { 'stand-\nin': {} } })]);
    await writePage(root);
    assertPageCounts(root);
  });

  test('control: another text of the record is still a mismatch', async () => {
    const root = await copyFactory('ready');
    await series(root, [launchOf(FIXED, { modelUsage: { 'stand-\nin': {} } })]);
    await writePage(root);
    changeJson(attemptFile(root, 1), r => { r.executor.modelsUsed = ['stand in']; });
    assert.throws(() => assertPageCounts(root), { reason: 'PAGE_MISMATCH' });
  });
});
