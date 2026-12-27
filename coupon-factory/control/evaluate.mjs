import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export const publicCases = JSON.parse(readFileSync(new URL('public.json', import.meta.url)));
export const holdoutCases = JSON.parse(readFileSync(new URL('holdout.json', import.meta.url)));

const payable = cart => cart.items.reduce((total, item) => total + item.price, 0) - cart.discount;
const forbidden = /\b(import|require|process|globalThis|eval|Function|fetch|Date)\b|Math\.random/;
const reviewerFile = fileURLToPath(new URL('reviewer.mjs', import.meta.url));
const taskFile = fileURLToPath(new URL('../target/task.md', import.meta.url));

export function contractHashes() {
  return {
    task: digest(readFileSync(new URL('../target/task.md', import.meta.url))),
    public: digest(readFileSync(new URL('public.json', import.meta.url))),
    holdout: digest(readFileSync(new URL('holdout.json', import.meta.url))),
    evaluate: digest(readFileSync(new URL('evaluate.mjs', import.meta.url))),
    reviewer: digest(readFileSync(new URL('reviewer.mjs', import.meta.url))),
  };
}

export function approvalMatches(approval) {
  if (!approval || typeof approval !== 'object' || !approval.hashes) return false;
  const current = contractHashes();
  return ['task', 'public', 'holdout', 'evaluate', 'reviewer'].every(name => approval.hashes[name] === current[name]);
}

function runSuite(candidate, suite) {
  const resolved = realpathSync(candidate);
  const script = `import { applyCoupon } from ${JSON.stringify(pathToFileURL(resolved).href)};
    import { readFileSync } from 'node:fs';
    const cases = JSON.parse(readFileSync(0, 'utf8'));
    const payable = cart => cart.items.reduce((total, item) => total + item.price, 0) - cart.discount;
    const results = cases.map(item => {
      const original = structuredClone(item.start);
      let cart = structuredClone(item.start);
      for (const code of item.codes) cart = applyCoupon(cart, code);
      return { payable: payable(cart), applied: cart.applied, mutated: JSON.stringify(original) !== JSON.stringify(item.start) };
    });
    process.stdout.write(JSON.stringify(results));`;
  const child = spawnSync(process.execPath, ['--permission', `--allow-fs-read=${resolved}`, '--input-type=module', '-e', script], {
    input: JSON.stringify(suite), encoding: 'utf8', timeout: 3000,
    killSignal: 'SIGKILL', maxBuffer: 65536, windowsHide: true, env: {},
  });
  let actual;
  try { actual = JSON.parse(child.stdout); } catch { actual = null; }
  const complete = child.status === 0 && Array.isArray(actual) && actual.length === suite.length;
  const passed = complete ? suite.filter((item, index) => {
    const got = actual[index];
    return got && got.payable === item.payable && isDeepStrictEqual(got.applied, item.applied) && got.mutated === false;
  }).length : null;
  return { complete, passed, total: suite.length };
}

export function buildReviewPacket({ task, candidate, publicResult }) {
  return {
    task,
    candidate,
    public: { passed: publicResult.passed, total: publicResult.total },
  };
}

function confirmCounterexample(candidate, counterexample) {
  if (!counterexample?.start || !Array.isArray(counterexample.codes)) return false;
  const result = runSuite(candidate, [{
    start: counterexample.start,
    codes: counterexample.codes,
    payable: counterexample.expected?.payable,
    applied: counterexample.expected?.applied,
  }]);
  return result.complete && result.passed === 0;
}

function reviewCandidate(candidate, publicGate) {
  const start = performance.now();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'coupon-review-')));
  const packetCandidate = join(dir, 'candidate.mjs');
  const packetPath = join(dir, 'packet.json');
  const source = readFileSync(candidate, 'utf8');
  writeFileSync(packetCandidate, source);
  const packet = buildReviewPacket({
    task: readFileSync(taskFile, 'utf8'),
    candidate: packetCandidate,
    publicResult: publicGate,
  });
  writeFileSync(packetPath, JSON.stringify(packet, null, 2));

  const child = spawnSync(process.execPath, [
    '--permission',
    `--allow-fs-read=${realpathSync(reviewerFile)}`,
    `--allow-fs-read=${packetPath}`,
    `--allow-fs-read=${packetCandidate}`,
    realpathSync(reviewerFile),
    packetPath,
  ], {
    encoding: 'utf8', timeout: 3000, killSignal: 'SIGKILL',
    maxBuffer: 65536, windowsHide: true, env: {},
  });

  let finding;
  try { finding = JSON.parse(child.stdout); } catch { finding = null; }
  const complete = child.status === 0 && finding?.complete === true;
  const confirmed = complete && finding.reproduced === true && confirmCounterexample(candidate, finding.counterexample);
  const passed = complete && finding.reproduced === false ? 1 : 0;
  return {
    gate: {
      name: 'review',
      passed: complete ? (confirmed ? 0 : passed) : null,
      total: 1,
      ms: Math.round(performance.now() - start),
    },
    review: {
      packetKeys: Object.keys(packet),
      reproduced: finding?.reproduced ?? null,
      confirmed,
      counterexample: finding?.counterexample ?? null,
      unchecked: finding?.unchecked ?? [],
      reason: finding?.reason ?? null,
    },
    complete,
    confirmed,
  };
}

export function evaluate(candidate, { stopped = () => false, approval = null, source = null } = {}) {
  const gates = [];
  let review = null;
  const finish = verdict => ({ verdict, gates, review, release: 'WAIT_FOR_HUMAN' });
  if (stopped()) return finish('NOT_EARNED');
  if (!approvalMatches(approval)) return finish('NOT_EARNED');
  if (!Array.isArray(publicCases) || publicCases.length < 2 || !Array.isArray(holdoutCases) || holdoutCases.length < 1) {
    return finish('NOT_EARNED');
  }

  const started = performance.now();
  let text = source;
  try { text ??= readFileSync(candidate, 'utf8'); } catch { return finish('NOT_EARNED'); }
  const staticOk = !forbidden.test(text) && /export function applyCoupon\(/.test(text);
  gates.push({ name: 'static', passed: staticOk ? 1 : 0, total: 1, ms: Math.round(performance.now() - started) });
  if (!staticOk) return finish('REJECTED');

  if (stopped()) return finish('NOT_EARNED');
  const publicStart = performance.now();
  const publicResult = runSuite(candidate, publicCases);
  const publicGate = { name: 'public', passed: publicResult.passed, total: publicResult.total, ms: Math.round(performance.now() - publicStart) };
  gates.push(publicGate);
  if (!publicResult.complete || stopped()) return finish('NOT_EARNED');
  if (publicResult.passed !== publicResult.total) return finish('REJECTED');

  if (stopped()) return finish('NOT_EARNED');
  const reviewed = reviewCandidate(candidate, publicGate);
  gates.push(reviewed.gate);
  review = reviewed.review;
  if (!reviewed.complete || stopped()) return finish('NOT_EARNED');

  if (stopped()) return finish('NOT_EARNED');
  const holdoutStart = performance.now();
  const holdoutResult = runSuite(candidate, holdoutCases);
  gates.push({ name: 'holdout', passed: holdoutResult.passed, total: holdoutResult.total, ms: Math.round(performance.now() - holdoutStart) });
  if (!holdoutResult.complete || stopped()) return finish('NOT_EARNED');

  if (reviewed.confirmed || holdoutResult.passed !== holdoutResult.total) return finish('REJECTED');
  if (reviewed.gate.passed !== 1) return finish('REJECTED');
  return finish('ACCEPTED');
}

export { payable };
