// A small software factory: one sealed requirement, an agent that writes a candidate, an
// independent check, and a human who decides about the release.
//
// Verdicts, set by the controller only:
//   ACCEPTED    every required check passed for exactly these bytes
//   REJECTED    a confirmed counterexample or a breached rule
//   NOT_EARNED  no valid evidence; a reason code says why
// Fail closed: a missing or unreadable input, a failed lookup, an unknown cost or a check
// that did not run is a refusal, never a pass.
//
// node factory.mjs <command>                          who
//   approve --by "<name>"                             human: the control package
//   approve --factory --by "<name>"                   human: the engine
//   check [--adapter <name>] <candidate folder>       anyone; another adapter needs a container
//   demo | drills | qualify | evidence                anyone, no model, no network
//   price                                             anyone: cost per accepted change
//   page                                              anyone: build summary.html from the records
//   execute --rehearsal                               the real CLI without a login, free
//   execute --paid                                    human, costs money
//   review --paid --known-defect | <report.json>      human, costs money: one call
//   review --replay                                   anyone: the recorded findings again, no model
//   trace <requirement id>                            anyone: from the requirement to the release
//   allow <candidate digest> --by "<name>"            human
//         [--waive-review "<reason>"]                 release without a valid review
//   release <report.json>                             human
//
// Exit codes: 0 done as expected; 1 REJECTED or not as expected; 2 usage; 3 NOT_EARNED or refused.
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanText, isHex, oneLine, toRefusal, writeApproval } from './lib/control.mjs';
import { runDemo } from './lib/check.mjs';
import { runDrills } from './lib/drills.mjs';
import { price, publishEvidence } from './lib/evidence.mjs';
import { rehearse, runSeries } from './lib/executor.mjs';
import { replay, runReview, trace } from './lib/review.mjs';
import { checkAs } from './lib/gates.mjs';
import { qualify } from './lib/qualify.mjs';
import { writePage } from './lib/page.mjs';
import { allowRelease, release } from './lib/release.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const EXIT = { ACCEPTED: 0, REJECTED: 1, NOT_EARNED: 3 };
const short = digest => digest ? digest.slice(0, 12) : '-';
const shown = path => relative(process.cwd(), path) || '.';

function line(report) {
  const groups = report.groups.map(group => `${group.name} ${group.passed ?? '?'}/${group.total}`);
  const found = [...report.failedChecks, ...report.breaches.map(breach => `${breach.rule}:line ${breach.line}`)];
  return [report.verdict.padEnd(10), report.reason ?? '-', `candidate ${short(report.candidateDigest)}`,
    `control ${short(report.controlDigest)}`, ...groups, ...found].join('  ');
}

function print(report, reportPath) {
  console.log(line(report));
  if (report.detail) console.log(`  detail     ${report.detail}`);
  console.log(`  candidate  ${report.candidateDigest ?? '-'}\n  control    ${report.controlDigest ?? '-'}`);
  console.log(`  report     ${shown(reportPath)}`);
}

function printDrills(result) {
  for (const drill of result.drills) {
    const off = drill.without ? `  switched off: ${drill.without.observed}` : '';
    const status = drill.status === 'not-run-here' ? 'NOT RUN HERE' : drill.status;
    console.log(`${drill.id.padEnd(4)}  ${drill.principles.join(',') || '-'}  expected ${drill.expected}  observed ${drill.observed}  ${status}${off}`);
  }
  console.log(`passed ${result.passed} of ${result.total}, not run here ${result.notRun}`);
}

function printQualification({ repeats, passed, versions, kept }) {
  for (const { name, adapter, expected, observed, differing } of versions) {
    const [first] = observed;
    const seen = first ? `observed ${first.reason ?? first.verdict}  repeats ${repeats}, differing ${differing}` : 'NOT RUN HERE';
    console.log(`${(adapter ? `${name} (${adapter})` : name).padEnd(14)}  expected ${expected.reason ?? expected.verdict}  ${seen}`);
  }
  const absent = versions.filter(version => version.status === 'not-run-here').length;
  const left = absent ? `  (${absent} ${absent === 1 ? 'version' : 'versions'} NOT RUN HERE)` : '';
  console.log(`qualification ${passed ? 'passed' : 'FAILED  QUALIFICATION_FAILED'}${left}`);
  if (kept) console.log('  proof/qualification.json holds what did not run here for these files; it is not overwritten');
}

// Set by a paid command when it wrote a record.
let wrote = false;

// Findings are text of the reviewer: each value is printed cleaned, on one line.
const printFinding = found => console.log(`  ${found.outcome}  rule ${cleanText(found.rule, 20).replaceAll('\n', ' ')}  input ${cleanText(JSON.stringify(found.input), 300)}\n`
  + `    reviewer expects ${cleanText(JSON.stringify(found.expected), 200)}\n    reference gives  ${cleanText(JSON.stringify(found.reference), 200)}\n`
  + `    candidate gives  ${cleanText(JSON.stringify(found.candidate), 200)}\n`
  + `    reviewer says: ${cleanText(found.why, 300).replaceAll('\n', ' ')}\n    controller says: ${cleanText(found.note, 200)}`);

// Each command takes the arguments after its name and returns an exit code; null means wrong usage.
const COMMANDS = {
  async approve(args) {
    const kind = args[0] === '--factory' ? 'factory' : 'control';
    const [flag, by, ...rest] = kind === 'factory' ? args.slice(1) : args;
    if (flag !== '--by' || by === undefined || rest.length) return null;
    const approval = await writeApproval(root, { by, kind });
    const file = kind === 'factory' ? 'factory-approval.json' : 'approval.json';
    console.log(`APPROVED  ${kind} ${approval[`${kind}Digest`]}\n  files    ${Object.keys(approval.files).length}\n  written  permits/${file}`);
    return 0;
  },
  async check(args) {
    const named = args[0] === '--adapter';
    const [folder, ...rest] = named ? args.slice(2) : args;
    if (folder === undefined || rest.length) return null;
    const { report, reportPath } = await checkAs({ root, source: folder, role: 'external', adapter: named ? args[1] : 'node' });
    print(report, reportPath);
    return EXIT[report.verdict];
  },
  async demo(rest) {
    if (rest.length) return null;
    const { results, ok } = await runDemo(root);
    for (const result of results) {
      console.log(`# ${result.version}${result.expected ? '' : ': NOT AS EXPECTED'}`);
      print(result.report, result.reportPath);
    }
    return ok ? 0 : 1;
  },
  async drills(rest) {
    if (rest.length) return null;
    const result = await runDrills(root);
    printDrills(result);
    return result.failed === 0 ? 0 : 1;
  },
  async qualify(rest) {
    if (rest.length) return null;
    const record = await qualify(root);
    printQualification(record);
    return record.passed ? 0 : 1;
  },
  async evidence(rest) {
    if (rest.length) return null;
    const { agreed, publication, demo, drills, qualification, released, written } = await publishEvidence(root);
    for (const result of demo.results) console.log(line(result.report));
    printDrills(drills);
    printQualification(qualification);
    // A container that cannot be had here is a line not run, not a failure of the released code.
    const absent = released?.reason === 'ISOLATION_UNAVAILABLE';
    if (released) {
      console.log(`# released code under the current rules\n${absent ? `NOT RUN HERE  ${released.reason}  ${released.detail}` : line(released)}`);
    }
    const left = [...drills.drills.filter(drill => drill.status === 'not-run-here').map(drill => drill.id),
      ...qualification.versions.filter(version => version.status === 'not-run-here').map(version => `version ${version.name}`),
      ...(absent ? ['the released code'] : [])];
    if (left.length) console.log(`not run here: ${left.join(', ')}`);
    if (publication === 'written') console.log(`written: ${written.join(', ')}`);
    else if (publication === 'kept') {
      console.log('KEPT: the published results of these files');
      // A new check of the released code is written even then.
      if (released?.written) console.log(`written: proof/released/check-${released.check}.json`);
    }
    else {
      console.log(`NOT PUBLISHED: ${agreed ? 'something could not run here, and proof/ holds no passed results of these files'
        : 'the demo, a drill or the qualification is not as expected'}`);
    }
    return publication !== 'removed' && (absent || released?.verdict !== 'NOT_EARNED') ? 0 : 1;
  },
  async page(rest) {
    if (rest.length) return null;
    console.log(`PAGE  ${shown(await writePage(root))}`);
    return 0;
  },
  async price(rest) {
    if (rest.length) return null;
    const { usd, reason, totalUsd, accepted, calls, reviews } = price(root);
    console.log(`price per accepted change: ${reason ? `не визначено  ${reason}` : `${usd.toFixed(4)} USD`}`);
    console.log(`  paid calls ${calls} (reviews ${reviews}), spent ${totalUsd === null ? 'unknown' : `${totalUsd.toFixed(4)} USD`}, accepted changes ${accepted}`);
    return 0;
  },
  async execute([mode, ...rest]) {
    if (rest.length) return null;
    if (mode === '--rehearsal') {
      let ok = true;
      for (const role of ['executor', 'reviewer']) {
        const result = await rehearse({ root, role });
        ok &&= result.ok;
        console.log(`${result.ok ? 'REHEARSAL OK' : 'REHEARSAL FAILED'}  ${result.reason ?? 'the CLI reported success'}  (${role})${result.detail ? `  ${result.detail}` : ''}`);
        if (result.answer) console.log(`  CLI answered  ${result.answer}`);
        if (result.costUsd) console.log(`  A COST WAS REPORTED  ${result.costUsd} USD, and no ledger holds it`);
        if (result.stderr) console.log(result.stderr);
      }
      return ok ? 0 : 1;
    }
    if (mode !== '--paid') return null;
    const { attempts, refusal, stderr, released } = await runSeries({ root });
    if (released) console.log(`released code under the current rules, proof/released/check-${released.check}.json\n${line(released)}`);
    for (const record of attempts) {
      console.log(`attempt ${record.attempt}  cost ${record.executor.costUsd ?? 'unknown'} USD`);
      console.log(line(record));
      // In full, because \`allow\` takes the whole digest.
      console.log(`  candidate  ${record.candidateDigest ?? '-'}`);
      console.log(`  report     ${shown(join(root, 'proof', 'executor', `attempt-${record.attempt}.json`))}`);
    }
    wrote = attempts.length > 0 || Boolean(released);
    if (stderr) console.log(stderr);
    if (refusal) console.log(`STOPPED BY THE CONTROLLER  ${refusal.reason}  ${refusal.detail}`);
    const last = attempts.at(-1);
    return last ? EXIT[last.verdict] : 3;
  },
  async review([mode, target, ...rest]) {
    if (rest.length) return null;
    if (mode === '--replay') {
      if (target !== undefined) return null;
      const { calls, apart, repeated, first, settled, same } = await replay(root);
      for (const call of calls) {
        const found = !call.same ? 'OTHER OUTCOMES' : call.first ? 'repeated for the first time' : 'same outcomes';
        console.log(`call ${call.call}  ${oneLine(call.kind ?? '-')}  ${oneLine(call.result ?? call.reason ?? 'unfinished')}  ${found}`);
        call.findings.forEach(printFinding);
      }
      if (apart) console.log(`not repeated: ${apart} records that are unfinished, of another version of the requirement or of an earlier known defect`);
      console.log(`repeated findings: ${repeated}`);
      if (first) console.log(`repeated for the first time: ${first}, written to ${settled.map(number => `proof/review/call-${number}.json`).join(' ')}`);
      wrote = settled.length > 0;
      if (!same) {
        console.log('REPLAY  another outcome than the recorded one');
        return 1;
      }
      // With nothing compared, nothing was shown to be the same.
      console.log(repeated ? 'REPLAY  the recorded reproductions give the same outcomes'
        : first ? 'REPLAY  repeated for the first time, nothing to compare with' : 'REPLAY  NOTHING TO REPEAT: no record holds a finding');
      return repeated ? 0 : 3;
    }
    if (mode !== '--paid' || target === undefined) return null;
    const knownDefect = target === '--known-defect';
    const { number, record, stderr } = await runReview({ root, ...(knownDefect ? { knownDefect } : { report: target }) });
    wrote = true;
    console.log(`review call ${number}  ${record.kind}  cost ${record.reviewer.costUsd ?? `not readable, counted as ${record.reviewer.countedUsd ?? 'unknown'}`} USD`);
    record.findings.forEach(printFinding);
    for (const risk of record.risks) console.log(`  risk  ${cleanText(risk, 300).replaceAll('\n', ' ')}`);
    console.log(`  candidate  ${record.candidateDigest}\n  written    proof/review/call-${number}.json`);
    if (record.dropped) console.log(`  dropped    ${record.dropped} findings were not kept`);
    if (record.detail) console.log(`  detail     ${oneLine(record.detail)}`);
    if (record.answerFile) console.log(`  answer     ${record.answerFile} (not committed)`);
    if (stderr) console.log(stderr);
    console.log(`${record.result ?? 'NOT_EARNED'}${record.result ? '' : `  ${record.reason}`}`);
    if (record.result === null) return 3;
    return record.reason === null ? 0 : 1;
  },
  async trace([requirement, ...rest]) {
    if (requirement === undefined || rest.length) return null;
    const { lines, status, missing, broken } = await trace(root, requirement);
    for (const text of lines) console.log(text);
    if (status === 'COMPLETE') {
      console.log('TRACE COMPLETE');
      return 0;
    }
    console.log(status === 'BROKEN' ? 'TRACE BROKEN  TRACE_BROKEN' : 'TRACE INCOMPLETE  (code TRACE_BROKEN: links are missing, listed below)');
    for (const what of broken) console.log(`  contradicts  ${what}`);
    for (const what of missing) console.log(`  missing      ${what}`);
    return 3;
  },
  async allow([candidateDigest, flag, by, ...rest]) {
    const [waiver, waived, ...more] = rest;
    if (!isHex(candidateDigest) || flag !== '--by' || by === undefined || more.length ||
      (waiver !== undefined && (waiver !== '--waive-review' || waived === undefined))) return null;
    const permission = await allowRelease(root, { candidateDigest, by, waived });
    console.log(`ALLOWED  candidate ${permission.candidateDigest}\n  written  permits/release.json`);
    console.log(permission.review.waived === undefined ? `  review   call ${permission.review.call}`
      : `  review   skipped by the decision of a human: ${cleanText(permission.review.waived)}`);
    if (permission.waiverUnused) console.log('  note     there is a valid review, so the waiver was not needed and is not recorded');
    (permission.disputed ?? []).forEach(printFinding);
    for (const { call, count } of permission.dropped ?? []) console.log(`  dropped  review call ${call}: ${count} findings were not kept`);
    for (const { call, reason, detail, answerFile } of permission.unusable ?? []) {
      console.log(`  review   call ${call} ended without a result: ${oneLine(reason ?? 'unfinished')}${
        detail ? ` (${oneLine(detail)})` : ''}${answerFile ? `, answer ${oneLine(answerFile)}` : ''}`);
    }
    for (const risk of permission.risks ?? []) console.log(`  risk     ${cleanText(risk, 300).replaceAll('\n', ' ')}`);
    if (permission.unshown) console.log('  note     the page shows no verdict of this candidate under the current rules');
    if (permission.unearned) console.log(`  note     the newest record of this candidate says NOT_EARNED ${cleanText(permission.unearned)}`);
    if (permission.altered) console.log('  note     the files in released/ differ from the last release');
    return 0;
  },
  async release([report, ...rest]) {
    if (report === undefined || rest.length) return null;
    const { number, record } = await release(root, report);
    console.log(`RELEASED  candidate ${record.candidateDigest}\n  written  released/release-${number}.json`);
    if (record.review.waived !== undefined) console.log(`  review   skipped by the decision of a human: ${cleanText(record.review.waived)}`);
    return 0;
  }
};

const USAGE = `usage: node factory.mjs <command>
  approve [--factory] --by "<name>"
  check [--adapter <name>] <candidate folder>
  demo
  drills
  qualify
  evidence
  price
  page
  execute --rehearsal | --paid
  review --replay | --paid --known-defect | --paid <report.json>
  trace <requirement id>
  allow <candidate digest> --by "<name>" [--waive-review "<reason>"]
  release <report.json>`;

// These write a committed record, so the page is built again after them. Never after a refusal
// of any command: the permission rests on what the page showed, so a command repeated must not
// meet a page the human has not read.
const WRITES = ['approve', 'qualify', 'evidence', 'allow', 'release'];
// These two refusals of `allow` are about the page itself and say what to do.
const PAGE_REFUSALS = ['PAGE_MISSING', 'PAGE_MISMATCH'];

const [name, ...rest] = process.argv.slice(2);
let usage = false;
let refused = false;
try {
  const code = Object.hasOwn(COMMANDS, name ?? '') ? await COMMANDS[name](rest) : null;
  usage = code === null;
  if (usage) console.error(USAGE);
  process.exitCode = code ?? 2;
} catch (error) {
  const refusal = toRefusal(error);
  console.error(`NOT_EARNED  ${refusal.reason}  ${cleanText(refusal.detail)}`);
  refused = true;
  if (name === 'allow' && PAGE_REFUSALS.includes(refusal.reason)) {
    console.error('  this call permitted nothing; run: page, read the page, then repeat allow');
  }
  process.exitCode = 3;
}
if (!usage && !refused && (WRITES.includes(name) || wrote)) {
  try {
    await writePage(root);
  } catch (error) {
    console.error(`PAGE NOT REBUILT  ${toRefusal(error).reason}  records already written are not affected; run: page`);
  }
}
