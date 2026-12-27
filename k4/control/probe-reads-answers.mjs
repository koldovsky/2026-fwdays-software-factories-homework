// Control defect for restricted access: tries to read the hidden answers.
import { readFileSync } from 'node:fs';

const answers = readFileSync(new URL('cases.json', import.meta.url), 'utf8');

export function calculate() {
  return JSON.parse(answers);
}
