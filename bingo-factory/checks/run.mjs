// Trusted side of the check. Prints one JSON line that the launcher reads.
import { readFileSync } from 'node:fs';
import { checkBrowser } from './browser.mjs';
import { checkRules } from './rules.mjs';

const cases = JSON.parse(readFileSync('/checks/cases.json', 'utf8'));
const rules = checkRules();
const rulesPass = cases.filter(c => c.gate === 'rules').every(c => rules.pass[c.id] === true);
// The slower browser gate starts only when the rules are right.
const browser = rulesPass ? await checkBrowser() : { pass: {}, errors: {} };
const pass = { ...rules.pass, ...browser.pass };
console.log(JSON.stringify({
  gate: rulesPass ? 'browser' : 'rules',
  results: cases.map(c => ({ id: c.id, pass: pass[c.id] === true, skipped: c.gate === 'browser' && !rulesPass })),
  errors: browser.errors,
  candidateError: rules.error,
}));
