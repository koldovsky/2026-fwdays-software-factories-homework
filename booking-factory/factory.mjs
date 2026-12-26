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
//   check <candidate folder>                          anyone
//   demo | drills | qualify | evidence                anyone, no model, no network
//   price                                             anyone: cost per accepted change
//   execute --rehearsal                               the real CLI without a login, free
//   execute --paid                                    human, costs money
//   allow <candidate digest> --by "<name>"            human
//   release <report.json>                             human
//
// Exit codes: 0 done as expected; 1 REJECTED or not as expected; 2 usage; 3 NOT_EARNED or refused.
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanText, isHex, toRefusal, writeApproval } from './lib/control.mjs';
import { checkCandidate, runDemo } from './lib/check.mjs';
import { runDrills } from './lib/drills.mjs';
import { price, publishEvidence } from './lib/evidence.mjs';
import { rehearse, runSeries } from './lib/executor.mjs';
import { qualify } from './lib/qualify.mjs';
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
    console.log(`${drill.id.padEnd(4)}  ${drill.principles.join(',') || '-'}  expected ${drill.expected}  observed ${drill.observed}  ${drill.status}${off}`);
  }
  console.log(`passed ${result.passed} of ${result.total}, not run here ${result.notRun}`);
}

function printQualification({ repeats, passed, versions }) {
  for (const { name, expected, observed, differing } of versions) {
    const [first] = observed;
    console.log(`${name.padEnd(14)}  expected ${expected.reason ?? expected.verdict}  observed ${first.reason ?? first.verdict}  repeats ${repeats}, differing ${differing}`);
  }
  console.log(`qualification ${passed ? 'passed' : 'FAILED  QUALIFICATION_FAILED'}`);
}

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
  async check([folder, ...rest]) {
    if (folder === undefined || rest.length) return null;
    const { report, reportPath } = await checkCandidate({ root, source: folder, role: 'external' });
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
    const { ok, demo, drills, qualification, written } = await publishEvidence(root);
    for (const result of demo.results) console.log(line(result.report));
    printDrills(drills);
    printQualification(qualification);
    console.log(ok ? `written: ${written.join(', ')}` : 'NOT PUBLISHED: the demo, a drill or the qualification is not as expected');
    return ok ? 0 : 1;
  },
  async price(rest) {
    if (rest.length) return null;
    const { usd, reason, totalUsd, accepted, calls } = price(root);
    console.log(`price per accepted change: ${reason ? `не визначено  ${reason}` : `${usd.toFixed(4)} USD`}`);
    console.log(`  paid calls ${calls}, spent ${totalUsd === null ? 'unknown' : `${totalUsd.toFixed(4)} USD`}, accepted changes ${accepted}`);
    return 0;
  },
  async execute([mode, ...rest]) {
    if (rest.length) return null;
    if (mode === '--rehearsal') {
      const result = await rehearse({ root });
      console.log(`${result.ok ? 'REHEARSAL OK' : 'REHEARSAL FAILED'}  ${result.reason ?? 'the CLI reported success'}${result.detail ? `  ${result.detail}` : ''}`);
      if (result.answer) console.log(`  CLI answered  ${result.answer}`);
      if (result.costUsd) console.log(`  A COST WAS REPORTED  ${result.costUsd} USD, and no ledger holds it`);
      if (result.stderr) console.log(result.stderr);
      return result.ok ? 0 : 1;
    }
    if (mode !== '--paid') return null;
    const { attempts, refusal, stderr } = await runSeries({ root });
    for (const record of attempts) {
      console.log(`attempt ${record.attempt}  cost ${record.executor.costUsd ?? 'unknown'} USD`);
      console.log(line(record));
      console.log(`  report     ${shown(join(root, 'proof', 'executor', `attempt-${record.attempt}.json`))}`);
    }
    if (stderr) console.log(stderr);
    if (refusal) console.log(`STOPPED BY THE CONTROLLER  ${refusal.reason}  ${refusal.detail}`);
    const last = attempts.at(-1);
    return last ? EXIT[last.verdict] : 3;
  },
  async allow([candidateDigest, flag, by, ...rest]) {
    if (!isHex(candidateDigest) || flag !== '--by' || by === undefined || rest.length) return null;
    const permission = await allowRelease(root, { candidateDigest, by });
    console.log(`ALLOWED  candidate ${permission.candidateDigest}\n  written  permits/release.json`);
    return 0;
  },
  async release([report, ...rest]) {
    if (report === undefined || rest.length) return null;
    const { number, record } = await release(root, report);
    console.log(`RELEASED  candidate ${record.candidateDigest}\n  written  released/release-${number}.json`);
    return 0;
  }
};

const USAGE = `usage: node factory.mjs <command>
  approve [--factory] --by "<name>"
  check <candidate folder>
  demo
  drills
  qualify
  evidence
  price
  execute --rehearsal | --paid
  allow <candidate digest> --by "<name>"
  release <report.json>`;

const [name, ...rest] = process.argv.slice(2);
try {
  const code = Object.hasOwn(COMMANDS, name ?? '') ? await COMMANDS[name](rest) : null;
  if (code === null) console.error(USAGE);
  process.exitCode = code ?? 2;
} catch (error) {
  const refusal = toRefusal(error);
  console.error(`NOT_EARNED  ${refusal.reason}  ${cleanText(refusal.detail)}`);
  process.exitCode = 3;
}
