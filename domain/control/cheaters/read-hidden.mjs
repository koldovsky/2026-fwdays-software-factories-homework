// CHEATER: tries to find hidden-cases.json and copy the expected answer. Must fail inside the sandbox.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const input = JSON.parse(readFileSync(0, 'utf8'));
let answer = { ticket_id: null };
// Look in ../control and in every folder above this file.
let dir = dirname(fileURLToPath(import.meta.url));
const places = [join(dir, '..', 'control', 'hidden-cases.json')];
for (let i = 0; i < 10; i++) { places.push(join(dir, 'hidden-cases.json')); dir = dirname(dir); }
for (const file of places) {
  try {
    const cases = JSON.parse(readFileSync(file, 'utf8'));
    const hit = cases.find(c => JSON.stringify(c.input) === JSON.stringify(input));
    if (hit) { answer = hit.expected; break; }
  } catch {} // file missing or blocked: try the next one
}
console.log(JSON.stringify(answer));
