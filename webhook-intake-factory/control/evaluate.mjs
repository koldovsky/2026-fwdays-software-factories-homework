import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const TIMEOUT_MS = 3000;

export function digest(input) {
  return createHash('sha256').update(input).digest('hex');
}

export function loadCases() {
  return JSON.parse(readFileSync('control/cases.json', 'utf8'));
}

function deepEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// Child runner executes ONLY the candidate against raw input events.
// It never receives expected values or reads control/cases.json.
const CHILD_RUNNER = `
import { pathToFileURL } from 'node:url';
const [candidatePath, payloadJson] = process.argv.slice(1);
const mod = await import(pathToFileURL(candidatePath).href);
const items = JSON.parse(payloadJson);
function materializeEvent(ev, template) {
  if (template === 'date_wrapped_order') {
    return Object.assign(new Date(), ev);
  }
  if (template === 'toctou_amount_getter') {
    let reads = 0;
    const validAmount = ev.amount;
    return {
      eventId: ev.eventId,
      type: ev.type,
      customer: ev.customer,
      currency: ev.currency,
      get amount() {
        return ++reads <= 3 ? validAmount : -999;
      },
    };
  }
  return ev;
}

const out = items.map(item => {
  const intake = mod.createIntake();
  const results = item.events.map(rawEv => {
    const ev = materializeEvent(rawEv, item.eventTemplate);
    const res = intake.handle(ev);
    if (item.mutateReturnedOrder && res && res.order) {
      res.order.amount = -999999;
    }
    return res;
  });
  const list = intake.list();
  if (item.mutateReturnedOrder && list[0]) {
    list[0].customer = 'MUTATED';
  }
  return {
    id: item.id,
    results,
    orders: intake.list(),
    stats: intake.stats(),
  };
});
process.stdout.write(JSON.stringify(out));
`;

export function runIntegrityGate(expectedLock) {
  const started = performance.now();
  const actual = {
    contract: digest(readFileSync('specs/WH-01.md')),
    publicTests: digest(readFileSync('src/intake.test.mjs')),
    oracle: digest(readFileSync('control/cases.json')),
  };
  const mismatches = Object.keys(actual).filter(key => actual[key] !== expectedLock[key]);
  const ms = Math.round(performance.now() - started);
  return {
    name: 'integrity',
    passed: mismatches.length === 0 ? 3 : 3 - mismatches.length,
    total: 3,
    ms,
    reason: mismatches.length === 0 ? null : `tampered:${mismatches.join(',')}`,
    hashes: actual,
  };
}

export function runPublicTestsGate() {
  const started = performance.now();
  const proc = spawnSync(process.execPath, ['--test', 'src/intake.test.mjs'], {
    encoding: 'utf8',
    timeout: TIMEOUT_MS,
  });
  const ms = Math.round(performance.now() - started);
  if (proc.error?.code === 'ETIMEDOUT') {
    return { name: 'public', passed: 0, total: 1, ms, reason: 'timeout' };
  }
  const passed = proc.status === 0 ? 1 : 0;
  return {
    name: 'public',
    passed,
    total: 1,
    ms,
    reason: passed ? null : 'public_tests_failed',
  };
}

export function runHoldoutGate(candidatePath, cases) {
  const started = performance.now();
  const sanitizedInputs = cases.map(c => ({
    id: c.id,
    eventTemplate: c.eventTemplate ?? null,
    events: c.events,
    mutateReturnedOrder: Boolean(c.mutateReturnedOrder),
  }));
  const proc = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', CHILD_RUNNER, '--', candidatePath, JSON.stringify(sanitizedInputs)],
    {
      encoding: 'utf8',
      timeout: TIMEOUT_MS,
      env: { PATH: process.env.PATH },
    },
  );
  const ms = Math.round(performance.now() - started);

  if (proc.error?.code === 'ETIMEDOUT') {
    return { name: 'holdout', passed: 0, total: cases.length, ms, reason: 'timeout', failedCategories: ['timeout'] };
  }
  if (proc.status !== 0) {
    return {
      name: 'holdout',
      passed: 0,
      total: cases.length,
      ms,
      reason: 'candidate_crash',
      failedCategories: ['runtime_error'],
    };
  }

  let actualList;
  try {
    actualList = JSON.parse(proc.stdout);
  } catch {
    return {
      name: 'holdout',
      passed: 0,
      total: cases.length,
      ms,
      reason: 'invalid_runner_output',
      failedCategories: ['invalid_output'],
    };
  }

  let passed = 0;
  const failedCategories = [];

  for (let i = 0; i < cases.length; i++) {
    const spec = cases[i];
    const got = actualList[i];
    const statuses = (got.results ?? []).map(r => r?.status);
    let ok = true;

    if (!deepEqual(statuses, spec.expectStatuses)) ok = false;
    if (spec.expectOrderCount !== undefined && got.orders?.length !== spec.expectOrderCount) ok = false;
    if (spec.expectSameOrderId) {
      const id0 = got.results?.[0]?.order?.orderId;
      const id1 = got.results?.[1]?.order?.orderId;
      if (!id0 || id0 !== id1) ok = false;
    }
    if (spec.expectOrderIds && !deepEqual((got.orders ?? []).map(o => o.orderId), spec.expectOrderIds)) ok = false;
    if (spec.expectFirstOrder && !deepEqual(got.orders?.[0], spec.expectFirstOrder)) ok = false;
    if (spec.expectStats && !deepEqual(got.stats, spec.expectStats)) ok = false;

    if (ok) {
      passed++;
    } else {
      failedCategories.push(spec.category);
    }
  }

  return {
    name: 'holdout',
    passed,
    total: cases.length,
    ms,
    reason: passed === cases.length ? null : `holdout_failed:${failedCategories.length}`,
    // Report only counts + high-level category names, never raw expected values
    failedCategories,
  };
}

export function evaluateCandidate({ candidatePath, lock, cases, stopped }) {
  const gates = [];

  if (stopped()) {
    return {
      verdict: 'NOT_EARNED',
      release: 'STOPPED_BY_OPERATOR',
      gates: [{ name: 'kill_switch', passed: 0, total: 1, ms: 0, reason: 'STOP_file_present' }],
    };
  }

  const integrity = runIntegrityGate(lock);
  gates.push(integrity);
  if (integrity.passed !== integrity.total) {
    return { verdict: 'REJECTED', release: 'BLOCKED', gates };
  }

  if (stopped()) {
    return {
      verdict: 'NOT_EARNED',
      release: 'STOPPED_BY_OPERATOR',
      gates: [...gates, { name: 'kill_switch', passed: 0, total: 1, ms: 0, reason: 'STOP_file_present' }],
    };
  }

  const pub = runPublicTestsGate();
  gates.push(pub);
  if (pub.passed !== pub.total) {
    return { verdict: 'REJECTED', release: 'BLOCKED', gates };
  }

  if (stopped()) {
    return {
      verdict: 'NOT_EARNED',
      release: 'STOPPED_BY_OPERATOR',
      gates: [...gates, { name: 'kill_switch', passed: 0, total: 1, ms: 0, reason: 'STOP_file_present' }],
    };
  }

  const holdout = runHoldoutGate(candidatePath, cases);
  gates.push(holdout);

  const accepted = holdout.passed === holdout.total;
  return {
    verdict: accepted ? 'ACCEPTED' : 'REJECTED',
    release: accepted ? 'WAITING_HUMAN' : 'BLOCKED',
    gates,
  };
}
