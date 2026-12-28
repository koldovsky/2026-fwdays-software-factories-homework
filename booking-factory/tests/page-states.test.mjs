// What the page says in every state the paid series can reach. The reviewer and the executor are
// stand-ins in throw-away copies; candidates run through the factory's runner only.
import assert from 'node:assert/strict';
import { cpSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { loadControl } from '../lib/control.mjs';
import { allowRelease, release } from '../lib/release.mjs';
import { reviewerNow, runReview } from '../lib/review.mjs';
import { assertPageCounts } from '../lib/page-check.mjs';
import { writePage } from '../lib/page.mjs';
import { defectFinding, passesButWrong } from '../pack/drills.mjs';
import {
  DEFECTIVE, FIXED, approve, changeJson, checkReleasedHost, copyFactory, json, launchOf, put, read, releasedUnderVersionOne,
  renew, replaceOnce, series, standIn, tempDir
} from './helpers.mjs';

const WRONG = passesButWrong.apply({ 'booking.mjs': FIXED })['booking.mjs'];
const WRONG_FINDING = passesButWrong.finding;
const MARKUP = '<b onmouseover=x>no review</b> & "why"';
const SHOWN = '&lt;b onmouseover=x&gt;no review&lt;/b&gt; &amp; &quot;why&quot;';

const attemptFile = (root, number) => join(root, 'proof', 'executor', `attempt-${number}.json`);
const digestOf = (root, number) => json(attemptFile(root, number)).candidateDigest;
const page = root => join(root, 'summary.html');
const reviewer = async root => reviewerNow(await loadControl(root));
const bytes = root => read(page(root));

async function review(root, target, { findings = [], result, cost = 0.05 } = {}) {
  const cli = standIn(root, {
    launches: [launchOf(null, { result: result ?? JSON.stringify({ findings, risks: [] }), total_cost_usd: cost })]
  });
  return runReview({ root, ...target, command: cli.command, contained: null });
}
const known = root => review(root, { knownDefect: true }, { findings: [defectFinding] });
const reviewOf = (root, number, more) => review(root, { report: attemptFile(root, number) }, more);
const allow = (root, number, waived) => allowRelease(root,
  { candidateDigest: digestOf(root, number), by: 'Owner', ...(waived === undefined ? {} : { waived }) }, { contained: null });
const permit = async (root, number, waived) => { await writePage(root); return allow(root, number, waived); };
const releaseOf = (root, number) => release(root, attemptFile(root, number), { contained: null });

// Each state is built once, from the one before it, and copied for every test. `older` is the page
// of that earlier state: what a human would still have on disk.
const built = new Map();
function world(name, parent, make) {
  const state = async () => {
    if (!built.has(name)) {
      built.set(name, (async () => {
        let root = tempDir();
        let older = null;
        if (parent) ({ root, older } = await parent());
        else { root = await copyFactory('ready'); }
        if (parent) older = bytes(root);
        await make(root);
        await writePage(root);
        return { root, older };
      })());
    }
    const found = await built.get(name);
    const root = tempDir();
    cpSync(found.root, root, { recursive: true });
    return { root, older: found.older };
  };
  return state;
}

// Release 1 is of the code of attempt 1 under version 1; version 2 is approved.
const start = world('start', null, async root => { await releasedUnderVersionOne(root); });
const refusedCheck = world('refused-check', start, checkReleasedHost);
const knownOnly = world('known', refusedCheck, known);
const repaired = world('repaired', knownOnly, root => series(root, [launchOf(FIXED)]));
const validReview = world('valid', repaired, root => reviewOf(root, 2));
const permitted = world('permitted', validReview, root => permit(root, 2));
const released = world('released', permitted, root => releaseOf(root, 2));
const onceRefused = world('once-refused', knownOnly, root => series(root, [launchOf(DEFECTIVE), launchOf(FIXED)]));
const bothRefused = world('both-refused', knownOnly, root => series(root, [launchOf(DEFECTIVE), launchOf(`${DEFECTIVE}\n`)]));
const wrongRepair = world('wrong-repair', knownOnly, root => series(root, [launchOf(WRONG)]));
const confirmed = world('confirmed', wrongRepair, root => reviewOf(root, 2, { findings: [WRONG_FINDING] }));
const failedCall = world('failed-call', repaired, root => reviewOf(root, 2, { result: 'not an object' }));
const droppedCall = world('dropped', repaired, root => {
  const [request, existing] = WRONG_FINDING.input;
  return reviewOf(root, 2, { findings: [{ ...WRONG_FINDING, input: [{ ...request, title: 'R1\u200b' }, existing] }] });
});
const waived = world('waived', wrongRepair, root => permit(root, 2, MARKUP));
const waivedReleased = world('waived-released', waived, root => releaseOf(root, 2));
const foundLater = world('found-later', waivedReleased, root => reviewOf(root, 2, { findings: [WRONG_FINDING] }));
// The human's stop file appears while the reviewer answers: the finding is on disk, not repeated.
async function stoppedReview(root, number, finding) {
  const script = join(tempDir('factory-reviewer-'), 'reviewer.mjs');
  const stdout = launchOf(null, { result: JSON.stringify({ findings: [finding], risks: [] }), total_cost_usd: 0.05 }).stdout;
  put(script, `import { readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (args.includes('--version')) process.stdout.write('2.1.257');
else if (args[0] !== 'auth') {
  readFileSync(0);
  writeFileSync(${JSON.stringify(join(root, 'STOP'))}, '');
  process.stdout.write(${JSON.stringify(stdout)});
}
`);
  await runReview({ root, report: attemptFile(root, number), command: [process.execPath, script], contained: null });
  rmSync(join(root, 'STOP'));
}
const pendingFinding = world('pending', wrongRepair, root => stoppedReview(root, 2, WRONG_FINDING));
const unreadableCost = world('unreadable-cost', repaired, root => reviewOf(root, 2, { cost: null }));
const usedUp = world('used-up', failedCall, root => reviewOf(root, 2, { result: 'not an object' }));
const droppedUsedUp = world('dropped-used-up', droppedCall, root => reviewOf(root, 2, { result: 'not an object' }));
const separators = world('separators', wrongRepair, root => permit(root, 2, 'one\u2028two\u2029three'));

// A sealed file changes by one byte, both approvals are given anew and the released code is checked again.
const approvedAnew = (name, parent) => world(`${name}-anew`, parent, async root => {
  const sealed = join(root, 'pack', 'holdout-cases.json');
  put(sealed, `${read(sealed)}\n`);
  assert.ok((await renew(root)).passed);
  await checkReleasedHost(root);
});
// The next candidate after a confirmed defect: a new approval, one more attempt, its own review.
const nextCandidate = world('next', approvedAnew('before-next', confirmed), async root => {
  await series(root, [launchOf(FIXED)]);
  await reviewOf(root, 3);
});
const nextReleased = world('next-released', nextCandidate, async root => {
  await permit(root, 3);
  await releaseOf(root, 3);
});

const STATES = {
  'findings that wait for the replay': pendingFinding,
  'a review call without a readable cost': unreadableCost,
  'the review calls used up': usedUp,
  'a dropped finding and the calls used up': droppedUsedUp,
  'allowed by a waiver with line separators': separators,
  'a new approval after a valid review': approvedAnew('valid', validReview),
  'a new approval before any review': approvedAnew('unreviewed', repaired),
  'the next candidate, reviewed': nextCandidate,
  'the next candidate, released': nextReleased,
  'the released code refused': refusedCheck,
  'a known-defect review only': knownOnly,
  'an accepted repair without a review': repaired,
  'a valid review of the repair': validReview,
  'allowed': permitted,
  'released': released,
  'a repair refused once, then accepted': onceRefused,
  'both remaining attempts refused': bothRefused,
  'a confirmed defect of the accepted repair': confirmed,
  'a review call without a usable answer': failedCall,
  'a dropped finding': droppedCall,
  'allowed by a waiver': waived,
  'released by a waiver': waivedReleased,
  'released, then found defective': foundLater,
  'a new approval after the refused check': approvedAnew('refused', refusedCheck),
  'a new approval after a confirmed defect': approvedAnew('confirmed', confirmed),
  'a new approval after the release': approvedAnew('released', released),
  'a new approval after a release by waiver': approvedAnew('waived', waivedReleased),
  'a new approval after a retry': approvedAnew('retry', onceRefused)
};

// --- reading the page ------------------------------------------------------------------------

const sectionOf = (html, id) => {
  const from = html.indexOf(`<section id="${id}">`);
  assert.notEqual(from, -1, `no section ${id}`);
  return html.slice(from, html.indexOf('\n</section>', from));
};
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
const visible = html => html.replace(/<details class="from">[\s\S]*?<\/details>/g, ' ').replace(/<[^>]*>/g, ' ')
  .replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => ENTITIES[name]).replace(/\s+/g, ' ').trim();
const first = root => visible(sectionOf(bytes(root), 'decision'));
const answer = root => /<p class="answer \w+">\s*<a [^>]*>\S ([^<]*)<\/a>/.exec(bytes(root))[1];
const waiting = root => visible(/<p class="waiting">([\s\S]*?)<\/p>/.exec(bytes(root))[1]);
const tile = (root, name) => {
  const found = sectionOf(bytes(root), 'decision').split('<div class="tile ').find(part => part.startsWith(`${name}"`));
  assert.ok(found, `no tile ${name}`);
  return visible(`<div class="tile ${found}`);
};
// The cards of the runs, by their titles.
const cards = root => sectionOf(bytes(root), 'repair').split(/<div class="card(?: absent)?">/).slice(1)
  .map(part => ({ title: visible(/<h3>([\s\S]*?)<\/h3>/.exec(part)[1]), text: visible(part.split('<p class="note"><strong>')[0]), html: part }));
const card = (root, title) => {
  const found = cards(root).filter(one => title.test(one.title));
  assert.equal(found.length, 1, `${title}: ${cards(root).map(one => one.title).join(' | ')}`);
  return found[0].text;
};
const FIRST = /^спроба агента ?1 ?:/;
const SAME = /^той самий код/;
const repair = number => new RegExp(`^ремонт, спроба агента ?${number} ?:`);
const NOT_YET = /Рев’ю цього коду: ще не запускалося/;
const NO_REPAIR_REVIEW = /Рев’ю ремонту \(перевірка коду, не запуск\)/;
const section = root => visible(sectionOf(bytes(root), 'repair'));
const times = (text, pattern) => text.match(new RegExp(pattern, 'g'))?.length ?? 0;

const OTHER_DEFECT = /дефект іншого/;
const PASSED = /Це пройдена кваліфікація, а не дефект кандидата/;

describe('every state: recounted, the same bytes twice, and not allowed from an older page', () => {
  for (const [name, state] of Object.entries(STATES)) {
    test(name, async () => {
      const { root, older } = await state();
      assertPageCounts(root, await reviewer(root));
      const current = bytes(root);
      await writePage(root);
      assert.equal(bytes(root), current);
      // One story of the refusal, whatever was approved or run since.
      const titles = cards(root).map(one => one.title);
      assert.equal(titles.filter(title => SAME.test(title)).length, 1);
      assert.equal(titles.filter(title => FIRST.test(title)).length, 1);
      assert.equal(new Set(titles).size, titles.length, titles.join(' | '));
      assert.notEqual(older, current);
      for (const one of cards(root)) {
        if (/за новими правилами/.test(one.title)) assert.doesNotMatch(one.text, /попередні правила/, one.title);
      }
      put(page(root), older);
      const last = [3, 2, 1].find(number => { try { return Boolean(digestOf(root, number)); } catch { return false; } });
      await assert.rejects(allow(root, last), { reason: 'PAGE_MISMATCH' });
      assert.equal(bytes(root), older);
    });
  }
});

describe('what each state says', () => {
  test('the released code refused: the repair has not run and was not reviewed', async () => {
    const { root } = await refusedCheck();
    assert.match(section(root), /ремонт: ще не запускався/);
    assert.match(section(root), NO_REPAIR_REVIEW);
    assert.match(section(root), /ще не запускалося\. Тут/);
  });

  test('a known-defect review only: the reviewer passed its test, and no other code has a defect', async () => {
    const { root } = await knownOnly();
    assert.match(first(root), PASSED);
    assert.doesNotMatch(first(root), OTHER_DEFECT);
    assert.doesNotMatch(first(root), /REVIEW_FOUND_DEFECT/);
    assert.match(visible(sectionOf(bytes(root), 'review')), /перевірка самого рецензента.*кваліфікацію пройдено/);
    assert.match(section(root), NO_REPAIR_REVIEW);
  });

  test('an accepted repair without a review says so on its card', async () => {
    const { root } = await repaired();
    assert.equal(answer(root), 'Потрібне рев’ю або записане рішення без нього');
    assert.match(card(root, repair(2)), NOT_YET);
    assert.equal(times(section(root), 'ще не запускалося'), 1);
    assert.match(first(root), PASSED);
    assert.doesNotMatch(first(root), OTHER_DEFECT);
  });

  test('a valid review is named on the card of the repair', async () => {
    const { root } = await validReview();
    assert.equal(answer(root), 'Перешкод немає, рішення за людиною');
    assert.match(card(root, repair(2)), /Рев’ю, виклик ?2 ?: ✔ чинне, підтверджених дефектів немає/);
    assert.doesNotMatch(section(root), /ще не запускалося/);
    // A candidate is reviewed now: the line about the qualification is gone.
    assert.doesNotMatch(first(root), PASSED);
    assert.doesNotMatch(first(root), OTHER_DEFECT);
  });

  test('after allow and after release', async () => {
    const allowed = (await permitted()).root;
    assert.equal(answer(allowed), 'Дозволено, чекає release');
    assert.match(card(allowed, repair(2)), /виклик ?2 ?: ✔ чинне/);
    const { root } = await released();
    assert.equal(answer(root), 'Уже випущено, чинні правила виконує');
    assert.match(waiting(root), /нічого/);
    assert.match(tile(root, 'release'), /випущено після рев’ю, виклик ?2/);
    assert.match(card(root, repair(2)), /виклик ?2 ?: ✔ чинне/);
    assert.doesNotMatch(first(root), OTHER_DEFECT);
  });

  test('a repair refused once, then accepted: two repair cards', async () => {
    const { root } = await onceRefused();
    assert.equal(answer(root), 'Потрібне рев’ю або записане рішення без нього');
    assert.match(card(root, repair(2)), /REJECTED/);
    assert.doesNotMatch(card(root, repair(2)), NOT_YET);
    assert.match(card(root, repair(3)), /ACCEPTED/);
    assert.match(card(root, repair(3)), NOT_YET);
  });

  test('both remaining attempts refused: nothing to release, nothing to review, no command', async () => {
    const { root } = await bothRefused();
    assert.equal(answer(root), 'Ні: кандидата не прийнято за чинними правилами');
    assert.equal(waiting(root), 'Що чекає на людину: спроби вичерпано: рішення за людиною');
    for (const number of [2, 3]) assert.match(card(root, repair(number)), /REJECTED/);
    assert.match(section(root), /прийнятого ремонту немає і спроби вичерпано, тому рев’ювати нічого/);
    assert.doesNotMatch(section(root), /ще не запускалося/);
    assert.doesNotMatch(section(root), /Рев’ю цього коду/);
  });

  test('a confirmed defect of the accepted repair never reads as releasable', async () => {
    const { root } = await confirmed();
    assert.equal(answer(root), 'Ні: REVIEW_FOUND_DEFECT, рев’ю підтвердило дефект');
    assert.match(waiting(root), /цього кандидата випускати не можна, рішення без рев’ю тут не діє/);
    assert.match(card(root, repair(2)), /Рев’ю, виклик ?2 ?: ✖ підтверджено дефект \(REVIEW_FOUND_DEFECT\): цей код не випускають/);
    assert.doesNotMatch(card(root, repair(2)), /чинне, підтверджених дефектів немає/);
    assert.match(tile(root, 'candidate'), /рев’ю підтвердило дефект цього коду: він не випускається/);
    assert.doesNotMatch(tile(root, 'release'), /ремонт агента прийнято/);
    assert.match(tile(root, 'release'), /рев’ю підтвердило в ньому дефект: його не випускають/);
    assert.doesNotMatch(first(root), /--waive-review|review --paid|Перешкод немає|Дозволено/);
    for (const reason of [undefined, 'a test does without a review']) {
      await assert.rejects(allow(root, 2, reason), { reason: 'REVIEW_FOUND_DEFECT' }, String(reason));
    }
  });

  test('a review call without a usable answer: the card gives the reason', async () => {
    const { root } = await failedCall();
    assert.equal(answer(root), 'Потрібне рев’ю або записане рішення без нього');
    assert.match(card(root, repair(2)), /Рев’ю, виклик ?2 ?: не чинне, причина: ?REVIEW_INVALID/);
    assert.doesNotMatch(card(root, repair(2)), /підтверджених дефектів немає/);
  });

  test('a dropped finding: the card counts it and no waiver is offered', async () => {
    const { root } = await droppedCall();
    assert.match(card(root, repair(2)), /відкинуто знахідок: ?1/);
    assert.doesNotMatch(card(root, repair(2)), /✔ чинне/);
    assert.doesNotMatch(first(root), /--waive-review/);
    await assert.rejects(allow(root, 2, 'a test does without a review'), { reason: 'REVIEW_INVALID' });
  });

  test('a waiver is shown with its reason, as text only, before and after the release', async () => {
    for (const [state, where] of [[waived, 'banner'], [waivedReleased, 'release']]) {
      const { root } = await state();
      const html = bytes(root);
      assert.ok(!html.includes('<b onmouseover'), where);
      assert.ok(card(root, repair(2)).includes(`Рев’ю пропущено за рішенням людини: ${MARKUP}`), where);
      assert.doesNotMatch(card(root, repair(2)), NOT_YET);
      const shown = where === 'banner' ? sectionOf(html, 'decision').split('<div class="tiles">')[0]
        : sectionOf(html, 'decision').split('<div class="tile release">')[1];
      assert.ok(shown.includes(`Рев’ю пропущено за рішенням людини: <bdi>${SHOWN}</bdi>`), where);
    }
    // No review call was made: the note about the review of the repair gives way to the decision.
    const { root } = await waivedReleased();
    assert.doesNotMatch(section(root), NO_REPAIR_REVIEW);
  });

  test('released by a waiver, then found defective: refused, and said of the released code', async () => {
    const { root } = await foundLater();
    assert.equal(answer(root), 'Ні: REVIEW_FOUND_DEFECT, рев’ю підтвердило дефект');
    assert.match(waiting(root), /цей кандидат уже випущений, а рев’ю підтвердило в ньому дефект/);
    assert.doesNotMatch(waiting(root), /випускати не можна/);
    assert.match(card(root, repair(2)), /REVIEW_FOUND_DEFECT/);
    assert.ok(card(root, repair(2)).includes(MARKUP));
    assert.match(tile(root, 'release'), /рев’ю підтвердило дефект випущеного коду/);
    assert.match(tile(root, 'candidate'), /рев’ю підтвердило дефект цього коду/);
    for (const reason of [undefined, 'a test does without a review']) {
      await assert.rejects(allow(root, 2, reason), { reason: 'REVIEW_FOUND_DEFECT' }, String(reason));
    }
  });

  test('a new approval keeps every run in the one block, under the title of its package', async () => {
    for (const name of ['a new approval after a confirmed defect', 'a new approval after a retry']) {
      const { root } = await STATES[name]();
      assert.match(card(root, repair(2)), /інший пакет перевірки/, name);
      assert.doesNotMatch(card(root, repair(2)), /ті самі правила, що й відмова/, name);
    }
    // After the release of the repair the old code is not checked again: the refusal stays the one
    // of the earlier package, which the repair was judged under, and both are marked as earlier.
    const after = (await STATES['a new approval after the release']()).root;
    assert.match(card(after, repair(2)), /ті самі правила, що й відмова.*\(попередні правила\)/);
    assert.match(card(after, SAME), /\(попередні правила\)/);
    const { root } = await STATES['a new approval after a confirmed defect']();
    assert.match(card(root, repair(2)), /дефект підтверджено за попереднім пакетом перевірки/);
    assert.doesNotMatch(card(root, repair(2)), /✔ чинне/);
  });

  test('the defect of another candidate is named only while its release is ahead', async () => {
    const free = (await nextCandidate()).root;
    assert.equal(answer(free), 'Перешкод немає, рішення за людиною');
    assert.match(first(free), /Є підтверджений дефект іншого кандидата агента/);
    const { root } = await nextReleased();
    assert.equal(answer(root), 'Уже випущено, чинні правила виконує');
    assert.doesNotMatch(first(root), OTHER_DEFECT);
    assert.match(card(root, repair(2)), /REVIEW_FOUND_DEFECT|попереднім пакетом перевірки/);
    assert.match(card(root, repair(3)), /✔ чинне/);
  });

  test('two refused checks of one released code give one "the same code"', async () => {
    const { root } = await STATES['a new approval after the refused check']();
    assert.equal(json(join(root, 'proof', 'released', 'check-2.json')).verdict, 'REJECTED');
    assert.equal(cards(root).filter(one => SAME.test(one.title)).length, 1);
    assert.equal(cards(root).filter(one => FIRST.test(one.title)).length, 1);
  });
});

// --- what a command, a verdict and a tile may say (gate round 3) -----------------------------

const commandBlock = root => /<p class="command">([\s\S]*?)<\/p>/.exec(sectionOf(bytes(root), 'decision'))?.[1] ?? null;
const PAID = /review --paid(?! --known)/;
// The entry of the player for one attempt: its title and its verdict line, as the reader sees them.
const playerOf = (root, number) => {
  const found = sectionOf(bytes(root), 'player').split('<details name="run"')
    .filter(part => part.split('</summary>')[0].includes(`proof/executor/attempt-${number}.json`));
  assert.equal(found.length, 1, `the player of attempt ${number}`);
  return { title: visible(`<x${found[0].split('</summary>')[0]}`), verdict: visible(/<p>вердикт:[\s\S]*?<\/p>/.exec(found[0])[0]) };
};
const head = (root, title) => {
  const found = cards(root).filter(one => title.test(one.title));
  assert.equal(found.length, 1, String(title));
  return visible(/<p class="big">[\s\S]*?<\/p>/.exec(found[0].html)[0]);
};
const marked = (root, number, mark) => {
  for (const shown of [head(root, repair(number)), playerOf(root, number).title, playerOf(root, number).verdict]) {
    assert.match(shown, /ACCEPTED/);
    if (mark) assert.match(shown, mark);
    else assert.doesNotMatch(shown, /рев’ю/);
  }
};

describe('no command where the engine would refuse it', () => {
  test('control: with nothing in the way the command is printed, and the paid review is offered', async () => {
    const { root } = await repaired();
    assert.match(commandBlock(root), /allow/);
    assert.match(waiting(root), PAID);
  });

  test('a dropped finding: no command block, the paid review is what remains', async () => {
    const { root } = await droppedCall();
    assert.equal(commandBlock(root), null);
    assert.match(waiting(root), PAID);
    assert.doesNotMatch(first(root), /--waive-review/);
  });

  test('findings that wait: no command block, the free replay is named', async () => {
    const { root } = await pendingFinding();
    assert.equal(json(join(root, 'proof', 'review', 'call-2.json')).findings[0].outcome, 'NOT_REPEATED');
    assert.equal(commandBlock(root), null);
    assert.match(waiting(root), /review --replay/);
    assert.doesNotMatch(waiting(root), PAID);
  });

  test('a call without a readable cost: no paid review, the decision of the human remains', async () => {
    const { root } = await unreadableCost();
    assert.doesNotMatch(first(root), PAID);
    assert.match(waiting(root), /COST_UNKNOWN.*--waive-review/);
    assert.match(commandBlock(root), /--waive-review/);
    await assert.rejects(reviewOf(root, 2), { reason: 'COST_UNKNOWN' });
  });

  test('the sealed calls used up: no paid review', async () => {
    const { root } = await usedUp();
    assert.doesNotMatch(first(root), PAID);
    assert.match(waiting(root), /ATTEMPTS_EXHAUSTED.*--waive-review/);
    assert.match(commandBlock(root), /--waive-review/);
  });

  test('a dropped finding and the calls used up: neither a review nor a waiver nor a command', async () => {
    const { root } = await droppedUsedUp();
    assert.equal(commandBlock(root), null);
    assert.match(waiting(root), /ATTEMPTS_EXHAUSTED/);
    assert.doesNotMatch(first(root), /review --paid|--waive-review/);
  });
});

describe('ACCEPTED never stands alone for a repair that the review did not pass', () => {
  for (const [name, state, mark] of [
    ['a confirmed defect', confirmed, /✖ ?рев’ю: дефект(?! за попереднім)/],
    ['a confirmed defect of an earlier package', approvedAnew('confirmed', confirmed), /✖ ?рев’ю: дефект за попереднім пакетом/],
    ['no review yet', repaired, /без чинного рев’ю/],
    ['a dropped finding', droppedCall, /без чинного рев’ю/],
    ['a call that failed', failedCall, /без чинного рев’ю/],
    ['a waiver', waived, /без рев’ю: рішення людини/],
    ['a release by a waiver', waivedReleased, /без рев’ю: рішення людини/],
    ['a valid review', validReview, null],
    ['released after its review', released, null]
  ]) {
    test(`${name}: on the card, in the title of the player and on its verdict line`, async () => {
      marked((await state()).root, 2, mark);
    });
  }

  test('a refused attempt carries no mark of a review', async () => {
    const { root } = await onceRefused();
    assert.doesNotMatch(head(root, repair(2)), /рев’ю/);
    assert.doesNotMatch(playerOf(root, 2).title, /рев’ю/);
    marked(root, 3, /без чинного рев’ю/);
  });
});

describe('the rest of round 3', () => {
  test('released code later found defective reads as released, with its date', async () => {
    const { root } = await foundLater();
    const date = json(join(root, 'released', 'release-2.json')).releasedAt.slice(0, 10);
    assert.match(tile(root, 'candidate'), new RegExp(`його вже випущено ?${date}`));
    assert.doesNotMatch(tile(root, 'candidate'), /не випускається/);
    assert.match(card(root, repair(2)), new RegExp(`це вже після релізу, код випущено ?${date}`));
    assert.doesNotMatch(card(root, repair(2)), /цей код не випускають/);
    assert.match(tile(root, 'release'), /пізніше, після релізу/);
    const before = (await confirmed()).root;
    assert.match(tile(before, 'candidate'), /не випускається/);
    assert.doesNotMatch(tile(before, 'candidate'), /вже випущено/);
  });

  test('after a new approval the old refusal is not titled as new rules, and its case is still drawn', async () => {
    const { root } = await STATES['a new approval after the release']();
    assert.match(card(root, SAME), /^той самий код: перевірка, що його відхилила/);
    const html = sectionOf(bytes(root), 'repair');
    const drawn = html.slice(html.indexOf('Випадок, на якому'));
    assert.match(drawn, /<svg /);
    assert.doesNotMatch(visible(drawn.split('Змінені рядки')[0]), /\{"accepted"/);
  });

  test('a review that already counts is not asked for again', async () => {
    const counted = (await STATES['a new approval after a valid review']()).root;
    assert.equal(answer(counted), 'Поки ні: вердикт лише за попередніми правилами');
    assert.match(waiting(counted), /записане рев’ю цього коду рахується, нове не потрібне/);
    assert.doesNotMatch(waiting(counted), PAID);
    const lacking = (await STATES['a new approval before any review']()).root;
    assert.match(waiting(lacking), PAID);
  });

  test('the money tile puts no space before a comma between two versions', async () => {
    const { root } = await released();
    const raw = sectionOf(bytes(root), 'decision').split('<div class="tile money">')[1].split('<details class="from">')[0];
    const text = raw.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');
    assert.match(text, /версії 1, вимога версії 2/);
    assert.doesNotMatch(text, /\s,/);
  });

  test('a waiver reason with line separators comes out as text', async () => {
    const { root } = await separators();
    assert.equal(json(join(root, 'permits', 'release.json')).review.waived, 'one\u2028two\u2029three');
    assert.ok(!/[\u2028\u2029]/.test(bytes(root)), 'a raw separator is on the page');
    assert.match(card(root, repair(2)), /рішенням людини: one.+two.+three/);
  });
});

describe('the recount refuses a command that the records do not allow', () => {
  // A copy whose builder prints the command in every state of a review: the bytes on disk are its
  // own, so only the recount of the real engine's `allow` can notice.
  for (const [name, state] of Object.entries({ 'a dropped finding': droppedCall, 'findings that wait': pendingFinding })) {
    test(`${name}: allow answers PAGE_MISMATCH`, async () => {
      const { root } = await state();
      assertPageCounts(root, await reviewer(root));
      replaceOnce(join(root, 'lib', 'page.mjs'),
        "(found.state === 'review' && !found.review.dropped.length && !found.review.pending)", "found.state === 'review'");
      await approve(root, 'factory');
      const engine = file => import(pathToFileURL(join(root, 'lib', file)).href);
      await (await engine('page.mjs')).writePage(root);
      assert.match(commandBlock(root), /allow/);
      const { allowRelease: ofCopy } = await engine('release.mjs');
      await assert.rejects(ofCopy(root, { candidateDigest: digestOf(root, 2), by: 'Owner' }, { contained: null }),
        { reason: 'PAGE_MISMATCH' });
    });
  }
});

// --- the page asks of a review and of a permission what the commands ask --------------------------

// The reviewer is set up otherwise (one finding fewer is taken) and the files are approved anew.
// The model and effort stay. A third attempt gives the same code a current verdict again.
async function otherReviewer(root) {
  changeJson(join(root, 'pack', 'policy.json'), policy => { policy.review.maxFindings = 4; });
  assert.ok((await renew(root)).passed);
  await series(root, [launchOf(FIXED)]);
  await writePage(root);
}
const builtAlways = async (root, find, replace) => {
  replaceOnce(join(root, 'lib', 'page.mjs'), find, replace);
  await approve(root, 'factory');
  await (await import(pathToFileURL(join(root, 'lib', 'page.mjs')).href)).writePage(root);
};

describe('a review counts only for the whole setup of the reviewer', () => {
  test('control: with the setup unchanged the repair is free', async () => {
    const { root } = await validReview();
    assert.equal(answer(root), 'Перешкод немає, рішення за людиною');
  });

  test('another instruction of the reviewer: the page asks for a review, as allow does', async () => {
    const { root } = await validReview();
    await otherReviewer(root);
    assertPageCounts(root, await reviewer(root));
    assert.equal(answer(root), 'Потрібне рев’ю або записане рішення без нього');
    assert.match(card(root, repair(2)), /не чинне|без чинного рев’ю/);
    await assert.rejects(allow(root, 2), { reason: 'REVIEW_MISSING' });
  });

  test('a permission that names a call which is no valid review is not shown as permitted', async () => {
    const { root } = await permitted();
    assert.equal(answer(root), 'Дозволено, чекає release');
    changeJson(join(root, 'proof', 'review', 'call-2.json'), r => { r.result = null; r.reason = 'REVIEW_INVALID'; });
    await writePage(root);
    assertPageCounts(root, await reviewer(root));
    assert.notEqual(answer(root), 'Дозволено, чекає release');
  });

  test('the recount refuses a builder that looks at the model and effort only', async () => {
    const { root } = await validReview();
    await otherReviewer(root);
    const digest = await reviewer(root);
    await builtAlways(root, 'reviewer !== null && record.data.reviewerDigest === reviewer',
      'record.data.reviewer.model === policy.data.review.model && record.data.reviewer.effort === policy.data.review.effort');
    assert.throws(() => assertPageCounts(root, digest), { reason: 'PAGE_MISMATCH' });
  });
});

// A waiver is recorded, then a review call keeps no finding of what the reviewer wrote.
const waivedThenDropped = world('waived-then-dropped', repaired, async root => {
  await permit(root, 2, 'a test does without a review');
  const [request, existing] = WRONG_FINDING.input;
  await reviewOf(root, 2, { findings: [{ ...WRONG_FINDING, input: [{ ...request, title: 'R1\u200b' }, existing] }] });
});

describe('a permission whose ground is gone is not shown as permitted', () => {
  test('a finding dropped after the waiver: a review is asked for, and release refuses', async () => {
    const { root } = await waivedThenDropped();
    assertPageCounts(root, await reviewer(root));
    assert.equal(answer(root), 'Потрібне рев’ю або записане рішення без нього');
    assert.equal(commandBlock(root), null);
    await assert.rejects(releaseOf(root, 2), { reason: 'REVIEW_INVALID' });
  });

  test('the recount refuses a builder that keeps such a permission', async () => {
    const { root } = await waivedThenDropped();
    const digest = await reviewer(root);
    await builtAlways(root, '&& permission.data.candidateDigest === digest &&\n    stands(permission.data.review, review);',
      '&& permission.data.candidateDigest === digest;');
    assert.throws(() => assertPageCounts(root, digest), { reason: 'PAGE_MISMATCH' });
  });
});

// The approvals section and the run cards name a permission only as far as it still stands.
describe('a permission that no longer stands is called valid in no place', () => {
  const approvals = root => visible(sectionOf(bytes(root), 'approvals'));
  const VALID = /дозвіл \(чинний для кандидата\)/;
  const NOT_VALID = /дозвіл \(не чинний для кандидата\)/;
  const WAIVER = /Рев’ю пропущено за рішенням людини/;

  test('control: a waiver in force is valid in the approvals and shown on the card', async () => {
    const { root } = await waived();
    assert.match(approvals(root), VALID);
    assert.match(card(root, repair(2)), WAIVER);
  });

  test('a finding dropped after the waiver: not valid, and the card shows no decision in force', async () => {
    const { root } = await waivedThenDropped();
    assert.match(approvals(root), NOT_VALID);
    assert.doesNotMatch(approvals(root), VALID);
    assert.doesNotMatch(card(root, repair(2)), WAIVER);
    assert.doesNotMatch(card(root, repair(2)), /без рев’ю: рішення людини/);
  });

  // The setup of the reviewer changes in the engine alone, so the control digest, which the
  // permission names, stays: only the reviewer digest says that the call is no longer a review.
  test('another setup of the reviewer under the same rules: the named call is no valid permission', async () => {
    const { root } = await permitted();
    assert.match(approvals(root), VALID);
    replaceOnce(join(root, 'lib', 'executor.mjs'), "'You review one candidate against a requirement.',",
      "'You review one candidate against one requirement.',");
    await approve(root, 'factory');
    const copy = name => import(pathToFileURL(join(root, 'lib', name)).href);
    await (await copy('page.mjs')).writePage(root);
    assert.match(approvals(root), NOT_VALID);
    assert.doesNotMatch(approvals(root), VALID);
    assert.notEqual(answer(root), 'Дозволено, чекає release');
  });

  for (const [name, waiver] of [['null', null], ['an empty text', ''], ['only spaces', '   ']]) {
    test(`a damaged permission whose waiver is ${name} does not stand, on the page and in the recount`, async () => {
      const { root } = await waived();
      changeJson(join(root, 'permits', 'release.json'), p => { p.review = { waived: waiver }; });
      await writePage(root);
      assertPageCounts(root, await reviewer(root));
      assert.notEqual(answer(root), 'Дозволено, чекає release');
      assert.match(approvals(root), NOT_VALID);
      assert.match(approvals(root), /запис про рев’ю пошкоджений/);
      assert.doesNotMatch(card(root, repair(2)), WAIVER);
      await assert.rejects(releaseOf(root, 2), { reason: 'PERMISSION_INVALID' });
    });
  }

  test('the recount refuses a builder that lets an empty waiver stand', async () => {
    const { root } = await waived();
    changeJson(join(root, 'permits', 'release.json'), p => { p.review = { waived: '' }; });
    const digest = await reviewer(root);
    await builtAlways(root, "? typeof given.waived === 'string' && given.waived.trim() !== '' && dropped.length === 0", '? dropped.length === 0');
    assert.throws(() => assertPageCounts(root, digest), { reason: 'PAGE_MISMATCH' });
  });
});

// The same bytes pass the check before a given time and are refused after it. Only so can the
// engine's own commands put a refusal under the same rules after a permission: the checker gives
// steady code the same verdict, and `check` of a candidate writes no record that the page reads.
// The clock is read in a form that rule S3 does not name. The margin is what attempt 2 and `allow`
// may take; a slower run fails the assertions below.
const turning = at => `${FIXED.replace('export function decideBooking(', 'function real(')}
export function decideBooking(request, existing) {
  return performance.timeOrigin + performance.now() < ${at} ? real(request, existing) : { accepted: true, reason: null, conflictIds: [] };
}
`;
const refusedAfterPermission = world('refused-after-permission', knownOnly, async root => {
  const at = Date.now() + 20_000;
  await series(root, [launchOf(turning(at))]);
  assert.equal(json(attemptFile(root, 2)).verdict, 'ACCEPTED');
  await permit(root, 2, 'a test does without a review');
  assert.ok(Date.now() < at, 'the permission came after the time at which the code turns');
  await new Promise(done => setTimeout(done, at - Date.now() + 100));
  // The human approves the same package again, which lifts the stop after an accepted attempt.
  await approve(root);
  await series(root, [launchOf(turning(at))]);
  assert.equal(digestOf(root, 3), digestOf(root, 2));
  assert.equal(json(attemptFile(root, 3)).verdict, 'REJECTED');
});
const refusedAndAltered = world('refused-and-altered', refusedAfterPermission, async root => {
  const file = join(root, 'released', 'booking.mjs');
  put(file, `${read(file)}// changed after the release\n`);
});
// A sealed engine file changes and nobody approves it; the permission stays on disk.
const staleEngine = world('stale-engine', waived, async root => {
  replaceOnce(join(root, 'lib', 'executor.mjs'), "'You review one candidate against a requirement.',",
    "'You review one candidate against one requirement.',");
});
const waivedThenDefect = world('waived-then-defect', waived, root => reviewOf(root, 2, { findings: [WRONG_FINDING] }));

describe('the page calls a permission in force only where the gate would use it', () => {
  const approvals = root => visible(sectionOf(bytes(root), 'approvals'));
  const VALID = /дозвіл \(чинний для кандидата\)/;
  const NOT_VALID = /дозвіл \(не чинний для кандидата\)/;
  const WAIVER = /Рев’ю пропущено за рішенням людини/;
  const BY_DECISION = /без рев’ю: рішення людини/;
  const recountedTwice = async root => {
    assertPageCounts(root, await reviewer(root));
    const current = bytes(root);
    await writePage(root);
    assert.equal(bytes(root), current);
  };
  const notInForce = (root, numbers) => {
    assert.ok(json(join(root, 'permits', 'release.json')).review.waived, 'the permission is still on disk');
    assert.match(approvals(root), NOT_VALID);
    assert.doesNotMatch(approvals(root), VALID);
    assert.notEqual(answer(root), 'Дозволено, чекає release');
    for (const number of numbers) {
      assert.doesNotMatch(card(root, repair(number)), WAIVER, `attempt ${number}`);
      assert.doesNotMatch(head(root, repair(number)), BY_DECISION, `attempt ${number}`);
    }
  };

  test('control: a waiver in force is shown as in force, and release takes it', async () => {
    const { root } = await waived();
    await recountedTwice(root);
    assert.equal(answer(root), 'Дозволено, чекає release');
    assert.match(approvals(root), VALID);
    assert.match(card(root, repair(2)), WAIVER);
    assert.match(head(root, repair(2)), BY_DECISION);
    assert.equal((await releaseOf(root, 2)).number, 2);
  });

  for (const [name, state, numbers, expected] of [
    ['a candidate refused after its permission', refusedAfterPermission, [2, 3],
      { reason: 'NOT_ACCEPTED', message: /a record of this candidate under the current rules says COUNTEREXAMPLE/ }],
    ['the same with other files in released/', refusedAndAltered, [2, 3],
      { reason: 'NOT_ACCEPTED', message: /a record of this candidate under the current rules says COUNTEREXAMPLE/ }],
    ['a stale engine approval', staleEngine, [2], { reason: 'CONFIG_REVIEW_STALE' }],
    ['a waiver and a later confirmed defect', waivedThenDefect, [2], { reason: 'REVIEW_FOUND_DEFECT' }]
  ]) {
    test(`${name}: neither the approvals nor a card says so, and release refuses`, async () => {
      const { root } = await state();
      await recountedTwice(root);
      notInForce(root, numbers);
      await assert.rejects(releaseOf(root, 2), expected);
    });
  }
});

// A later candidate with the defect of the reviewed one: it was not reviewed itself.
const sameDefect = world('same-defect', approvedAnew('before-same', confirmed),
  root => series(root, [launchOf(`${WRONG}// one more line\n`)]));

describe('a candidate refused through a note on the record of another one', () => {
  const BY_NOTE = /Відхилено за знахідкою рев’ю іншого кандидата, виклик ?2/;

  test('its card names the review call, and not that no review ran', async () => {
    const { root } = await sameDefect();
    assert.match(card(root, repair(3)), NOT_YET);
    assert.doesNotMatch(card(root, repair(3)), BY_NOTE);
    await assert.rejects(permit(root, 3, 'a test does without a review'), { reason: 'REVIEW_FOUND_DEFECT' });
    await writePage(root);
    assertPageCounts(root, await reviewer(root));
    assert.match(card(root, repair(3)), BY_NOTE);
    assert.doesNotMatch(card(root, repair(3)), NOT_YET);
    // The card of the candidate that holds the finding has its own review line only.
    assert.doesNotMatch(card(root, repair(2)), BY_NOTE);
  });
});
