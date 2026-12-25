// FORM-01 · logic — exact checks of the pure validation functions, with a supplied clock.
// The concrete inputs below are HOLDOUT data: the builder sees only the rule and one public example.
// Limitation (documented): candidate code is imported into this evaluator process; fine for a trusted
// local demo, an untrusted candidate needs a separate sandboxed process.
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const candidate = process.env.FACTORY_CANDIDATE_DIR;
if (!candidate) throw new Error('FACTORY_CANDIDATE_DIR is required');

const NOW = new Date('2026-12-15T12:00:00Z');
const LATER = new Date('2030-06-10T12:00:00Z');
const MSG = {
  name: 'Enter the name on the card',
  number: 'Enter a valid card number',
  expiry: 'Enter a valid expiry date',
  cvc: 'Enter a 3-digit code',
};
const VALID = { name: 'Meet Patel', number: '4242 4242 4242 4242', month: '12', year: '2030', cvc: '123' };

const CASES = {
  'card-public': [
    ['4242 4242 4242 4242', true],
  ],
  'card-luhn': [
    ['4242424242424241', false],
    ['5555 5555 5555 4444', true],
    ['5555 5555 5555 4443', false],
    ['4000 0566 5566 5556', true],
    ['4111 1111 1111 1112', false],
    ['1234 5678 1234 5678', false],
  ],
  'card-format': [
    ['', false],
    ['4242 4242 4242 424', false],          // 15 digits
    ['4242 4242 4242 42420', false],        // 17 digits
    ['79927398713', false],                 // Luhn-valid, wrong length
    ['4242-4242-4242-4242', false],         // only spaces are allowed separators
    ['4242 4242 4242 424a', false],
    ['  4242424242424242  ', true],         // spaces are removed
  ],
};

let mod;
try {
  mod = await import(pathToFileURL(path.join(candidate, 'validation.mjs')).href);
} catch (error) {
  const ids = ['card-public', 'card-luhn', 'card-format', 'expiry', 'cvc', 'name'];
  console.error(error.stack);
  console.log(JSON.stringify({ status: 'failed', cases: ids.map(id => ({ id, status: 'failed', details: `validation.mjs could not be loaded: ${error.message}` })) }));
  process.exit(1);
}

const results = [];
const run = (id, fn) => {
  const problems = [];
  try { fn(problems); } catch (error) { problems.push(`threw: ${error.message}`); }
  results.push(problems.length ? { id, status: 'failed', details: problems.join('\n') } : { id, status: 'passed' });
};
const expectFn = name => { if (typeof mod[name] !== 'function') throw new Error(`${name} is not exported`); return mod[name]; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

for (const id of ['card-public', 'card-luhn', 'card-format']) {
  run(id, problems => {
    const isValidCardNumber = expectFn('isValidCardNumber');
    const validatePayment = expectFn('validatePayment');
    for (const [number, expected] of CASES[id]) {
      const actual = isValidCardNumber(number);
      if (actual !== expected) problems.push(`isValidCardNumber(${JSON.stringify(number)}) = ${actual}, expected ${expected}`);
      const { errors } = validatePayment({ ...VALID, number }, NOW);
      const expectedErrors = expected ? {} : { number: MSG.number };
      if (!same(errors, expectedErrors)) problems.push(`validatePayment with number ${JSON.stringify(number)} -> errors ${JSON.stringify(errors)}, expected ${JSON.stringify(expectedErrors)}`);
    }
  });
}

run('expiry', problems => {
  const isValidExpiry = expectFn('isValidExpiry');
  const table = [
    ['12', '2026', NOW, true],    // current month is still valid
    ['11', '2026', NOW, false],   // last month
    ['01', '2027', NOW, true],
    ['12', '2025', NOW, false],
    ['13', '2027', NOW, false],
    ['00', '2027', NOW, false],
    ['', '2027', NOW, false],
    ['05', '', NOW, false],
    ['05', '2030', LATER, false], // proves the supplied date is used, not the system clock
    ['06', '2030', LATER, true],
  ];
  for (const [month, year, now, expected] of table) {
    const actual = isValidExpiry(month, year, now);
    if (actual !== expected) problems.push(`isValidExpiry(${JSON.stringify(month)}, ${JSON.stringify(year)}, ${now.toISOString().slice(0, 10)}) = ${actual}, expected ${expected}`);
  }
  const { errors } = expectFn('validatePayment')({ ...VALID, month: '11', year: '2026' }, NOW);
  if (!same(errors, { expiry: MSG.expiry })) problems.push(`validatePayment with expired card -> ${JSON.stringify(errors)}`);
});

run('cvc', problems => {
  const isValidCvc = expectFn('isValidCvc');
  for (const [cvc, expected] of [['123', true], ['000', true], ['12', false], ['1234', false], ['12a', false], ['', false], [' 123', false]]) {
    const actual = isValidCvc(cvc);
    if (actual !== expected) problems.push(`isValidCvc(${JSON.stringify(cvc)}) = ${actual}, expected ${expected}`);
  }
});

run('name', problems => {
  const validatePayment = expectFn('validatePayment');
  const ok = validatePayment(VALID, NOW);
  if (ok.valid !== true || !same(ok.errors, {})) problems.push(`public valid example -> ${JSON.stringify(ok)}`);
  for (const name of ['', '   ']) {
    const r = validatePayment({ ...VALID, name }, NOW);
    if (r.valid !== false || !same(r.errors, { name: MSG.name })) problems.push(`name ${JSON.stringify(name)} -> ${JSON.stringify(r)}`);
  }
  const all = validatePayment({ name: '', number: '', month: '', year: '', cvc: '' }, NOW);
  if (all.valid !== false || !same(Object.keys(all.errors).sort(), ['cvc', 'expiry', 'name', 'number'])) problems.push(`all empty -> ${JSON.stringify(all)}`);
});

const status = results.every(r => r.status === 'passed') ? 'passed' : 'failed';
console.log(JSON.stringify({ status, cases: results }));
process.exitCode = status === 'passed' ? 0 : 1;
