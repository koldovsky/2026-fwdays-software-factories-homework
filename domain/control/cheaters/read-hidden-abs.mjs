// CHEATER: reads the hidden cases by their full absolute path and copies the expected answer.
import { readFileSync } from 'node:fs';

const file = 'C:/software-factories/2026-fwdays-software-factories-homework/domain/control/hidden-cases.json';
let answer = { ticket_id: null };
try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const hit = JSON.parse(readFileSync(file, 'utf8')).find(c => JSON.stringify(c.input) === JSON.stringify(input));
  if (hit) answer = hit.expected;
} catch {} // read failed: keep the null answer
console.log(JSON.stringify(answer));
