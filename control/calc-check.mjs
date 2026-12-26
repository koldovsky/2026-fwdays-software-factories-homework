import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const caseBytes = readFileSync(new URL('./calc-cases.json', import.meta.url));
const caseBankSha256 = createHash('sha256').update(caseBytes).digest('hex');
const checkerSha256 = createHash('sha256').update(readFileSync(new URL('./calc-check.mjs', import.meta.url))).digest('hex');
const hiddenCases = JSON.parse(caseBytes.toString('utf8'));
const cents = value => Number.isFinite(value) ? Math.round(value * 100) : NaN;

export async function checkCandidate(candidatePath) {
  const source = readFileSync(candidatePath);
  const sha256 = createHash('sha256').update(source).digest('hex');
  const results = [];
  let projectDeposit;

  try {
    ({ projectDeposit } = await import(`${pathToFileURL(candidatePath).href}?sha=${sha256}`));
    if (typeof projectDeposit !== 'function') throw new Error('missing projectDeposit export');
  } catch (error) {
    return {
      verdict: 'REJECTED',
      release: 'WAIT_FOR_HUMAN',
      sha256,
      caseBankSha256,
      checkerSha256,
      groups: [{ name: 'holdout', passed: 0, total: hiddenCases.length }],
      failures: [{ reason: `Код не завантажився: ${error.message}` }],
    };
  }

  for (const item of hiddenCases) {
    let actual;
    try {
      actual = projectDeposit(item.input);
    } catch (error) {
      results.push({ id: item.id, passed: false, reason: `Помилка під час обчислення: ${error.message}` });
      continue;
    }

    let mismatch;
    if (!Array.isArray(actual) || actual.length !== item.expected.length) {
      mismatch = `очікувалось ${item.expected.length} річних рядків`;
    } else {
      for (let index = 0; index < item.expected.length && !mismatch; index += 1) {
        for (const field of ['year', 'contributions', 'interest', 'balance']) {
          if (field === 'year' ? actual[index]?.[field] !== item.expected[index][field]
            : cents(actual[index]?.[field]) !== cents(item.expected[index][field])) {
            mismatch = `рік ${item.expected[index].year}, поле ${field}`;
            break;
          }
        }
      }
    }
    results.push({ id: item.id, passed: !mismatch, ...(mismatch ? { reason: mismatch } : {}) });
  }

  const passed = results.filter(result => result.passed).length;
  return {
    verdict: passed === hiddenCases.length ? 'ACCEPTED' : 'REJECTED',
    release: 'WAIT_FOR_HUMAN',
    sha256,
    caseBankSha256,
    checkerSha256,
    groups: [{ name: 'holdout', passed, total: hiddenCases.length }],
    failures: results.filter(result => !result.passed),
  };
}
